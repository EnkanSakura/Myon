import type { I18nParams, NestedMessageKey } from './i18nKey';
import { interpolateMessage, readMessagePath } from './translation';
import admin from './zh-CN/admin.json';
import common from './zh-CN/common.json';
import home from './zh-CN/home.json';
import site from './zh-CN/site.json';
import tools from './zh-CN/tools.json';

const zhCN = {
  home,
  common,
  site,
  tools,
  admin,
} as const;

/** 界面/站点文案的静态资源。现在只做简体中文；以后加语言时在这里登记。 */
export const supportedLocales = ['zh-CN'] as const;
export type Locale = (typeof supportedLocales)[number];
export const defaultLocale: Locale = 'zh-CN';

export type Messages = typeof zhCN;
export type I18nNamespace = keyof Messages;
export type MessageKey = NestedMessageKey<Messages>;
export type { I18nParams };

const messages: Record<Locale, Messages> = {
  'zh-CN': zhCN,
};

/** 取完整语言包；未知 locale 回退默认语言。 */
export function getMessages(locale: Locale = defaultLocale): Messages {
  return messages[locale] ?? messages[defaultLocale];
}

/** 按命名空间提取子集（用于向浏览器端按需注入前台或后台文案，控制 HTML 体积）。 */
export function getMessagesSubset<K extends I18nNamespace>(
  namespaces: readonly K[],
  locale: Locale = defaultLocale,
): Pick<Messages, K> {
  const full = getMessages(locale);
  const subset = {} as Pick<Messages, K>;
  for (const ns of namespaces) {
    subset[ns] = full[ns];
  }
  return subset;
}

/**
 * 按点路径取一条文案并支持 `{param}` 插值，例如：
 * - `t('home.title')`
 * - `t('site.articles.footRange', { page: 1, totalPages: 3, total: 42 })`
 * 缺失时回退默认语言，再缺失返回 key 本身。
 */
export function t(
  path: MessageKey | (string & {}),
  paramsOrLocale?: I18nParams | Locale,
  locale: Locale = defaultLocale,
): string {
  const isLocaleArg =
    typeof paramsOrLocale === 'string' &&
    (supportedLocales as readonly string[]).includes(paramsOrLocale);
  const resolvedLocale = isLocaleArg ? (paramsOrLocale as Locale) : locale;
  const params = isLocaleArg
    ? undefined
    : (paramsOrLocale as I18nParams | undefined);

  const primary = readMessagePath(getMessages(resolvedLocale), path);
  const resolved =
    typeof primary === 'string'
      ? primary
      : readMessagePath(messages[defaultLocale], path);

  if (typeof resolved !== 'string') return path;
  return interpolateMessage(resolved, params);
}

/** Firefly 风格别名，与 `t()` 等价。 */
export const i18n = t;
