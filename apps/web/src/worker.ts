import { handle } from '@astrojs/cloudflare/handler';
import { syncBangumi } from '@myon/back/bangumi';
import {
  buildEdgeCacheKey,
  bumpHtmlCacheEpoch,
  isAdminMutationRequest,
  isEdgeCacheablePageRequest,
  isEdgeCacheableResponse,
  readHtmlCacheEpoch,
  readSiteSettings,
  renderMaintenancePage,
  shouldServeMaintenance,
} from '@myon/back/site';
import {
  pruneTraffic,
  recordPageView,
  shouldTrackRequest,
} from '@myon/back/traffic';
import type { AppBindings } from '@myon/back/types';
import { toPublicSiteSettings } from '@myon/shared';

/**
 * 公开入口统一走 www.myon.top（2026-11 起）。
 * apex 只保留后台与健康检查：后台因此始终直连 Cloudflare，不经过第三方边缘；
 * 其余 apex 请求一律 301 到规范域名，避免根域 CNAME 被 flatten 后失效。
 */
const CANONICAL_HOST = 'www.myon.top';
const APEX_HOST = 'myon.top';

/** 后台页面与写接口只允许出现在 Cloudflare 直连的 apex 上。 */
function isAdminPath(pathname: string): boolean {
  return (
    pathname === '/admin' ||
    pathname.startsWith('/admin/') ||
    pathname === '/api/v1/admin' ||
    pathname.startsWith('/api/v1/admin/')
  );
}

/**
 * apex 直连放行的接口与媒体路径：后台页运行在 myon.top，页面里会同源请求
 * /api/v1/stats、/api/v1/about、/api/v1/bangumi、/api/v1/link-preview 与 /media/*，
 * 若把这些路径 301 到 www.myon.top 会触发浏览器跨源重定向与 CORS 拦截。
 */
function isApexDirectAssetOrApi(pathname: string): boolean {
  return (
    pathname === '/api' ||
    pathname.startsWith('/api/') ||
    pathname === '/media' ||
    pathname.startsWith('/media/')
  );
}

/** 规范域名重定向：GET/HEAD 用 301（可被浏览器缓存），其他方法用 308 保留方法。 */
function redirectToHost(
  request: Request,
  url: URL,
  targetHost: string,
): Response {
  const location = `https://${targetHost}${url.pathname}${url.search}`;
  const status =
    request.method === 'GET' || request.method === 'HEAD' ? 301 : 308;
  return new Response(null, {
    status,
    headers: {
      location,
      'cache-control': 'public, max-age=300',
    },
  });
}

/** 安全读取 Cloudflare Workers 默认边缘缓存（非 Workers 环境回退 null）。 */
function getDefaultEdgeCache(): Cache | null {
  if (typeof caches === 'undefined') return null;
  const storage = caches as unknown as { default?: Cache };
  return storage.default ?? null;
}

