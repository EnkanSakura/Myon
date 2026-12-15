import {
  defaultSiteSettings,
  defaultThemeColor,
  type PublicSiteSettings,
  type SiteSettingKey,
  type SiteSettings,
  siteSettingKeys,
  siteSettingsKvKey,
  t,
} from '@myon/shared';
import sanitizeHtml from 'sanitize-html';

const keySet = new Set<string>(siteSettingKeys);
type StoredSettings = Record<string, string>;

/** 公开 SSR 页面的边缘缓存版本键：后台写入或定时同步成功后递增，实现全站秒级失效。 */
export const HTML_CACHE_EPOCH_KV_KEY = 'html-cache-epoch:v1';

/** 读取公开页面边缘缓存版本号；KV 缺失或异常时退回 '0'。 */
export async function readHtmlCacheEpoch(kv: KVNamespace): Promise<string> {
  try {
    const raw = await kv.get(HTML_CACHE_EPOCH_KV_KEY, 'text');
    return raw?.trim() ? raw.trim() : '0';
  } catch (error) {
    console.error('html cache epoch KV read failed', error);
    return '0';
  }
}

/** 推进公开页面边缘缓存版本号，让下一次访问跳过旧缓存重新渲染。 */
export async function bumpHtmlCacheEpoch(
  kv: KVNamespace,
  now = Date.now(),
): Promise<string> {
  const next = String(now);
  try {
    await kv.put(HTML_CACHE_EPOCH_KV_KEY, next);
  } catch (error) {
    console.error('html cache epoch KV write failed', error);
  }
  return next;
}

/** 静态资源与 API 路径：不属于前台/后台 HTML 页面。 */
export const STATIC_AND_API_PATH_PATTERNS: readonly RegExp[] = [
  /^\/api(?:\/|$)/,
  /^\/_astro\//,
  /^\/css\//,
  /^\/js\//,
  /^\/assets\//,
  /^\/media\//,
  /^\/favicon(?:\.ico|\.svg)?$/,
];

/** 订阅与搜索引擎元数据路径：可走边缘缓存，但不被维护模式拦截，也不计入访问量或加载站点设置中间件。 */
export const FEED_AND_META_PATH_PATTERNS: readonly RegExp[] = [
  /^\/rss\.xml$/,
  /^\/robots\.txt$/,
  /^\/sitemap\.xml$/,
];

/** 后台页面路径：需要站点设置中间件，但不进入边缘缓存、维护模式与访问统计。 */
export const ADMIN_PATH_PATTERN = /^\/admin(?:\/|$)/;

/** 不进入公开页面边缘缓存的路径：后台、API、静态资产与媒体。 */
const EDGE_CACHE_BYPASS_PATTERNS: readonly RegExp[] = [
  ADMIN_PATH_PATTERN,
  ...STATIC_AND_API_PATH_PATTERNS,
];

/** 判断请求是否允许读写 Workers 边缘页面缓存（仅限未鉴权的公开 GET 请求）。 */
export function isEdgeCacheablePageRequest(
  request: Request,
  pathname: string,
): boolean {
  if (request.method !== 'GET') return false;
  if (!pathname.startsWith('/') || pathname.startsWith('//')) return false;
  if (EDGE_CACHE_BYPASS_PATTERNS.some((pattern) => pattern.test(pathname))) {
    return false;
  }
  if (
    request.headers.has('authorization') ||
    request.headers.has('x-admin-token') ||
    request.headers.has('cf-access-jwt-assertion')
  ) {
    return false;
  }
  const cookie = request.headers.get('cookie') ?? '';
  if (/(?:^|;\s*)CF_Authorization=/i.test(cookie)) return false;
  return true;
}

/** 构造带缓存版本号的边缘缓存键（仅用于 caches.default，不暴露给浏览器）。 */
export function buildEdgeCacheKey(url: URL, epoch: string): Request {
  const keyUrl = new URL(url.toString());
  keyUrl.hash = '';
  keyUrl.searchParams.set('__myon_epoch', epoch || '0');
  return new Request(keyUrl.toString(), { method: 'GET' });
}

/** 判断响应是否可写入公开边缘缓存：仅缓存 200、无 Set-Cookie、非私密/禁存的文档响应。 */
export function isEdgeCacheableResponse(response: Response): boolean {
  if (response.status !== 200) return false;
  if (response.headers.has('set-cookie')) return false;
  const cacheControl = (
    response.headers.get('cache-control') ?? ''
  ).toLowerCase();
  if (cacheControl.includes('no-store') || cacheControl.includes('private')) {
    return false;
  }
  const contentType = (
    response.headers.get('content-type') ?? ''
  ).toLowerCase();
  return (
    contentType.includes('text/html') ||
    contentType.includes('application/xml') ||
    contentType.includes('application/rss+xml') ||
    contentType.includes('text/plain')
  );
}

