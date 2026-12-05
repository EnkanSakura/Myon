import type { I18nParams } from './i18nKey';

/** 按点路径从嵌套对象读取值。 */
export function readMessagePath(source: unknown, path: string): unknown {
  let current: unknown = source;
  for (const part of path.split('.')) {
    if (!current || typeof current !== 'object') return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

/** 将 `{key}` 占位符替换为参数值；未提供参数时保留原占位符。 */
export function interpolateMessage(
  template: string,
  params?: I18nParams,
): string {
  if (!params) return template;
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, name: string) => {
    const value = params[name];
    return value === undefined || value === null ? match : String(value);
  });
}
