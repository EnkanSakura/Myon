# 部署指南 · Myon

> 相关文档：[README](../README.md) · [架构与运行时](./ARCHITECTURE.md)

本仓库采用**单 Worker 部署**：`@myon/web`（Astro）在构建时将 `@myon/back`（Hono）打包进同一个 Worker（`myon-blog`），运行时绑定 D1（`DB`）、R2（`MEDIA`）、KV（`SETTINGS`）、Images（`IMAGES`）与静态资产（`ASSETS`）。

> **核心数据归属**
> - **站点设置**（主题色、页脚、首页文案等）存储在 **Workers KV**（`site-settings:v1`），D1 中没有 `settings` 表。
> - **图片文件**只存 **R2**，元数据存于 D1 的 `media_categories` / `media` / `media_aliases` 表，仓库不保存图片资源。
> - **图片降采样**走 Cloudflare Images 绑定（`IMAGES`），账户未开通或失败时回退原图。**不要使用 `/cdn-cgi/image/`**：整站由 Worker 接管（`/*`）时会触发错误 9524。
> - **`apps/web/wrangler.jsonc` 是生成文件、不入库**，本地与 CI 统一通过 `pnpm wrangler:config` 从 `apps/web/wrangler.template.jsonc` 生成。

## 目录

- [1. 前置条件](#1-前置条件)
- [2. 创建 Cloudflare 资源与缓存配置](#2-创建-cloudflare-资源与缓存配置)
- [3. GitHub Secrets 与 Variables](#3-github-secrets-与-variables)
- [4. 本地生成 Wrangler 配置](#4-本地生成-wrangler-配置)
- [5. 自动发布流程（先部署后迁移）](#5-自动发布流程先部署后迁移)
- [6. Cloudflare Access（可选）](#6-cloudflare-access可选)
- [7. Bangumi 定时与本地同步](#7-bangumi-定时与本地同步)
- [8. 部署后验收清单](#8-部署后验收清单)
- [9. 回滚与常见问题](#9-回滚与常见问题)

---

## 1. 前置条件

- Cloudflare 账号（开通 Workers、D1、R2、KV）。
- 自定义域名（可选；托管在 Cloudflare 体验最佳）。
- Node.js **≥ 22.22**、pnpm **11**（由 `packageManager` 固定，可执行 `corepack enable`）。
- 仓库已 fork / clone 并启用 GitHub Actions。

```bash
node -v                # >= 22.22
pnpm -v                # 11.x
pnpm install           # 安装工作区依赖（含锁定版本的 wrangler）
pnpm wrangler:config   # 生成本地 apps/web/wrangler.jsonc
```

> 后续均在 `apps/web` 内通过 `pnpm exec wrangler ...` 调用锁定版本的 wrangler，避免回退到全局版本。

---

## 2. 创建 Cloudflare 资源与缓存配置

先在本地登录 Cloudflare：

```bash
cd apps/web
pnpm exec wrangler login
```

### 2.1 D1 数据库

```bash
cd apps/web
pnpm exec wrangler d1 create myon-blog
```

记录输出中的 `database_id` 并写入 GitHub Secret `CLOUDFLARE_D1_DATABASE_ID`。`database_name` 建议保持 `myon-blog`（`Database Migrate` workflow 按该名称应用迁移）。

本地开发初始化命令（需先执行 `pnpm wrangler:config`）：

```bash
pnpm db:migrate:local
pnpm db:seed:local   # 可选：写入演示数据与本地占位图
```

### 2.2 R2 存储桶

```bash
cd apps/web
pnpm exec wrangler r2 bucket create myon-media
```

若使用自定义桶名，将其配置到 GitHub Variable `R2_BUCKET`（默认 `myon-media`）。

### 2.3 KV 命名空间（站点设置）

```bash
cd apps/web
pnpm exec wrangler kv namespace create myon-blog-settings
```

记录输出中的 32 位十六进制 `id` 并写入 GitHub Secret `CLOUDFLARE_KV_SETTINGS_ID`。

- 若账号中已有可复用的 KV namespace，也可直接填写其 `id`；绑定名固定为 `SETTINGS`（同时被 `@astrojs/cloudflare` 复用作 session KV）。
- 本地开发时默认使用全 0 占位 id，Wrangler 在本地模拟存储，不访问线上资源。
- 从旧版（D1 `settings` 表）升级时，务必在执行 D1 迁移前按 [第 5.3 节](#53-旧站点设置迁移仅从-d1-settings-版本升级时需要) 手动导入 KV。

D1、R2、KV 仅需在首次搭建环境时创建一次。

### 2.4 Cloudflare Images（按需降采样）

无需单独新建资源，`apps/web/wrangler.template.jsonc` 已声明 `images.binding = "IMAGES"`，部署后自动生效：

- 账号需使用现行 **Images 计划**（免费档每月 5,000 次唯一变换，超出按 $0.50 / 1,000 次计费；相同图片与参数每月只计一次）。
- 若账号仍停留在旧版 **Image Resizing** 订阅，`IMAGES` 会报 `9432`，按 Cloudflare Dashboard 提示切换即可；切换前 Worker 会记录日志并回退原图，不会破图。
- 本地与 CI 无需额外配置，Workerd 内置离线 Images 实现可供本地开发与 Playwright E2E 使用。

### 2.5 静态资源缓存与按标签清理

`apps/web/public/_headers` 当前配置如下：

| 路径 | `Cache-Control` | `Cache-Tag` | 说明 |
| --- | --- | --- | --- |
| `/assets/*` | `public, max-age=31536000, immutable` | `myon-assets` | 字体等长期缓存资源，换内容需改文件名 |
| `/css/*` | `public, max-age=31536000, immutable` | `myon-css` | 样式表（页面引用自动附带 `?v=<8位SHA-256>`，发版即换新 URL） |
| `/js/*` | `public, max-age=31536000, immutable` | `myon-js` | 客户端脚本（页面引用自动附带 `?v=<8位SHA-256>`，发版即换新 URL） |
| `/favicon.svg` | `public, max-age=86400` | — | 站点图标（缓存 1 天） |

> `/_astro/*` 构建产物自带文件名 hash，由 `@astrojs/cloudflare` 在构建期自动注入 `public, max-age=31536000, immutable`。

`Cache-Tag` 仅在 Cloudflare 边缘生效（返回浏览器前会移除）。发布后若需立即刷新边缘样式/脚本：

- **Dashboard**：`Caching → Configuration → Purge Cache → Custom Purge`，选择按 **Tag** 清理 `myon-css,myon-js`（或 `myon-assets`）。
- **API**（需为 token 授予该 Zone 的 `Cache Purge` 权限）：

  ```bash
  curl -sS -X POST "https://api.cloudflare.com/client/v4/zones/$ZONE_ID/purge_cache" \
    -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" \
    -H "Content-Type: application/json" \
    --data '{"tags":["myon-css","myon-js"]}'
  ```

> Purge 只清理边缘缓存，已缓存在访客浏览器中的旧 CSS/JS 会按 `max-age=3600` 自然过期或通过硬刷新更新。

---

## 3. GitHub Secrets 与 Variables

配置入口：仓库 `Settings → Secrets and variables → Actions`。

### 3.1 Repository Secrets

前 4 项用于部署流程；后 6 项为 **Worker 运行时密钥**，由 `Deploy` workflow 通过 `wrangler deploy --secrets-file` 自动同步到 Worker（未配置的项自动跳过）。

| 名称 | 必填 | 作用域 | 用途 |
| --- | --- | --- | --- |
| `CLOUDFLARE_API_TOKEN` | 是 | GitHub Actions | 部署 Worker 与执行 D1 远程迁移 |
| `CLOUDFLARE_ACCOUNT_ID` | 是 | GitHub Actions | Cloudflare 账号 ID |
| `CLOUDFLARE_D1_DATABASE_ID` | 是 | GitHub Actions | 第 2.1 节创建的 D1 `database_id` |
| `CLOUDFLARE_KV_SETTINGS_ID` | 是 | GitHub Actions | 第 2.3 节创建的 KV namespace `id` |
| `ADMIN_TOKEN` | 否 | Worker Secret | 未接入 Access 时的后台令牌（与 Access 二选一） |
| `ACCESS_TEAM_DOMAIN` | 否 | Worker Secret | Cloudflare Access 团队域名（如 `myon.cloudflareaccess.com`） |
| `ACCESS_AUD` | 否 | Worker Secret | 保护 `/admin*` 的 Access 应用 Audience Tag（与上项成对配置） |
| `BANGUMI_ACCESS_TOKEN` | 否 | Worker Secret | Bangumi 同步访问令牌 |
| `BANGUMI_USERNAME` | 否 | Worker Secret | Bangumi 用户名（与上项成对配置，缺一则跳过同步） |
| `IMG2WEBP_TOKEN` | 否 | Worker Secret | GIF → animated WebP 外部服务令牌（未配时后台 GIF 上传返回 503） |

`CLOUDFLARE_API_TOKEN` 最小权限建议（可基于 `Edit Cloudflare Workers` 模板追加）：

- `Account → Workers Scripts → Edit`
- `Account → D1 → Edit`
- `Account → Workers KV Storage → Edit`
- `Account → R2 → Edit`（仅需在自动化中管理 R2 bucket 时勾选）

### 3.2 Repository Variables

| 名称 | 必填 | 默认值 | 用途 |
| --- | --- | --- | --- |
| `SITE_URL` | 否 | `https://www.myon.top` | 写入 Worker 变量 `SITE_URL`（注意：RSS 与 canonical 地址当前来自 `apps/web/astro.config.mjs` 的 `site`） |
| `R2_BUCKET` | 否 | `myon-media` | 写入 R2 绑定的 bucket 名称 |

### 3.3 Worker 运行时密钥说明

- `Deploy` workflow 会把已配置的 6 项运行时密钥写入临时 JSON（权限 `0600`），随 `wrangler deploy --secrets-file` 增量上传并在部署结束后立即删除临时文件（日志不打印密钥值）。
- 首次部署无需提前手工创建密钥；后续每次 `Deploy` 会以 Repository Secret 覆盖同名密钥（未配置的旧密钥不会被删除）。
- 如需本地直连生产临时修改单个密钥（先确保已运行 `pnpm wrangler:config`）：

```bash
cd apps/web
pnpm exec wrangler secret put ADMIN_TOKEN
# 其他可选密钥：ACCESS_TEAM_DOMAIN / ACCESS_AUD / BANGUMI_ACCESS_TOKEN / BANGUMI_USERNAME / IMG2WEBP_TOKEN
```

---

## 4. 本地生成 Wrangler 配置

`apps/web/wrangler.jsonc` 不入库，克隆仓库或切换环境后先执行：

```bash
pnpm install
pnpm wrangler:config
```

支持通过环境变量覆盖模板默认值：

```bash
D1_DATABASE_ID=xxxx-xxxx KV_SETTINGS_ID=xxxx R2_BUCKET=myon-media \
  SITE_URL=https://www.myon.top ENVIRONMENT=development pnpm wrangler:config
```

脚本 `apps/web/scripts/generate-wrangler.mjs` 会校验 JSON 合法性、`main = "./src/worker.ts"`、`triggers.crons` 与 `SETTINGS` KV 绑定是否存在。生成后即可启动本地开发：

```bash
cp apps/web/.dev.vars.example apps/web/.dev.vars
pnpm dev
```

注意事项：

- 改动绑定或环境变量时，只改 **`apps/web/wrangler.template.jsonc`**，不要手改生成物 `apps/web/wrangler.jsonc`。
- 绑定变更后运行 `pnpm types` 重新生成 **`apps/web/worker-configuration.d.ts`**（该类型文件入库，随代码一并提交）。

---

## 5. 自动发布流程（先部署后迁移）

推送到 `main` 后，两个 GitHub Actions workflow 按顺序串联执行（均绑定 `production` Environment，可按需配置人工审批）：

```text
push main
  └─ Deploy（构建 + 同步 Worker secrets + 上传单 Worker）
       └─ Database Migrate（对生产 D1 应用增量迁移）
```

| Workflow | 文件 | 职责 | 触发方式 |
| --- | --- | --- | --- |
| `Deploy` | `.github/workflows/deploy.yml` | 生成生产配置（强制 `preview_urls: false`）、构建、同步运行时密钥、`wrangler deploy` | push `main` / 手动 |
| `Database Migrate` | `.github/workflows/migrate.yml` | 按编号对生产 D1 `myon-blog` 执行 `packages/back/migrations/` | `Deploy` 成功后 / 手动 |

> **为什么先部署后迁移**：新 Worker 上线前应保证兼容旧表结构（例如先不再读取即将删除的列），即使迁移延迟或失败也不会导致线上大面积 500。手动发布时请先跑 `Deploy`，确认成功后再跑 `Database Migrate`。

### 5.1 Deploy 关键步骤

1. `pnpm install --frozen-lockfile`；
2. 校验 `CLOUDFLARE_D1_DATABASE_ID` 与 `CLOUDFLARE_KV_SETTINGS_ID` 非空；
3. `pnpm wrangler:config` 生成生产配置，并强制将 `preview_urls` 写回 `false`；
4. `pnpm build` 构建 Astro 与 `@myon/back` 到 `apps/web/dist`；
5. 生成临时 `worker-secrets.json` 并执行 `wrangler deploy --secrets-file`，完成后删除临时文件。

### 5.2 Database Migrate 关键步骤

1. 校验 `CLOUDFLARE_D1_DATABASE_ID` 非空并生成生产配置；
2. 在 `apps/web` 下执行 `pnpm exec wrangler d1 migrations apply myon-blog --remote`，顺序应用 `packages/back/migrations/`（当前覆盖 `0001` 至 `0022`，近期迁移包括 `0013/0014` 移除旧 `media`/`settings` 表、`0015–0017` 补齐追番类型/简评/封面来源、`0018` 删除 `moments.tag`、`0019/0020` 新增媒体尺寸档位与元数据表、`0021` 初始化站内工具、`0022` 为动态新增多图 `media` 字段）。

### 5.3 旧站点设置迁移（仅从 D1 `settings` 版本升级时需要）

`0014_drop_settings.sql` 会删除旧 D1 `settings` 表。若是旧版升级，**务必在 `Database Migrate` 执行前**手动导出并写入 KV：

```bash
cd apps/web

# 1. 导出旧设置
pnpm exec wrangler d1 execute myon-blog --remote --json --command "SELECT key, value FROM settings" > /tmp/myon-settings.json

# 2. 将 results[0].results 整理为扁平 JSON 对象：
#    { "site_name": "Myon", "theme_color": "#EC88C2", ... }
#    保存为 /tmp/myon-settings-kv.json 后写入 KV
pnpm exec wrangler kv key put site-settings:v1 --path /tmp/myon-settings-kv.json --namespace-id <KV_SETTINGS_ID> --remote
```

全新部署跳过本节：KV 为空时系统自动使用 `@myon/shared` 默认值，登录后台保存即可持久化。

---

## 6. Cloudflare Access（可选）

未接入 Access 时后台写接口使用 `ADMIN_TOKEN`；生产环境推荐接入 **Cloudflare Access**。**只需创建一个 Self-hosted 应用**：

| 应用 | 保护路径 | 说明 |
| --- | --- | --- |
| 后台 | `/admin*` | 访问后台页面时触发邮箱 / SSO 登录 |
| 后台（同应用扩展，可选） | `/api/v1/admin/*` | 需要 Service Token（如 HarmonyOS / 脚本客户端）直调写接口时，在**同一个** Self-hosted 应用内新增该 Destination，共用同一 `ACCESS_AUD` |

配置步骤（`Cloudflare Zero Trust → Access → Applications → Self-hosted`）：

1. 新建应用：域名填写后台访问域名（不要填 `www` 规范域名，后台只走直连 apex），路径填写 `/admin*`，配置允许策略（Action：`Allow`）。
2. 若需移动端 / 脚本（非浏览器客户端）访问后台 API，可在**同一个应用**里追加 Destination `/api/v1/admin/*`，再在 `Service credentials → Service Tokens` 创建 Service Token，并在该应用新增一条 Action 为 **`Service Auth`** 的策略（Include → Service Token）。`Service Auth` 会先于 `Allow` 评估；建议保持 `401 Response` 默认关闭，以免影响未登录浏览器访问 `/admin` 自动跳转登录页。
3. 复制应用的 **Audience Tag**（`ACCESS_AUD`）与团队域名（`ACCESS_TEAM_DOMAIN`，如 `<team>.cloudflareaccess.com`）。
4. 将两者配入 GitHub Repository Secrets 并重新运行 `Deploy`（必须成对配置，缺一项将回退到 `ADMIN_TOKEN` 模式）。
5. 鉴权机制：
   - `/admin*` 与带 Service Token 的 `/api/v1/admin/*`（命中同一应用时）由 Access 注入 `Cf-Access-Jwt-Assertion` 请求头；
   - 浏览器同源访问 `/api/v1/admin/*` 若未覆盖该路径，则由 Worker 校验登录时写入的 `CF_Authorization` cookie（复用同一 `ACCESS_AUD`）；
   - Worker 仅接受 `type: "app"` 令牌，拒绝未登录即可拿到的 `meta` 跳转令牌；身份字段按 `sub` / `email` / `common_name` 顺序取第一个非空值（Service Token 的 `sub` 为空串，身份在 `common_name`）；所有后台接口响应均带 `Cache-Control: no-store`。

> **不要为 `/api/v1/admin/*` 单独新建第二个 Access 应用**：同一域名下两个应用拥有不同 AUD 却共用 `CF_Authorization` cookie，会导致后台 `fetch` 被 302 到登录域并触发浏览器 CORS 拦截。

验证方法：无痕窗口访问 `https://<后台域名>/admin` 应跳转 Access 登录；登录后 `/api/v1/admin/settings` 返回 200；不带凭证直接 `curl /api/v1/admin/settings`：仅保护 `/admin*` 时由 Worker 返回 401，同时扩展了 `/api/v1/admin/*` 时由 Access 边缘拦截（通常 302/401）；带有效 `CF-Access-Client-Id` 与 `CF-Access-Client-Secret` 请求 `https://<后台域名>/api/v1/admin/settings` 应返回 200。

---

## 7. Bangumi 定时与本地同步

- **生产定时同步**：`apps/web/src/worker.ts` 的 `scheduled` 每 6 小时（`0 */6 * * *`）调用 `syncBangumi()`，直连 `api.bgm.tv`；需要成对配置 `BANGUMI_ACCESS_TOKEN` 与 `BANGUMI_USERNAME`。
- **手动触发与日志**：可在后台 `/admin/bangumi` 点击「同步 Bangumi」，或在 `apps/web` 下执行 `pnpm exec wrangler tail` 查看同步日志。
- **本地代理同步**：本地开发可运行代理脚本写入本地 D1（默认代理 `http://127.0.0.1:7890`，可用 `BANGUMI_PROXY` 覆盖，`BANGUMI_PROXY=` 表示直连，凭据优先读环境变量，其次读 `apps/web/.dev.vars`）：

```bash
pnpm bangumi:sync:local --dry-run   # 仅预览拉取结果
pnpm bangumi:sync:local             # 写入本地 D1
```

---

## 8. 部署后验收清单

将 `<域名>` 替换为实际线上域名：

```bash
curl -fsS https://<域名>/api/health
curl -fsS -o /dev/null -w '%{http_code}\n' https://<域名>/
curl -fsS -o /dev/null -w '%{http_code}\n' https://<域名>/articles
curl -fsS -o /dev/null -w '%{http_code}\n' https://<域名>/rss.xml
curl -fsS -o /dev/null -w '%{http_code}\n' https://<后台域名>/admin   # Access 模式下返回 302
```

人工核对：

- [ ] 首页、文章、动态、展柜、追番、工具 6 个前台入口正常渲染（图片 404 表示 R2 尚未上传对应对象）。
- [ ] `/tools` 与 `/tools/<slug>` 工具工作台可正常打开并与后台列表一致。
- [ ] 后台 `/admin` 可访问并登录，`/admin/settings` 保存后刷新仍保持新值（确认 KV 写入生效）。
- [ ] 在 `/admin/media` 上传图片后前台 `/media/<key>` 可正常展示。
- [ ] `/rss.xml` 中的站点域名与 `apps/web/astro.config.mjs` 的 `site` 一致。
- [ ] `/admin/bangumi` 手动同步返回预期结果，Dashboard → Worker → Triggers 中可见 6 小时 Cron。
- [ ] Workers Logs / `wrangler tail` 无持续报错。

---

## 9. 回滚与常见问题

### 回滚

```bash
cd apps/web
pnpm exec wrangler deployments list
pnpm exec wrangler rollback <version-id>   # 不传参数默认回滚到上一个 100% 流量版本
```

也可在 GitHub Actions 中针对上一个正常提交重新运行 `Deploy`。注意：**回滚 Worker 不会回滚已应用的 D1 迁移**。

### 常见问题

| 现象 | 排查方向 |
| --- | --- |
| `Deploy` / `Database Migrate` 在 `Check required secrets` 失败 | 检查仓库 Secret：`Database Migrate` 必填 `CLOUDFLARE_D1_DATABASE_ID`，`Deploy` 还需 `CLOUDFLARE_KV_SETTINGS_ID` |
| 设置页保存后刷新丢失或始终显示默认值 | 检查 Worker 是否绑定 `SETTINGS` KV；本地可用 `wrangler kv key get site-settings:v1 --local --namespace-id <id>` 检查；生产核对 `CLOUDFLARE_KV_SETTINGS_ID` |
| 旧版升级后站点设置恢复默认值 | 升级前未把 D1 `settings` 导入 KV；详见 [第 5.3 节](#53-旧站点设置迁移仅从-d1-settings-版本升级时需要) |
| 本地复现 Deploy 构建失败 | `generate-wrangler.mjs` 读取的是 `D1_DATABASE_ID` / `KV_SETTINGS_ID`，而非 GitHub Secret 名称 `CLOUDFLARE_*` |
| `wrangler deploy` 报 401/403 | 核对 `CLOUDFLARE_API_TOKEN` 权限、有效期与 `CLOUDFLARE_ACCOUNT_ID` |
| D1 迁移提示找不到数据库 | 确认库名为 `myon-blog` 且 `CLOUDFLARE_D1_DATABASE_ID` 正确；请在 `apps/web` 目录下执行 `pnpm exec wrangler d1 migrations list myon-blog --remote` |
| Cron 不触发 | 确认生成配置包含 `triggers.crons` 且已部署到生产（Cron 仅在生产 Worker 触发），在 Dashboard → Triggers 核对 |
| 后台接口返回 401 | Access 模式：核对 `ACCESS_TEAM_DOMAIN` 与 `ACCESS_AUD` 成对配置且 AUD 来自保护 `/admin*` 的后台 Access 应用（见第 6 节）；令牌模式：核对 `x-admin-token` 与 `ADMIN_TOKEN` 一致 |
| 后台接口返回 503 | Worker 未配置 Access 且未配置 `ADMIN_TOKEN`；在 Repository Secrets 补齐后重新部署 |
| Bangumi 同步提示 `not_configured` | 缺少 `BANGUMI_ACCESS_TOKEN` 或 `BANGUMI_USERNAME`，补齐后重新部署 |
| 图片 404 或上传后不可见 | 核对 `R2_BUCKET` 与真实桶名一致；媒体只从 R2 读取，后台 `/admin/media` 读取 D1 元数据并在首次打开时与 R2 对齐 |
| RSS / 绝对链接域名不对 | 修改 `apps/web/astro.config.mjs` 的 `site` 并重新构建部署 |
| 本地 `wrangler` 提示缺少配置 | 先在根目录执行 `pnpm wrangler:config` 生成 `apps/web/wrangler.jsonc` |
| `apps/web/wrangler.jsonc` 出现在 `git status` | 根目录 `.gitignore` 已忽略该文件；若历史提交曾跟踪，执行一次 `git rm --cached apps/web/wrangler.jsonc` |
| Windows 启动 `pnpm dev` 报 `CreateDirectory: #5 拒绝访问`（`miniflare-email-store`） | 目录被标记为低完整性级别导致 `workerd.exe` 无法写 `%TEMP%`；在 PowerShell 执行 `icacls <仓库根目录> /setintegritylevel "(OI)(CI)M" /T /C /Q` 后重试 |
| Windows 本地跑 `pnpm test:e2e` 偶发 `Miniflare.dispatchFetch: fetch failed` | 默认高并发可能压垮本地单进程 Miniflare `workerd`；可降低并发执行 `pnpm --filter @myon/web test:e2e -- --workers=2` |