/** 公开 HTML 允许边缘缓存并在过期后后台刷新；配合 KV 缓存版本号实现后台写入秒级失效。 */
function withHtmlCacheHeader(
  request: Request,
  pathname: string,
  response: Response,
  cacheStatus?: 'HIT' | 'MISS',
): Response {
  const contentType = response.headers.get('content-type') ?? '';
  const isHtml =
    request.method === 'GET' &&
    response.status === 200 &&
    contentType.includes('text/html') &&
    !isAdminPath(pathname) &&
    !pathname.startsWith('/api/') &&
    !response.headers.has('set-cookie');

  if (!isHtml && !cacheStatus) return response;

  const headers = new Headers(response.headers);
  if (isHtml) {
    headers.set(
      'cache-control',
      import.meta.env.DEV
        ? 'no-store'
        : 'public, max-age=0, s-maxage=300, stale-while-revalidate=3600',
    );
  }
  if (cacheStatus) {
    headers.set('x-myon-cache', cacheStatus);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/**
 * 自定义 Worker 入口：Astro 的默认入口只导出 fetch，这里补上 Cron 的 scheduled，
 * 在维护模式开启时先返回维护页，其余公开文档走 Workers 边缘缓存并记录访问量。
 */
export default {
  async fetch(
    request: Request,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<Response> {
    const url = new URL(request.url);
    const host = url.hostname.toLowerCase();
    const pathname = url.pathname;

    // www 是规范域名；apex 保留后台、API 与媒体同源出口（后台页面需同源读取公开 API 与图片），
    // 其余前台页面请求 301 到 www。
    if (
      host === APEX_HOST &&
      !isAdminPath(pathname) &&
      !isApexDirectAssetOrApi(pathname)
    ) {
      return redirectToHost(request, url, CANONICAL_HOST);
    }
    // 后台只允许走 Cloudflare 直连的 apex：www 上的后台路径回跳 apex，避免第三方边缘承载后台。
    if (host === CANONICAL_HOST && isAdminPath(pathname)) {
      return redirectToHost(request, url, APEX_HOST);
    }

    const accept = request.headers.get('accept') ?? '';
    const maintenanceCandidate =
      request.method === 'GET' &&
      shouldServeMaintenance(url.pathname, accept, true);
    // 本地 `astro dev` 运行在 Miniflare 中，caches.default 会落盘到 .wrangler/state/v3/cache/
    // 且重启不会清空；跳过本地开发态的公开页面边缘缓存，避免改文案或模板后持续命中旧 HTML。
    // 生产构建期 import.meta.env.DEV 会被静态消除，不影响线上边缘缓存。
    const edgeCache = import.meta.env.DEV ? null : getDefaultEdgeCache();
    const edgeCacheCandidate =
      edgeCache !== null && isEdgeCacheablePageRequest(request, pathname);

    // 一次并发读齐维护开关与边缘缓存版本号，避免对 KV 做两次串行等待。
    let cacheKey: Request | null = null;
    if (maintenanceCandidate || edgeCacheCandidate) {
      const [settings, cacheEpoch] = await Promise.all([
        maintenanceCandidate
          ? readSiteSettings(env.SETTINGS)
          : Promise.resolve(null),
        edgeCacheCandidate
          ? readHtmlCacheEpoch(env.SETTINGS)
          : Promise.resolve(null),
      ]);

      if (settings?.maintenance_enabled === 'true') {
        // 维护页不算一次页面访问：直接返回，不记录 page_views。
        return new Response(
          renderMaintenancePage(toPublicSiteSettings(settings)),
          {
            status: 503,
            headers: {
              'content-type': 'text/html; charset=utf-8',
              'cache-control': 'no-store',
              'retry-after': '600',
              'x-robots-tag': 'noindex',
            },
          },
        );
      }

      if (edgeCache && cacheEpoch !== null) {
        cacheKey = buildEdgeCacheKey(url, cacheEpoch);
        const cached = await edgeCache.match(cacheKey);
        if (cached) {
          if (shouldTrackRequest(request)) {
            ctx.waitUntil(
              recordPageView(env.DB, request).catch((error) => {
                console.error('page view record failed', error);
              }),
            );
          }
          const headers = new Headers(cached.headers);
          headers.set('x-myon-cache', 'HIT');
          return new Response(cached.body, {
            status: cached.status,
            statusText: cached.statusText,
            headers,
          });
        }
      }
    }

    const response = await handle(request, env, ctx);

    // 后台写接口成功后立即推进缓存版本号，确保下次前台请求看到最新内容。
    if (response.ok && isAdminMutationRequest(request, pathname)) {
      await bumpHtmlCacheEpoch(env.SETTINGS);
    }

    if (response.status === 200 && shouldTrackRequest(request)) {
      ctx.waitUntil(
        recordPageView(env.DB, request).catch((error) => {
          console.error('page view record failed', error);
        }),
      );
    }

    const finalResponse = withHtmlCacheHeader(
      request,
      pathname,
      response,
      cacheKey ? 'MISS' : undefined,
    );

    if (edgeCache && cacheKey && isEdgeCacheableResponse(finalResponse)) {
      ctx.waitUntil(
        edgeCache.put(cacheKey, finalResponse.clone()).catch((error) => {
          console.error('edge html cache put failed', error);
        }),
      );
    }

    return finalResponse;
  },
  async scheduled(
    _controller: { cron?: string },
    env: Env,
    ctx: { waitUntil(promise: Promise<unknown>): void },
  ) {
    ctx.waitUntil(
      Promise.all([
        syncBangumi(env as unknown as AppBindings)
          .then(async (result) => {
            console.log('bangumi sync', JSON.stringify(result));
            if (result.ok && result.synced > 0) {
              await bumpHtmlCacheEpoch(env.SETTINGS);
            }
          })
          .catch((error) => {
            console.error('bangumi sync failed', error);
          }),
        pruneTraffic(env.DB)
          .then((deleted) => {
            if (deleted > 0) {
              console.log('traffic pruned', JSON.stringify({ deleted }));
            }
          })
          .catch((error) => {
            console.error('traffic prune failed', error);
          }),
      ]),
    );
  },
};