/**
 * 公开 HTML 写入 Worker 内部 caches.default 时使用的缓存头：
 * 由 KV 缓存版本号（html-cache-epoch:v1）控制秒级失效，仅在 Worker 内部保存 300 秒。
 */
export const HTML_WORKER_CACHE_CONTROL = 'public, max-age=0, s-maxage=300';

/**
 * 公开 HTML 返回给下游（外层第三方边缘 CDN 与浏览器）的缓存头：
 * 禁止外层 CDN 缓存旧 HTML（外层不感知 KV 版本号），同时用 no-cache 而非 no-store 保留浏览器 bfcache。
 */
export const HTML_DOWNSTREAM_CACHE_CONTROL = 'no-cache';
export const HTML_DOWNSTREAM_CDN_CACHE_CONTROL = 'no-store';

/** 判断是否为公开 HTML 文档响应（非后台、非 /api/*、200、text/html 且无 Set-Cookie）。 */
export function isPublicHtmlResponse(
  request: Request,
  pathname: string,
  response: Response,
): boolean {
  const contentType = response.headers.get('content-type') ?? '';
  return (
    request.method === 'GET' &&
    response.status === 200 &&
    contentType.includes('text/html') &&
    !ADMIN_PATH_PATTERN.test(pathname) &&
    !pathname.startsWith('/api/') &&
    !response.headers.has('set-cookie')
  );
}

