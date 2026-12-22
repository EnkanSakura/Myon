<div align="center">

<img src="./apps/web/public/favicon.svg" width="88" height="88" alt="Myon Logo" />

# Myon

> 杂志风格的个人博客与工具站，基于 **Astro 7 SSR + Hono 4** 构建，单 **Cloudflare Worker** 部署。
> 
> ![Node.js >= 22.22](https://img.shields.io/badge/node.js-%3E%3D22.22-brightgreen)
![pnpm 11](https://img.shields.io/badge/pnpm-11-f69220)
![Astro 7](https://img.shields.io/badge/Astro-7-ff5d01)
![Hono 4](https://img.shields.io/badge/Hono-4-e36002)
![TypeScript 6](https://img.shields.io/badge/TypeScript-6-3178c6)
![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers-f38020)
[![License](https://img.shields.io/badge/License-MITNC--1.0-EC88C2)](LICENSE)

</div>

---

⚡ **单 Worker 一体化**: `@myon/web`（Astro SSR）构建时内置 `@myon/back`（Hono API），统一绑定 D1 / R2 / KV / Images / Cron

🎨 **同人志视觉系统**: `#EC88C2` 粉墨主色、硬边框与硬阴影，原生支持系统 / 浅色 / 深色三态主题

📱 **全端响应式适配**: 桌面端与竖屏 / 移动端专项调优，窄屏单行顶底栏与二级导航菜单

🔧 **即装即用后台**: 独立暗色制作台覆盖内容、媒体库、Bangumi 同步与 KV 站点设置

## 🖼️ 界面预览

<table width="100%" align="center">
  <tr>
    <td width="60%" colspan="2" align="center">
      <img src="./docs/images/home.png" alt="Myon 主页桌面端" />
      <br />
      <sub>主页封面（桌面端）</sub>
    </td>
    <td width="40%" rowspan="2" align="center">
      <img src="./docs/images/home-mobile.png" alt="Myon 主页竖屏" />
      <br />
      <sub>主页封面（竖屏）</sub>
    </td>
  </tr>
  <tr>
    <td align="center">
      <img src="./docs/images/admin.png" alt="Myon 后台控制台" />
      <br />
      <sub>后台（<code>/admin</code> 总览与流量统计）</sub>
    </td>
  </tr>
</table>

<div align="center">
  <img src="./docs/images/pagespeed.png" alt="PageSpeed Insight" />
  <br />
  <sub>PageSpeed 性能指标</sub>
  <br />

![Lighthouse Performance](https://img.shields.io/badge/Performance-98-0cce6b?logo=lighthouse&logoColor=white)
![Lighthouse Accessibility](https://img.shields.io/badge/Accessibility-100-0cce6b?logo=lighthouse&logoColor=white)
![Lighthouse SEO](https://img.shields.io/badge/SEO-100-0cce6b?logo=lighthouse&logoColor=white)
![Lighthouse Best Practices](https://img.shields.io/badge/Best%20Practices-81*-ffa400?logo=lighthouse&logoColor=white)

</div>

## ✨ 功能特性

### 📖 前台阅读与工具

- **七页翻页首页 (`/`)**：桌面横屏纵向滚轮淡入切页，窄屏与竖屏自动切换为横向滑页与触摸滑动。
- **文章 (`/articles`)**：服务端分页、分类筛选与全文搜索；支持 KaTeX 公式、GitHub 提醒框、剧透、图片网格、仓库与外链卡片。
- **动态 (`/moments`)**：支持多图配图、置顶与分类筛选。
- **展柜 (`/gallery`)**：原色图框陈列藏品，点击进入灯箱查看详情。
- **追番 (`/bangumi`)**：展示 Bangumi 收藏（书籍 / 动画 / 音乐 / 游戏 / 三次元）与本周放送表，每 6 小时 Cron 自动同步。
- **工具台 (`/tools`)**：内置 LC 计算器、X 媒体下载与漫画下载三款工具，可在后台新增自定义外链工具。
- **订阅 (`/rss.xml`)**：自动输出公开文章 RSS 2.0 订阅源。

### 🎛️ 制作台后台 (`/admin`)

- **总览与维护**：30 天 PV / UV 访问曲线、全站汇总指标与一键维护模式开关。
- **内容与关于页**：文章 / 动态 / 展柜 / 工具管理，以及首页 README 关于卡片的实时 Markdown 编辑与预览。
- **媒体库 (`/admin/media`)**：前端转 WebP 压缩、Worker 代理 GIF 转动态 WebP、分类与别名管理；图片存 R2、元数据存 D1，通过 `/media/<key>` 按需降采样。
- **站点设置 (`/admin/settings`)**：主题色、站名、页脚与首页配置全部存于 Workers KV (`site-settings:v1`)。
- **双模式鉴权**：支持 **Cloudflare Access JWT**（生产推荐）或 **`ADMIN_TOKEN`** 临时令牌。

## 🚀 快速开始

### 环境要求

- Node.js **≥ 22.22**
- pnpm **11**（仓库 `packageManager` 已锁定版本，可执行 `corepack enable`）

### 本地四步启动

```bash
# 1. 安装依赖并生成本地 wrangler 配置（apps/web/wrangler.jsonc 不入库）
pnpm install
pnpm wrangler:config

# 2. 复制本地环境变量（默认 ADMIN_TOKEN=dev-admin-token）
cp apps/web/.dev.vars.example apps/web/.dev.vars

# 3. 初始化本地模拟 D1 数据库（可选写入演示数据）
pnpm db:migrate:local
pnpm db:seed:local

# 4. 启动本地开发服务器（http://localhost:4321，后台 /admin）
pnpm dev
```

> [!TIP]
> Windows 下若启动 `pnpm dev` 遇到 `CreateDirectory: #5 拒绝访问`（`miniflare-email-store`），请参见 [部署指南 · 常见问题](docs/DEPLOY.md#常见问题)。

## 🗂️ 仓库结构

```text
.
├── apps/web/               # Astro SSR 页面、样式脚本、自定义 Worker 入口、Wrangler 模板与 Playwright E2E
├── packages/back/          # Hono /api/v1 接口、D1 Drizzle schema 与迁移、Markdown/媒体/Bangumi 逻辑与单测
├── packages/shared/        # 共享类型、Zod 契约、站点设置默认值、工具定义与全站中文 i18n
├── docs/                   # 架构、部署与前端平台约定文档及界面预览图
├── design-spec.md          # 视觉令牌、组件归属规则、响应式断点与检查清单
└── AGENTS.md               # 面向自动化代理的开发边界与提交前验收清单
```

## 🛠️ 常用命令

| 分类 | 命令 | 用途 |
| --- | --- | --- |
| 🔧 开发 | `pnpm dev` | 启动本地开发服务（`http://localhost:4321`） |
| ⚙️ 配置 | `pnpm wrangler:config` | 由 `wrangler.template.jsonc` 生成 `apps/web/wrangler.jsonc` |
| ⚙️ 配置 | `pnpm types` | 按当前配置重新生成 `apps/web/worker-configuration.d.ts` |
| 🗄️ 数据 | `pnpm db:migrate:local` | 对本地 D1 应用 `packages/back/migrations/` |
| 🗄️ 数据 | `pnpm db:seed:local` | 向本地 D1 写入演示数据与示例图片 |
| 📺 同步 | `pnpm bangumi:sync:local` | 本地拉取 Bangumi 收藏写入本地 D1（支持 `--dry-run`） |
| 🧹 质检 | `pnpm lint` / `pnpm lint:fix` | Biome 检查 / 自动修复 |
| 🔎 类型 | `pnpm check` | 运行 `tsc --noEmit` 与 `astro check` |
| 🧪 单测 | `pnpm test` | 运行 `@myon/shared` 与 `@myon/back` 的 Vitest 单元测试 |
| 🎭 E2E | `pnpm test:e2e` | 运行 Playwright 测试（首次先跑 `pnpm exec playwright install chromium`） |
| 📦 构建 | `pnpm build` / `pnpm deploy:dry` | 构建产物 / 打包与绑定预检（不上线） |

## 📚 文档导航

| 文档 | 面向读者 | 内容 |
| --- | --- | --- |
| 🚀 [部署指南](docs/DEPLOY.md) | 运维 / 自托管用户 | 创建 D1/R2/KV、GitHub Secrets、自动发布、Access 接入与排错 |
| 🧱 [架构与运行时](docs/ARCHITECTURE.md) | 开发者 | 单 Worker 分层、绑定清单、D1/KV/R2 数据归属、API 与缓存策略 |
| 🎨 [前端平台约定](docs/FRONTEND-AUDIT.md) | 前端开发者 | IME 守卫、三态主题、`<dialog>` / Popover 导航、DOM API 与 i18n 规范 |
| 📐 [设计规范](design-spec.md) | 设计 / 前端开发者 | 配色令牌、字号档位、组件归属规则、响应式断点与检查清单 |
| 🤖 [代理协作规则](AGENTS.md) | 自动化代理 / 贡献者 | 项目边界、提交规范与提交前 6 项验证清单 |

## 📄 License

基于 [MIT + NO CLAUDE License (MITNC-1.0)](LICENSE) 开源。
