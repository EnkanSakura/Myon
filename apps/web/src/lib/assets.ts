/**
 * 静态资源版本化辅助：为 `public/css/*` 与 `public/js/*` 附加构建期 8 位内容哈希（`?v=<hash>`）。
 * 哈希表由 `astro.config.mjs` 的 `vite.define.__ASSET_HASHES__` 在构建时静态注入，
 * Worker 运行时不触碰文件系统，既能安全启用 1 年 immutable 缓存，也能确保改文件即刷新。
 */
declare const __ASSET_HASHES__: Record<string, string> | undefined;

const ASSET_HASHES: Record<string, string> =
  typeof __ASSET_HASHES__ === 'object' && __ASSET_HASHES__ !== null
    ? __ASSET_HASHES__
    : {};

export function assetUrl(path: string): string {
  const hash = ASSET_HASHES[path];
  return hash ? `${path}?v=${hash}` : path;
}
