# 前端平台约定与审计记录

> 面向前端开发者的平台基线约定，源于 `modern-web-guidance` 平台审计与后续移动端/竖屏改造沉淀。
> 相关文档：[README](../README.md) · [设计规范](../design-spec.md) · [架构与运行时](./ARCHITECTURE.md)

## 1. 已固化的前端约定

### 1.1 Enter 提交必须兼容中文输入法（IME）

中文输入法在候选词确认阶段按下 `Enter` 不应触发提交。全仓监听 `keydown` 的单行输入（`admin-media.js`、`tool-x.js`、`tool-comic.js`、`combo.js`）均按以下模式编写：

```js
if (event.key !== 'Enter') return;
event.preventDefault();
if (event.isComposing || event.keyCode === 229) return; // IME 正在组词
submit();
```

- 使用 `event.key === 'Enter'` 时必须补齐 `event.isComposing || event.keyCode === 229` 守卫。
- 单行 `<input>` 无需判断 `shiftKey`（仅多行 `<textarea>` 换行时需要）。

### 1.2 主题三态与 `color-scheme`

- 未设置 `localStorage['myon-theme']` 时代表「跟随系统」，并监听 `prefers-color-scheme` 实时同步。
- 仅在用户主动点击主题按钮切换时写入或清除 `localStorage`，首屏初始化不主动落盘。
- 前台两套页面壳（`SiteLayout.astro`、`index.astro`）均声明 `<meta name="color-scheme" content="light dark">`，并在首屏内联脚本同步实际主题；CSS 中 `[data-theme="dark"]` 与 `[data-theme="light"]` 各自声明 `color-scheme`，避免原生控件与滚动条闪烁。

### 1.3 `<dialog>` 关闭与滚动隔离

- 优先使用原生 `closedby="any"`；不支持的浏览器通过点击坐标与对话框矩形边界比对兜底，不使用 `e.target === dlg`（点击留白或子元素间隙易误判）。
- 不使用 `html { overflow: hidden }` 粗暴锁滚动，改用 `dialog:modal { overscroll-behavior: contain }` 搭配 `::backdrop` 隔离滚动穿透。

### 1.4 现代 DOM 清理与不可变排序

- 清空容器子节点统一使用 `el.replaceChildren()`，避免 `innerHTML = ''` 或 `while (firstChild) removeChild(firstChild)`。
- 不可变排序统一使用 `arr.toSorted(...)`，避免先 `slice()` 再 `sort()`。

### 1.5 窄屏导航、响应式壳体与 i18n

- **单 `<nav>` 语义树**：前台窄屏与竖屏（`(max-width: 1100px), (orientation: portrait)`）将主导航与后台入口收敛为靠右三横线按钮展开的二级菜单；站点导航保留普通链接 `Tab` 顺序，**不使用** `role="menu"` / `role="menuitem"` / `aria-haspopup="menu"`。
- **渐进增强 Popover**：折叠态通过 `setAttribute('popover', 'auto')` / `removeAttribute('popover')` 动态启用原生 Popover（不使用 `.popover` IDL 属性），弹出定位使用固定定位回退在前的 `anchor()` 写法，并为无 Popover 支持的浏览器保留点击外部与 `Esc` 降级关闭；`:popover-open` 与 `.is-open` 规则分开声明，避免旧浏览器丢弃整条选择器列表。
- **动态视口与安全区**：满屏与弹层高度优先使用 `dvh` / `dvw`，全站边距适配 `viewport-fit=cover` 与 `--safe-*`（`env(safe-area-inset-*)`）。
- **静态文案收口 i18n**：前后台用户可见文案统一维护在 `packages/shared/src/i18n/zh-CN/`，前端脚本通过 `window.MyonI18n.t()` 读取，不散落硬编码字符串。

## 2. 明确不采用的提案

- **原生 Invoker Commands 关闭按钮**（`<button command="close" commandfor="...">`）：浏览器覆盖率尚未满足全端要求，暂保留现有事件处理。

## 3. 复跑平台扫描

```bash
# 如处于受限环境，禁用遥测并将 npm 缓存指向工作区内临时目录
DISABLE_TELEMETRY=1 NPM_CONFIG_CACHE="$PWD/.tmp-npm-cache" \
  npx -y modern-web-guidance@latest legacy-scan apps/web --json
```

> `legacy-scan` 仅覆盖具备确定性静态规则的部分指南，不能替代完整的可访问性与真机交互验证。

## 4. 审计与演进记录

- **2026-11-22 首次审计**：对 `apps/web`（`src/**/*.astro`、`public/css`、`public/js`）运行 `legacy-scan`，命中 5 类 50 处，逐条核对后落地 IME 守卫 5 处、主题三态与 `color-scheme`、灯箱 `closedby` + 坐标兜底与 `overscroll-behavior`、`replaceChildren()` 40 处、`toSorted()` 3 处（当时全套验证通过，E2E 117 passed）。
- **2026-12 响应式与文案收口**：完成全站静态文案迁移至 `@myon/shared` i18n、前后台移动端/竖屏/触控适配、窄屏单行顶底栏与原生 Popover 二级导航菜单、竖屏首页横向翻页及图文叠加一致化（验证基线：单元测试 238 passed、Playwright E2E 128 passed）。
