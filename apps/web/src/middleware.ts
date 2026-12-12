import { defineMiddleware } from 'astro:middleware';
import {
  FEED_AND_META_PATH_PATTERNS,
  STATIC_AND_API_PATH_PATTERNS,
} from '@myon/back/site';
import { loadPublicSiteSettings } from './lib/site';

/** 这些路径不需要站点设置：API 自身、静态资源、媒体、RSS 与站点地图。 */
const SKIP: readonly RegExp[] = [
  ...STATIC_AND_API_PATH_PATTERNS,
  ...FEED_AND_META_PATH_PATTERNS,
];

export const onRequest = defineMiddleware(async (context, next) => {
  if (!SKIP.some((pattern) => pattern.test(context.url.pathname))) {
    context.locals.site = await loadPublicSiteSettings();
  }
  return next();
});
