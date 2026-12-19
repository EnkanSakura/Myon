# 架构与运行时事实

> 面向开发者、维护者与自动化代理的运行时事实清单（按 `2026-12` 代码核对）。
> 相关文档：[README](../README.md) · [部署指南](./DEPLOY.md) · [设计规范](../design-spec.md) · [前端平台约定](./FRONTEND-AUDIT.md)

## 1. 部署单元与代码分层

- **Monorepo 结构**：
  - `apps/web`（`@myon/web`）：Astro 7 SSR 前台/后台页面、静态样式与脚本、自定义 Worker 入口、Playwright E2E。
  - `packages/back`（`@myon/back`）：Hono 4 API、Drizzle ORM schema 与迁移、Markdown / 媒体 / Bangumi / 工具代理等服务端逻辑与单元测试。
  - `packages/shared`（`@myon/shared`）：共享 TypeScript 类型、Zod 校验契约、站点设置键名与默认值、工具定义与全站中文 i18n（`packages/shared/src/i18n/`）。
- **单一 Worker 部署**：`@myon/web` 构建时把 `@myon/back` 打包进同一个 Cloudflare Worker `myon-blog`，没有独立 API 服务或第二个部署单元。
- **自定义 Worker 入口**：`apps/web/src/worker.ts` 负责维护模式拦截、访问统计记录、公开 HTML 缓存头注入与 Cron `scheduled` 调度，其余请求交给 Astro 的 `handle`。
- **静态资源**：构建产物 `./dist` 通过 Workers Static Assets 绑定为 `ASSETS`。
- **配置与类型生成**：
  - `apps/web/wrangler.template.jsonc` + 环境变量 → `pnpm wrangler:config` → `apps/web/wrangler.jsonc`（**生成物，不入库**）。
  - `apps/web/worker-configuration.d.ts` 由 `pnpm types` 生成（**入库但不手改**，改绑定后重新生成并随代码提交）。
- **运行时安全参数**：`compatibility_date = "2026-10-12"`，`compatibility_flags = ["global_fetch_strictly_public"]`，`preview_urls = false`（禁用可绕过自定义域名与 Access 的版本预览地址）。

## 2. 运行时绑定与变量

| 类型 | 名称 | 用途 |
| --- | --- | --- |
| D1 | `DB` | 内容、工具、媒体元数据与访问统计（表清单见第 3 节） |
| R2 | `MEDIA` | 图片文件对象存储，`/media/<key>` 唯一数据源 |
| KV | `SETTINGS` | 站点设置（唯一键 `site-settings:v1`），同时供 `@astrojs/cloudflare` 复用作 session 绑定 |
| Images | `IMAGES` | `/media/<key>?size=&q=` 按需降采样转 WebP，不可用时回退原图 |
| Assets | `ASSETS` | Worker 构建产物与 `public/` 静态资源 |
| 变量 | `SITE_URL` | 站点地址变量（默认 `https://www.myon.top`；RSS 与绝对链接当前读取 `apps/web/astro.config.mjs` 的 `site`） |
| 变量 | `ENVIRONMENT` | 运行环境标记（本地 `development`，生产 `production`） |
| 密钥 | `ADMIN_TOKEN` | 未启用 Access 时的后台写接口令牌（`x-admin-token`） |
| 密钥 | `ACCESS_TEAM_DOMAIN` / `ACCESS_AUD` | Cloudflare Access JWT 校验参数（成对配置后优先于 `ADMIN_TOKEN`） |
| 密钥 | `BANGUMI_ACCESS_TOKEN` / `BANGUMI_USERNAME` | Bangumi 定时与手动同步凭据（缺任一时自动跳过同步） |
| 密钥 | `IMG2WEBP_TOKEN` | GIF → animated WebP 外部转换服务的 Bearer 令牌（仅保留在 Worker 端） |

- 修改绑定或变量模板时只改 `apps/web/wrangler.template.jsonc` 与 `apps/web/scripts/generate-wrangler.mjs`，随后执行 `pnpm wrangler:config && pnpm types`。
- 定时任务：`triggers.crons = ["0 */6 * * *"]`，在 `worker.ts` 的 `scheduled` 钩子中调用 `syncBangumi` 与访问明细清理（`pruneTraffic`）。

## 3. 数据归属

### D1（绑定 `DB`，schema：`packages/back/src/db/schema.ts`）

