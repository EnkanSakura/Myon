/**
 * 国际化键名类型推导（参考 Firefly src/i18n/i18nKey.ts）。
 * 自动根据语言包 JSON 树推导出所有合法的点路径键名（例如 `site.articles.title`），
 * 编译期即可发现拼写错误或缺失键。
 */
export type NestedMessageKey<T, Prefix extends string = ''> = {
  [K in keyof T & string]: T[K] extends string
    ? `${Prefix}${K}`
    : T[K] extends readonly unknown[]
      ? never
      : T[K] extends Record<string, unknown>
        ? NestedMessageKey<T[K], `${Prefix}${K}.`>
        : never;
}[keyof T & string];

/** 插值参数字典：把文案里的 `{name}` 替换为对应值。 */
export type I18nParams = Record<string, string | number>;
