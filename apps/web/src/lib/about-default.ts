import { type PublicSiteSettings, t } from '@myon/shared';

/**
 * 首页封面「关于（README）」的兜底文案。
 * 正常情况下来自 D1 的 /api/v1/about；本地没有迁移/写入关于页时用它，
 * 保证封面纸卡不空着。站点名与作者取站点设置，模板正文统一维护在 i18n。
 * Markdown 由服务端 @myon/back/markdown 渲染。
 */
export function defaultAboutMarkdown(
  site: Pick<PublicSiteSettings, 'name' | 'author'>,
): string {
  const name = site.name.trim() || t('home.defaults.aboutSiteFallback');
  const author = site.author.trim() || name;
  return t('home.defaults.aboutMarkdown', { name, author });
}