| 表 | 说明 |
| --- | --- |
| `posts` | 文章（slug、标题、摘要、Markdown 正文、发布状态、分类、封面 `cover_key`、阅读时长） |
| `site_content` | 站点级长文本（如 `key = 'about'` 的关于页 Markdown） |
| `moments` | 动态（正文、分类、可见性、置顶、单图兼容字段 `media_key`/`media_size` 与多图 JSON 数组 `media`） |
| `gallery_items` | 展柜藏品（编号、名称、分类、年代、备注、图位 `media_key`/`media_size`、陈列开关与排序） |
| `bangumi_shows` | 追番条目（5 类 `subject_type`、进度、评分、简评 `comment`、封面来源 `cover_source`），仅由同步维护 |
| `tools` | 站内工具目录（前台 `/tools` 与后台 `/admin/tools` 共用，区分内置 `tool_key` 与自定义 `href`） |
| `page_views` | 按天记录的访问明细（`day`、`visitor` 哈希指纹、`path`），后台总览聚合最近 30 天 |
| `media_categories` / `media` / `media_aliases` | 媒体元数据：自定义分类、R2 key、文件名、尺寸与最多 8 个搜索别名 |

- **没有 `settings` 表**：站点设置已迁移至 KV。
- **文件与元数据分离**：图片文件只存 R2，R2 key 格式为 `uploads/<yyyymm>/<uuid>-<name>`，不含分类名，修改分类或别名不会改变图片 URL。
- **迁移约定**：只在 `packages/back/migrations/` 末尾追加新 SQL（当前至 `0022_moment_media.sql`），已应用的迁移禁止修改、删除或重命名；schema 变更与迁移脚本放在同一个提交中。

### KV（绑定 `SETTINGS`）

- 唯一配置键为 `site-settings:v1`，存储整份站点设置 JSON；键名与默认值定义在 `@myon/shared` 的 `siteSettingKeys` / `settings.ts`，缺失字段自动回退默认值。
- `@astrojs/cloudflare` 适配器同样配置 `sessionKVBindingName: 'SETTINGS'`，避免构建期额外注入未配置的 `SESSION` 绑定。

## 4. API 契约

- 组合根：`packages/back/src/app.ts`，挂载全局 `secureHeaders()`、不版本化的健康探针 `GET /api/health`，以及 `app.route(apiBasePath, v1)`（常量定义在 `@myon/shared`）。
- 版本演进：`/api/v1` 只增不改；破坏性改动新增 `/api/v2` 并行挂载。
- 通用格式：列表接口统一返回 `{ items, total, limit, offset }`（页面按 `?page=` 服务端分页）；错误统一为 `{ "error": "..." }`；后台响应强制 `Cache-Control: no-store`。

| 分组 | 路径前缀 | 鉴权 | 主要端点 |
| --- | --- | --- | --- |
| 健康检查 | `/api/health` | 无 | `GET /api/health` |
| 公开只读 | `/api/v1` | 无 | `GET /posts`、`/posts/:slug`、`/about`、`/site`、`/icons`、`/tools`、`/link-preview`、`/moments`、`/categories`、`/gallery`、`/bangumi`、`/bangumi/cover`、`/bangumi/featured`、`/bangumi/ranking`、`/bangumi/categories`、`/stats` |
| 工具工作台 | `/api/v1/tools` | 无（域名白名单） | `GET /x/media`、`/x/proxy`、`GET /comics/platforms`、`POST /comics/:platform/resolve`、`/comics/:platform/pages`、`GET /comics/:platform/image`（流式中转，不写 D1/R2） |
| 统计与后台 | `/api/v1/admin/*` 与 `/api/v1/traffic` | `requireAdmin` | `GET /traffic`、`GET/PUT /settings`、`PUT /about`、`/posts`（列表/详情/增/改/删）、`/moments`（增/改/删/查）、`/gallery`（增/改/删/查）、`POST /bangumi/sync`、`PUT /bangumi/featured`、`PUT /bangumi/ranking`、`PUT /bangumi/categories`、`/tools`（增/改/删/查）、`/media`（查/上传/改分类别名/删）、`/media/categories`（增/改/删/查）、`POST /media/gif-webp` |

> 追番条目本体仅由定时任务或 `POST /api/v1/admin/bangumi/sync` 同步维护，不提供手工 CRUD 接口；推荐条目、作品排行与类别排序/可见性可通过对应 `PUT /api/v1/admin/bangumi/*` 端点配置。

## 5. 页面与渲染分层

