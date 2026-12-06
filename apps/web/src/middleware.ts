import { defineMiddleware } from 'astro:middleware';
import { loadPublicSiteSettings } from './lib/site';

/** 这些路径不需要站点设置：API 自身、静态资源、媒体、RSS 与站点地图。 */
const SKIP = [
  /^\/api\//,
  /^\/_astro\//,
  /^\/css\//,
  /^\/js\//,
  /^\/assets\//,
  /^\/media\//,
  /^\/favicon(?:\.ico|\.svg)?$/,
  /^\/rss\.xml$/,
  /^\/robots\.txt$/,
  /^\/sitemap\.xml$/,
];

export const onRequest = defineMiddleware(async (context, next) => {
  if (!SKIP.some((pattern) => pattern.test(context.url.pathname))) {
    context.locals.site = await loadPublicSiteSettings();
  }
  return next();
});
