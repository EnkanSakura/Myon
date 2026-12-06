// @ts-check

import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import cloudflare from '@astrojs/cloudflare';
import { defineConfig } from 'astro/config';

const publicDir = fileURLToPath(new URL('./public', import.meta.url));

/**
 * 为 public/css 与 public/js 下的静态文件生成 8 位 SHA-256 内容哈希。
 * 页面通过 assetUrl() 拼接 `?v=<hash>`，发版即切换 URL，配合 immutable 长期缓存避免旧样式残留。
 */
function collectPublicAssetHashes() {
  /** @type {Record<string, string>} */
  const hashes = {};
  /** @param {string} dir */
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const fullPath = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
        continue;
      }
      if (!entry.isFile()) continue;
      const rel = `/${relative(publicDir, fullPath).replaceAll('\\', '/')}`;
      hashes[rel] = createHash('sha256')
        .update(readFileSync(fullPath))
        .digest('hex')
        .slice(0, 8);
    }
  };
  for (const sub of ['css', 'js']) {
    walk(join(publicDir, sub));
  }
  return hashes;
}

const publicAssetHashes = collectPublicAssetHashes();

// 主站：Astro SSR + Cloudflare Workers + D1 + R2
// 设计稿在 git 分支 design；生产页面逐步迁移到 src/pages。
export default defineConfig({
  site: 'https://www.myon.top',
  output: 'server',
  // 关掉开发工具条：它会盖住页面底部，而 Playwright 会穿透 shadow DOM
  // 匹配到它内部的 h1，导致 E2E 选择器误命中。
  devToolbar: { enabled: false },
  vite: {
    define: {
      __ASSET_HASHES__: JSON.stringify(publicAssetHashes),
    },
  },
  adapter: cloudflare({
    // 构建期处理图片，避免依赖 Cloudflare Images 绑定
    imageService: 'compile',
    // 站点设置与 Astro 的 session 共用同一个 KV 命名空间（绑定名 SETTINGS），
    // 否则适配器会自动注入一个没有 id 的 SESSION 绑定，生产部署会失败。
    sessionKVBindingName: 'SETTINGS',
  }),
});