- **前台页面**：`/`（七页翻页封面）、`/articles`、`/articles/:slug`、`/moments`、`/gallery`、`/bangumi`、`/tools`、`/tools/:slug`、`/rss.xml`、`/media/<key>`。
- **后台页面**：`/admin` 及 `/admin/{articles,moments,gallery,bangumi,tools,media,settings,about}`。
- **统一壳体**：前台内页统一使用 `SiteLayout.astro`，后台统一使用 `AdminLayout.astro`；底栏只由 `SiteBar.astro` 渲染，主题色变量只由 `ThemeTokens.astro` 注入。
- **进程内取数**：页面在 Astro frontmatter 中通过进程内 `app.request('/api/v1/...')` 取数，不直接 import Drizzle 或操作 SQL，避免首屏客户端二次请求。
- **i18n 与文案**：前后台静态文案统一维护在 `packages/shared/src/i18n/zh-CN/`，服务端通过 `t()` 渲染，浏览器端由 `I18nScript.astro` 按命名空间注入并通过 `window.MyonI18n.t()` 读取。

## 6. 请求、路由与缓存链路

`apps/web/src/worker.ts` 的处理顺序：

1. **维护模式**：对前台 HTML GET 请求检查 KV 中的 `maintenance_enabled`，开启时返回 503 维护页（`Cache-Control: no-store`、`Retry-After: 600`），放行 `/admin`、`/api`、静态资源与 `/rss.xml`。
2. **页面渲染与统计**：交由 Astro `handle` 渲染；对符合条件的前台 200 请求异步写入 `page_views`。
3. **缓存头**：
   - **公开 HTML**：写入 Worker 内部 `caches.default` 时使用 `Cache-Control: public, max-age=0, s-maxage=300`（键含 KV `html-cache-epoch:v1`，后台写入或定时同步后秒级失效）；对外层第三方边缘 CDN 与浏览器统一返回 `Cache-Control: no-cache` 与 `CDN-Cache-Control: no-store`（本地 dev 为 `no-store`），避免外层 CDN 不感知 KV 版本号而继续返回旧 HTML。
   - **静态资源**：`apps/web/public/_headers` 为 `/assets/*`（`myon-assets`，1 年 `immutable`）、`/css/*`（`myon-css`，1 小时）、`/js/*`（`myon-js`，1 小时）配置缓存与 `Cache-Tag`，为 `/favicon.svg` 配置 1 天缓存；`/_astro/*` 由适配器自动注入 `immutable`。
   - **媒体图片**：`/media/<key>` 仅从 R2 读取；携带 `?size=&q=` 时经 `IMAGES` 绑定转 WebP，转换失败或体积更大时自动回退原图。不使用 `/cdn-cgi/image/`（整站路由归 Worker 接管会触发 9524）。
   - **站点设置**：在 Astro middleware 中每次请求读取一次并注入 `Astro.locals.site`，各页面直接复用。

## 7. 发布与常用命令

- **生产发布链**：`push main` → `Deploy`（构建 + 同步 Worker secrets + 上传单 Worker）→ `Database Migrate`（应用 D1 迁移）。**先部署后迁移**：新版代码需兼容旧表结构，避免迁移延迟或失败导致线上 500。
- **PR 检查链**（`.github/workflows/ci.yml`）：`pnpm lint` → `pnpm check` → `pnpm test` → `pnpm build` → `pnpm deploy:dry` → `pnpm test:e2e`。

| 命令 | 用途 |
| --- | --- |
| `pnpm wrangler:config` | 由模板与环境变量生成 `apps/web/wrangler.jsonc` |
| `pnpm types` | 重新生成 `apps/web/worker-configuration.d.ts` |
| `pnpm db:migrate:local` / `pnpm db:seed:local` | 本地 D1 迁移 / 演示种子数据 |
| `pnpm deploy:dry` | 打包并检查绑定配置（不上线） |
| `pnpm deploy` | 生产部署（通常由 GitHub Actions 执行） |

## 8. 不可突破的架构边界

- 不新增第二个 Worker、Pages 项目或独立的 API 服务，不新增第二份 wrangler 配置。
- 不手改生成物：`apps/web/wrangler.jsonc`、`apps/web/worker-configuration.d.ts`、`dist/`、`.astro/`。
- 页面层不直连 D1、不 import Drizzle、不拼接 SQL；一切数据走 `/api/v1`。
- 不在页面硬编码站点文案、主题色、备案号或联系方式，统一从 KV 站点设置或 `@myon/shared` i18n 读取。
- 不新增无鉴权的写接口；所有后台写端点必须挂在 `/api/v1/admin/*` 并经过 `requireAdmin`。