/** 为写入 Worker 内部 caches.default 构造响应：公开 HTML 附带 s-maxage=300 并剥离下游禁存头。 */
export function buildWorkerCacheResponse(
  request: Request,
  pathname: string,
  response: Response,
): Response {
  const headers = new Headers(response.headers);
  headers.delete('cdn-cache-control');
  headers.delete('x-myon-cache');
  if (isPublicHtmlResponse(request, pathname, response)) {
    headers.set('cache-control', HTML_WORKER_CACHE_CONTROL);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/** 为返回给外层 CDN 与浏览器的文档响应设置缓存头与 Worker 命中标记。 */
export function buildDownstreamDocumentResponse(
  request: Request,
  pathname: string,
  response: Response,
  options: { isDev: boolean; cacheStatus?: 'HIT' | 'MISS' },
): Response {
  const isHtml = isPublicHtmlResponse(request, pathname, response);
  if (!isHtml && !options.cacheStatus) return response;

  const headers = new Headers(response.headers);
  if (isHtml) {
    if (options.isDev) {
      headers.set('cache-control', 'no-store');
      headers.delete('cdn-cache-control');
    } else {
      headers.set('cache-control', HTML_DOWNSTREAM_CACHE_CONTROL);
      headers.set('cdn-cache-control', HTML_DOWNSTREAM_CDN_CACHE_CONTROL);
    }
  }
  if (options.cacheStatus) {
    headers.set('x-myon-cache', options.cacheStatus);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/** 判断是否为后台写操作：成功后需推进缓存版本号，让前台改动立刻生效。 */
export function isAdminMutationRequest(
  request: Request,
  pathname: string,
): boolean {
  if (pathname !== '/api/v1/admin' && !pathname.startsWith('/api/v1/admin/')) {
    return false;
  }
  return (
    request.method !== 'GET' &&
    request.method !== 'HEAD' &&
    request.method !== 'OPTIONS'
  );
}

/** 从 KV 读出用户改过的设置（只读这一层，不合并默认值）。 */
async function readStoredSettings(kv: KVNamespace): Promise<StoredSettings> {
  try {
    const raw = await kv.get(siteSettingsKvKey, 'json');
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};

    const stored: StoredSettings = {};
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
      if (keySet.has(key) && typeof value === 'string') stored[key] = value;
    }
    return stored;
  } catch (error) {
    // KV 绑定缺失或读取失败时退回默认值，保证前台不白屏。
    console.error('site settings KV read failed', error);
    return {};
  }
}

/** 读出全部站点设置；KV 里缺失的键用默认值补齐。 */
export async function readSiteSettings(kv: KVNamespace): Promise<SiteSettings> {
  const stored = await readStoredSettings(kv);
  return { ...defaultSiteSettings, ...stored } as SiteSettings;
}

/** 按 key 写入设置（KV 是整份 JSON，读改写），返回写入后的全量设置。 */
export async function writeSiteSettings(
  kv: KVNamespace,
  patch: Partial<SiteSettings>,
): Promise<SiteSettings> {
  const entries = Object.entries(patch).filter(
    (entry): entry is [SiteSettingKey, string] =>
      keySet.has(entry[0]) && typeof entry[1] === 'string',
  );

  if (entries.length > 0) {
    const stored = await readStoredSettings(kv);
    for (const [key, value] of entries) stored[key] = value;
    await kv.put(siteSettingsKvKey, JSON.stringify(stored));
  }

  return readSiteSettings(kv);
}

/** 页脚里的技术支持 / 备案号允许写链接，输出前做白名单过滤。 */
export function sanitizeFooterHtml(value: string): string {
  return sanitizeHtml(value ?? '', {
    allowedTags: ['a', 'br', 'span', 'strong', 'em'],
    allowedAttributes: { a: ['href', 'target', 'rel'] },
    allowedSchemes: ['http', 'https', 'mailto'],
    transformTags: {
      a: sanitizeHtml.simpleTransform('a', {
        target: '_blank',
        rel: 'noopener noreferrer',
      }),
    },
  });
}

/** 维护模式不拦的路径：后台、API、静态资源与订阅/元数据，维护页自己也要能加载。 */
const MAINTENANCE_BYPASS_PATTERNS: readonly RegExp[] = [
  ADMIN_PATH_PATTERN,
  ...STATIC_AND_API_PATH_PATTERNS,
  ...FEED_AND_META_PATH_PATTERNS,
];

/**
 * 维护模式是否该拦住这次请求：只拦前台 HTML 页面。
 * 纯函数，Worker 入口与单测共用；`accept` 里没有 text/html 的一律放行。
 */
export function shouldServeMaintenance(
  pathname: string,
  accept: string,
  maintenanceEnabled: boolean,
): boolean {
  if (!maintenanceEnabled) return false;
  if (!accept.includes('text/html')) return false;
  if (!pathname.startsWith('/') || pathname.startsWith('//')) return false;
  return !MAINTENANCE_BYPASS_PATTERNS.some((pattern) => pattern.test(pathname));
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * 维护页：不依赖前端 CSS / JS 的独立 HTML，只显示站点名、作者与「维护中」。
 * 颜色仍取站点主题色，但只接受 #RRGGBB，避免把设置内容直接写进样式。
 */
export function renderMaintenancePage(
  settings: Pick<PublicSiteSettings, 'name' | 'author' | 'themeColor'>,
): string {
  // 站点名 / 作者取设置；设置缺失时用共享默认值，不在维护页里写死一份。
  const rawName = settings.name || defaultSiteSettings.site_name;
  const author = escapeHtml(
    settings.author || settings.name || defaultSiteSettings.site_author,
  );
  const accent = /^#[0-9a-fA-F]{6}$/.test(settings.themeColor)
    ? settings.themeColor
    : defaultThemeColor;

  const maintenanceTitle = escapeHtml(
    t('home.maintenance.title', { name: rawName }),
  );
  const maintenanceHeading = escapeHtml(t('home.maintenance.heading'));
  const maintenanceBody = escapeHtml(
    t('home.maintenance.body', { name: rawName }),
  );

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="icon" href="/favicon.ico" sizes="any">
<title>${maintenanceTitle}</title>
<style>
  :root { --accent: ${accent}; }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    min-height: 100vh;
    display: grid;
    place-items: center;
    padding: 24px;
    background: #f7f3ef;
    color: #17131a;
    font-family: system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif;
  }
  .card {
    width: min(520px, 100%);
    padding: 36px 32px 32px;
    background: #fff;
    border: 2px solid #17131a;
    box-shadow: 8px 8px 0 #17131a;
  }
  .bar { height: 8px; margin-bottom: 28px; background: var(--accent); border: 2px solid #17131a; }
  .label { margin: 0 0 12px; font-family: ui-monospace, "SFMono-Regular", monospace; font-size: 12px; letter-spacing: .18em; }
  h1 { margin: 0 0 16px; font-size: 40px; line-height: 1.1; }
  p { margin: 0; font-size: 15px; line-height: 1.7; }
  .author { margin-top: 24px; font-size: 12px; letter-spacing: .12em; }
</style>
</head>
<body>
  <main class="card">
    <div class="bar"></div>
    <p class="label">MAINTENANCE</p>
    <h1>${maintenanceHeading}</h1>
    <p>${maintenanceBody}</p>
    <p class="author">${author}</p>
  </main>
</body>
</html>`;
}
