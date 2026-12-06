import { env } from 'cloudflare:workers';
import app from '@myon/back';
import type { AppBindings } from '@myon/back/types';
import type { Paginated, PostListItem, ToolListResponse } from '@myon/shared';
import type { APIRoute } from 'astro';

const escapeXml = (value: string) =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

interface SitemapEntry {
  loc: string;
  lastmod?: string;
}

const STATIC_PATHS = [
  '/',
  '/articles',
  '/moments',
  '/gallery',
  '/bangumi',
  '/tools',
] as const;

/** 动态生成 sitemap.xml：包含固定公开栏目、全部已发布文章与已启用内置工具页。 */
export const GET: APIRoute = async ({ site, url }) => {
  const origin = site ?? new URL(url.origin);
  const bindings = env as unknown as AppBindings;

  const entries: SitemapEntry[] = STATIC_PATHS.map((path) => ({
    loc: new URL(path, origin).toString(),
  }));

  // 分页拉取全部已发布文章
  const PAGE_LIMIT = 100;
  const MAX_PAGES = 50;
  for (let pageIndex = 0; pageIndex < MAX_PAGES; pageIndex += 1) {
    const offset = pageIndex * PAGE_LIMIT;
    const res = await app.request(
      `/api/v1/posts?limit=${PAGE_LIMIT}&offset=${offset}`,
      {},
      bindings,
    );
    if (!res.ok) break;
    const data = (await res.json()) as Paginated<PostListItem>;
    const items = Array.isArray(data.items) ? data.items : [];
    for (const post of items) {
      const lastmod = post.publishedAt || undefined;
      entries.push({
        loc: new URL(`/articles/${post.slug}`, origin).toString(),
        lastmod: lastmod ? lastmod.slice(0, 10) : undefined,
      });
    }
    if (items.length < PAGE_LIMIT || offset + items.length >= data.total) break;
  }

  // 拉取已启用的内置工具页（跳过外链跳转工具）
  const toolsRes = await app.request('/api/v1/tools', {}, bindings);
  if (toolsRes.ok) {
    const data = (await toolsRes.json()) as ToolListResponse;
    for (const tool of data.items ?? []) {
      if (tool.toolKey === null && tool.href) continue;
      entries.push({
        loc: new URL(`/tools/${tool.slug}`, origin).toString(),
        lastmod: tool.updatedAt ? tool.updatedAt.slice(0, 10) : undefined,
      });
    }
  }

  const urlsXml = entries
    .map((entry) =>
      [
        '  <url>',
        `    <loc>${escapeXml(entry.loc)}</loc>`,
        entry.lastmod
          ? `    <lastmod>${escapeXml(entry.lastmod)}</lastmod>`
          : null,
        '  </url>',
      ]
        .filter(Boolean)
        .join('\n'),
    )
    .join('\n');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urlsXml}
</urlset>
`;

  return new Response(xml, {
    headers: {
      'content-type': 'application/xml; charset=utf-8',
      'cache-control': 'public, max-age=1800',
    },
  });
};
