import type { APIRoute } from 'astro';

/** 动态生成 robots.txt：放行公开内容，屏蔽后台与 API，并声明 sitemap.xml 地址。 */
export const GET: APIRoute = ({ site, url }) => {
  const origin = site ?? new URL(url.origin);
  const sitemapUrl = new URL('/sitemap.xml', origin).toString();
  const body = [
    'User-agent: *',
    'Allow: /',
    'Disallow: /admin',
    'Disallow: /api/',
    '',
    `Sitemap: ${sitemapUrl}`,
    '',
  ].join('\n');

  return new Response(body, {
    headers: {
      'content-type': 'text/plain; charset=utf-8',
      'cache-control': 'public, max-age=86400',
    },
  });
};
