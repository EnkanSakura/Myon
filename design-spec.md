# Myon 设计规范（design-spec）

> 适用仓库：`main` 分支（`design` 分支的稿子不在本规范范围内）。
> 本规范由一次**真实页面审计**得出：本地起 dev server + 渲染每个路由 + Playwright 截图 + `design_audit` 度量，
> 不是照抄设计稿。结论先行：**视觉方向没问题，问题是同一套设计系统被逐页重复改写**。
> 所以这份文档的重点是「真源在哪 → 谁可以改什么 → 哪些值才是唯一口径」。

---

## 0. 真源与文件职责

| 层 | 文件 | 职责 | 允许写什么 |
| --- | --- | --- | --- |
| 设计系统 | `apps/web/public/css/v2.css` | 令牌、排版、共享组件（顶栏 / 底栏 / 页头 / 贴纸 / 按钮 / 图框 / 列表 / 表格 / 表单） | 只在这里定义共享组件与暗色规则 |
| 后台控制台 | `apps/web/public/css/admin.css` | 深色控制台的独立令牌与共享组件 | 后台专属，不反向影响前台 |
| 页面样式 | `apps/web/public/css/pages/<name>.css` | **本页专属**内容（筛选条、卡片、灯箱、抽屉…） | 本页组件；不得覆盖共享组件视觉属性 |
| 页面结构 | `apps/web/src/layouts/*.astro`、`src/pages/*.astro` | 壳体、取数、渲染 | 不写业务样式 |
| 主题注入 | `src/components/ThemeTokens.astro` | 把 D1 里的主题色写成 `--pink*` | 只注入变量 |

加载顺序固定为 **`v2.css` → `admin.css`（仅后台）→ `pages/<name>.css`**。
页面样式必须在 v2 之后加载，所以页面 CSS 在**同等特异性**下会赢过 v2 —— 这条正是历史漂移的根因（见 §5）。

---

## 1. 视觉方向（不可动摇）

一句话：**纸与墨的同人志 —— 无圆角、3px 硬边框、硬阴影、双色网点、粉红专色、中文界面。**

| 项 | 口径 |
| --- | --- |
| 主题色 | 默认 `#EC88C2`，可由后台改；页面只能通过 `--pink` / `--pink-soft` / `--pink-wash` / `--pink-deep` / `--on-pink` 使用 |
| 圆角 | 一律 `0`；只有设计稿里已有的圆形元素（光晕、头像、图标）可 `border-radius:50%` |
| 边框 | `--border` = 3px 实线墨色；组件内部细分隔用 2px |
| 阴影 | `--hard`（5px）/ `--hard-sm`（3px）硬阴影，不用模糊阴影（后台控制台除外，见 §9） |
| 字体 | `--sans`（正文）/ `--disp`（数字与英文标题）/ `--mono`（标签元信息）/ `--kai`（点缀） |
| 图片 | 照片按原色显示：不加 `grayscale` 等颜色滤镜，不在照片上叠粉色 multiply / 网点纹理；`.frame` 只保留边框、阴影与说明条 |
| 语言 | 界面中文；路由、类名、变量名英文 |

「英文大写小标签」（`CONTENTS` / `WATCHING` / `PAGE 0X / 07`）是这套设计语言的一部分，**保留**；
自动化审计工具会持续提示「中文界面里的英文大写标签」，那是风格判断，不是缺陷。

---

## 2. 颜色

### 2.1 令牌

| 令牌 | 用途 | 备注 |
| --- | --- | --- |
| `--paper` / `--paper-2` / `--paper-3` | 纸底 / 次级底 / 图框底 | 暗色下自动翻成深底 |
| `--ink` / `--ink-80` / `--ink-62` / `--ink-50` / `--ink-45` / `--ink-25` | 墨色梯度 | 见下方「文字下限」 |
| `--line` / `--line-2` | 细分隔线 | |
| `--pink` / `--pink-soft` / `--pink-wash` / `--pink-deep` / `--on-pink` | 强调专用色 | `--on-pink` 在两种主题下都是深墨 `#17131A` |
| `--plum` / `--tone` / `--shade` | 深紫 / 网点灰 / 硬阴影色 | |

### 2.2 三条硬规则

1. **文字最小对比度用 `--ink-62`**（纸底 ≈ 4.95:1，过 WCAG AA）。
   `--ink-45`（≈ 2.93:1）**只能用于装饰**：大号幽灵数字、分隔符、禁用态；
   `--ink-50`（≈ 3.39:1）用于 ≥24px 的装饰性大字。**不得**用它写正文/标签。
2. **粉底上的文字一律 `--on-pink`**。`--ink` 在暗色下会变浅，压在粉底上只剩 1.99:1；
   `--on-pink` 在浅色/暗色下都是深墨，所以浅色下等价、暗色下才不出错。
3. **半透明纸色 / 墨色一律用 `color-mix` 而不是 rgba 字面量**：

   ```css
   /* ✅ 跟随主题 */
   color: color-mix(in srgb, var(--paper) 62%, transparent);
   /* ❌ 写死浅色纸，暗色模式下失效 */
   color: rgba(247, 243, 239, .62);
   ```

   后台写字面量时用 `var(--pp)`（= 纸色），不是 `#F7F3EF`。

---

## 3. 字号

### 3.1 档位（共享组件只用这 6 档）

| 令牌 | 值 | 用途 |
| --- | --- | --- |
| `--fs-1` | 10px | 小标签、表头、贴纸、底栏、面板签、旁白签 —— **全站下限** |
| `--fs-2` | 11px | `--mono` 辅助信息、`.tag`、`.sticker` |
| `--fs-3` | 12px | 次级说明 |
| `--fs-4` | 13px | 紧凑正文（列表摘要、README 正文） |
| `--fs-5` | 14px | 正文（页头导语、旁白、按钮） |
| `--fs-6` | 16px | 页面 `body` |

标题档：`20 / 22 / 24 / 26 / 28 / 36`，再往上用 `clamp()`。

**只允许整数档**：全站不再出现 `10.5 / 11.5 / 12.5 / 13.5 / 14.5` 这类半档值（本轮已把前台 37 处收敛成整数）。
共享组件用 `--fs-*` 令牌；页面内容的显示层可以用整数档（15 / 17 / 18 / 19 / 21 / 23…），
但**不要新造 .5 值**，也不要为了「某一页更合适」去改共享组件的字号。

### 3.2 页面标题只有一个口径

- **内页（文章目次 / 动态 / 展柜 / 追番 / 工具）**：标题字号与页头留白全部由 `.room-head` 提供，
  即 `h1 { font-size: clamp(44px, 4.8vw, 68px) }`、`padding-top: calc(var(--topbar-h) + 32px)`。
  页面 CSS **不得**再写 `.room-head` / `.room-head h1`。
- **文章详情页**：长标题需要更小的阅读档，使用独立的 `.art-head h1 { clamp(32px, 3.4vw, 46px) }`，
  这是唯一允许的标题例外。
- **首页**：七页翻页结构，`.p1`–`.p7` 各自排版，不套 `.room-head`。

### 3.3 下限

任何新加的小字**不得低于 10px**；新增前先看 `--fs-1` / `--fs-2` 够不够。
（本轮把历史遗留的 101 处 7.5–9.5px 全部抬到 10px，见 §12。）

---

## 4. 间距

- 新增间距以 **4px 为网格**：`4 / 8 / 12 / 16 / 24 / 32 / 48 / 64`。
- 历史样式里仍有 `5 / 6 / 7 / 9 / 10 / 11 / 22` 等值（`design_audit` 会报 `spacing-grid`），
  属于 P2 技术债：**改到哪个文件就顺手收敛该文件**，不做全局一次性替换（会改变版式节奏）。
- 壳层留白只用 `--pad`、`--topbar-h`、`--bottombar-h` 与安全区变量 `--safe-top` / `--safe-right` / `--safe-bottom` / `--safe-left`；前后台页面统一声明 `viewport-fit=cover`，固定顶/底栏、`html` `scroll-padding-*`、整页 `.home` 视口高度与弹窗上限均使用动态视口单位 `dvh`（保留 `vh` 回退），避开刘海、手势条与移动端地址栏伸缩遮挡。
- 前台内页顶部留白由 `.room` 统一承担 `calc(var(--topbar-h) + var(--safe-top))`，移动端（`≤760px`）`.room-head` 与 `.art-head` 只加局部上距 `20px`，避免双重 `--topbar-h` 空隙。

---

## 5. 组件归属规则（最重要的一条）

> **共享组件由 `v2.css` 定义；页面只允许覆盖「布局」，不允许覆盖「长相」。**

| 属性类别 | 允许页面覆盖？ | 例子 |
| --- | --- | --- |
| 字体族、字号、字重、字距、行高 | ❌ | 不要写 `.stat-box .k{font-size:8px}` |
| 颜色、背景、背景图、网点 | ❌ | 不要写 `.room-head h1{color:...}` |
| 边框、阴影、圆角、内边距 | ❌ | 不要写 `.stat-box{padding:9px 12px}` |
| 高度、宽度、最大宽度、网格、gap、定位、transform、动画 | ✅ | `.room-head .sub{max-width:44ch}` 可以 |
| 新增变体 | ✅ 用修饰类 | `.stat-box .v--word`、`.moment--ink` |
| 新增本页组件 | ✅ 全新类名 | `.schedule`、`.drawer`、`.lb` |
| 筛选栏 | ❌ 共享 `.filterbar`（前台 `v2.css` / 后台 `admin.css`） | 不要另造 `.toolbar` / `.tabs2` / `.ftabs` / `.cats`；顺序为 chips → 搜索 → 排序 → 计数 → 清除 |

**判断方法**：如果你为了让某一页「看着更合适」而改共享组件的字号/颜色/内边距，那就是在制造下一轮漂移。
要么回 `v2.css` 改唯一口径（并接受所有页面一起变），要么给这一页做一个新变体类。

本轮据此删掉了 5 个页面共 **38 行**对 `.room-head` / `.stat-box` / `.room-stats` 的覆盖，
它们此前产生了 4 种页头留白、2 种 h1 字号、5 种统计条写法（见 §12）。

---

## 6. 页面骨架

```
内页（SiteLayout）
├─ .topbar（fixed，高 --topbar-h）
│  ├─ 桌面横屏：.brand / .nav(.nav-menu) / .page-sticker / .theme-btn / .topmeta
│  └─ 窄屏/竖屏：单行 .brand / .page-sticker / .theme-btn / .nav(.nav-toggle 靠右三横线按钮 → popover 二级菜单含主导航与 /admin)
├─ .room-head（页头：kicker + h1 + 右侧 .room-stats + 水印 .chapter；不再有 .sub）
├─ 页面内容（.wrap）
└─ .sitebar（fixed，高 --bottombar-h：单行三格 左格 / 中格备案号 / 右格 RSS + 邮箱；窄屏隐藏 .sb-tech/.sb-mail 保持单行）

首页（index.astro）
├─ .topbar（同上）
├─ .p1 … .p7 七个翻页面板
└─ .sitebar（左格换成七页翻页器）
```

- 页头几何（唯一口径）：`padding-top: calc(var(--topbar-h) + 32px)`、`padding-bottom: 32px`、
  水印 `.chapter` 150px、导语 `.sub` 14px。
- 首页第 2–6 页的 `.head.reveal` 可带一段说明（文案在 `packages/shared/src/i18n/zh-CN/home.json` / `site.json`，第 2/3/4/5/6 页各一项，空串不渲染）；
  第 3 页默认有文案，第 6 页留空时按工具数量生成默认文案；样式与 `.p3/.p6 .head p` 一致（14px、`var(--ink-62)`、窄栏宽）。
- **首页七页交互口径**：桌面横屏（`>1100px` 且 `orientation: landscape`）保留透明度淡入淡出与纵向滚轮翻页；窄屏（`≤1100px`）或竖屏（`orientation: portrait`）统一切换为**横向翻页**（水平位移过渡 + 左右滑动 / 横向滚轮 / `←` `→` / 底栏 7 格页码器），纵向滚轮与上下滑动只负责面板自身阅读，不误触翻页；面板使用 `justify-content: flex-start` + `.inner { margin-block: auto }`，保证超高屏也能从顶部完整滚到结尾。
- 统计条：`.room-stats` + `.stat-box`（`.is-pink` / `.is-ink` 两个变体）。
  **每页只突出一个指标**（`.is-pink`），其余保持纸色；`.is-ink` 用于需要反白的次要指标。
- 底栏三段结构由 `SiteBar.astro` 渲染，页面只负责左格内容，中格/右格不要绕开组件自己拼。

---

## 7. 响应式

| 端 | 断点 / 媒体条件 | 说明 |
| --- | --- | --- |
| 前台 | **1100px / 760px** + **`orientation: portrait`** | 宽屏窄窗（`≤1100px`）与平板/桌面竖屏（`orientation: portrait`）下，顶栏保持单行并将主导航与后台入口收敛为靠右三横线按钮展开的二级菜单（`popover="auto"`），页脚隐藏次要项并保持单行排布，同时收敛多栏构图并把首页与展柜灯箱切为竖屏/横向翻页友好布局；`760px` 收紧单行顶底栏高度（`58px` / `48px`）与单列卡片；`moments.css` 的 `min-width:761px` 为 760 等价写法；公共组件与工具台对 `pointer: coarse` 补充触控热区 |
| 后台 | **1240px / 1100px / 900px / 600px** + **`hover: none / pointer: coarse`** | 后台为独立控制台：1240 收窄右侧栏、1100 缩窄侧栏与栅格、900 侧栏折叠为顶部流式行、600 侧栏改单行横向可滚并把文章/工具宽表转为零横滚堆叠卡片；无悬停/粗指针设备下常驻媒体卡操作条与放大复选框 |

- 断点必须写在各自文件末尾的「响应式」段，保持从宽到窄的顺序；面向竖屏或触控的能力查询放在末尾，不得被宽屏基础规则覆盖。
- 同一文件里不要出现「600 在 760 之前」这种顺序颠倒，否则窄屏会反向覆盖。
- 页面 CSS 不再重复覆写 `.room-head` / `.stat-box` / `.topmeta` / `.page-sticker` 等共享组件外观（全部收口至 `v2.css`）。

---

## 8. 暗色模式

- 结构色（纸/墨）由令牌自动翻转，**页面不要写死颜色**；本轮把全站约 140 处 rgba 字面量换成了
  `color-mix(... var(--paper|--ink|--pink) ...)`。
- 「反白组件」单独处理：`.brand`、`.btn--ink`、`.sticker--ink`、`.stat-box.is-ink`、`.moment--ink`
  在暗色下会变成浅底，**这些组件里的文字要用 `--on-pink` 或 `var(--paper)`，不能沿用 `--ink-62`**。
- **页面自己的组件，暗色规则写在页面 CSS**；共享组件的暗色规则写在 `v2.css`。
  原因：`v2.css` 先加载，遇到同等特异性时会被页面 CSS 覆盖 —— v2 里现存 74 条暗色规则和 7 处 `!important`
  就是「暗色规则全塞共享层」的代价。新增页面组件时不要往 v2 里加。
- **全站模态 `<dialog>` 遮罩与滚动隔离只在 `v2.css` 维护一处**：`dialog:modal` 与 `dialog::backdrop` 固定为黑色半透明 `rgba(0,0,0,.72)` + `overflow:hidden; overscroll-behavior:contain`，不跟随 `--ink`（避免暗色模式下遮罩发白），前后台与各页面 CSS 不得再各自覆写 `::backdrop`。

---

## 9. 后台控制台（独立的视觉语言）

后台是「暗色制作台」：深墨底 + 纸色字 + 柔性阴影 + 2px 细线，**故意不与前台同款**，这是设计决定，不要合并。

- 展柜：展品上不固定放 sticker / NEW / 展签；hover 或键盘 focus 时浮出编号、分类、名称与 `note`（空 note 只显示前三项）。
- 页面副标题 `.sub`、叙事便签 `.narration` 与引文 `.kai-note` 已从全站删除，不要再新增。

| 前台 | 后台等价 | 说明 |
| --- | --- | --- |
| `--paper` | `--pp`（`#F7F3EF`） | 后台的前景色 |
| `--ink-62` | `--pp-62` | 依次有 88/80/70/62/55 |
| `--line` / `--line-2` | `--pline` / `--pline-2` | |
| `--tone` | `--tone`（后台覆盖） | |
| （新增） | `--pp-off`（`#6B6577`） | 关闭/停用态灰色，原先 9 处写死 |
| （新增） | `--pp-track`（`#3A3240`） | 滚动条轨道 |

- 后台里**不允许**再出现粉色字面量（`rgba(236,136,194,...)` / `#F09FD0` / `#EC88C2`）；
  要浅粉用 `var(--pink-soft)`，要透明粉用 `color-mix(in srgb, var(--pink) N%, transparent)`。
- 后台字号偏小是**有意的密度**（整数档 11–15px），不套前台的 10/11/12/13/14/16 档；
  但同样**只允许整数档**，`<10px` 依然禁止。

### 9.1 后台共享组件（唯一实现，在 `admin.css` 的共享组件段）

| 组件 | 结构 | 状态 |
| --- | --- | --- |
| 开关 | `.switch` + `.track` + `.knob`（44×24，knob 16px，位移 20px） | 根节点 `[data-on="true"]`；保留 `role="switch"` / `aria-checked` 给读屏，且 `aria-label` 语义与 `aria-checked="true"` 一致（如总览 `#maintSwitch` 使用 `aria-label="站点营业"`） |
| 空状态 | `.empty` + `.empty-k`（标签）/ `.empty-no`（幽灵编号，可选）/ `.empty-c`（`.empty-t` 标题 + `.empty-d` 说明）/ `.empty-actions`；`.empty--inline` 用于表单、侧栏内 | `hidden` 属性显隐 |
| 分页 | `.pager` + `.pager-info` + `.pager-btns` + `.pager-nums` / `.pager-gap` + `.pager-btn` | `.is-on` 当前页、`disabled` 禁用 |
| 提示条 | `.notice` + `.notice-k` + `.notice-c` + `.notice-issues` + `.notice-a` / `.notice-btn`；变体 `.notice--info / --warn / --ok / --error`；纸色弹层内直接复用 `.dlg .notice` | 语气用修饰类切换；浮层 `.toast` 不是提示条，别混用 |
| 筛选栏 | 后台 `admin.css`：`.filterbar` + `.fb-chips` / `.chip` / `.fb-toggle` + `.fb-search` + `.fb-sort` / `.fb-select` + `.fb-count` + `.fb-clear`（前台 `v2.css` 为 `.filterbar-tabs` / `.filterbar-tab` / `.filterbar-count` / `.filterbar-clear`） | chips 用 `is-on` / `aria-pressed`；清除仅激活时出现 |
| Markdown 编辑器 | `.md-split` 两栏 + `.md-panel`（`.md-panel-head` / `.md-panel-body--editor` + `.md-input` / `.md-panel-body--preview` + 预览承载 / `.md-panel-foot`）；快捷工具栏 `.md-toolbar` + `.md-tool`（`data-md-act`）由 `public/js/markdown-editor.js` 插入；面板头 `.md-fs-btn` 把整组双栏放大到视口 | 页面只写布局（`.md-split` 高度、断点、弹窗宽度）；文章预览给 `.md-panel-body--preview` 加 `.is-page` 变体，再用页面自己的 `.art-preview` 画「一页纸」+ `article.css` 的 `.body`（无纸卡边框/阴影）；关于页预览沿用 `.about-card` 纸卡；工具栏动作含 GFM 与扩展语法（`math` / `mathblock` / `alert`（下拉选 5 类）/ `spoiler` / `grid` / `github`）；全屏态 `.md-split.is-fullscreen` 让编辑区 + 预览区左右并排铺满视口，`body.md-fs-open` 锁滚动，Esc 退出 |
| Markdown 扩展语法 | 服务端 `packages/back/src/markdown.ts` 输出、后台预览 `public/js/markdown.js` 同步：`.alert` + `.alert--note/tip/important/warning/caution` + `.alert-head` / `.alert-body`；`.spoiler`；`.image-grid` + `.image-grid--2/3/4` + `.image-grid-item`（`figcaption` 取图片 alt）；`.repo-card`（静态 owner/repo，`site.js` 再补 star / fork）；`.math-inline` / `.math-block`（KaTeX） | 语法：`> [!NOTE]`、`:spoiler[…]`、`[grid]…[/grid]`、`::github{repo="owner/repo"}`、`$…$` / `$$…$$`；样式统一在 `public/css/markdown-extras.css`，公式样式与字体由 npm `katex` 提供；扩展组件在 sanitize 之后注入，不要为放行它们扩大 HTML 白名单 |
| 图片选择器 | `#mediaPickerDlg`（`public/js/media-picker.js` 生成）：`.mp-tabs` + `.mp-grid`/`.mp-item` + `.mp-up-*` 上传进度 + `.mp-notice` 令牌提示 | `MyonMediaPicker.open({mode:'insert'|'pick', api, gifApi, base, selectedKey, onPick})`；图片处理复用 `image-upload.js`，令牌仍走顶栏 |
| 管理令牌 | `AdminLayout` 顶栏按钮 + 弹窗（`public/js/admin-token.js`）；`<body class="admin" data-auth-mode="access|token">` 区分鉴权模式 | 全后台唯一入口；`access` 模式下凭同源 Cookie 自动鉴权，`token` 模式走 `x-admin-token`；页面只放 `[data-token-open]` 引导，不重复输入框 |

页面 CSS 里**不得**再为这些共享组件写样式，也不要另造同义类名（如 `.tsw` / `.pager2` / `.list-banner` / `.tool-banner` / `.tabs2`）；
新增后台页面直接套上面的结构，JS 只操作 `data-on`、`hidden`、`.is-on`、`disabled` 和 `notice--*` 修饰类。

---

## 10. 交互状态覆盖（规范要求 + 现状缺口）

每个可交互页面必须定义五态：**loading / empty / error / success / 权限受限**。
审计结果（只看 CSS/DOM 是否有对应状态类与结构）：

| 页面 | loading | empty | error | success |
| --- | --- | --- | --- | --- |
| 后台总览 | ✅ `.chart-panel.is-loading` | ✅ `#trafficEmpty.empty` | ✅ `.chart-panel.is-error` + `.notice` | ✅ `.chart-panel.is-ok` + `.toast` |
| 后台文章 | ✅ | ✅ | ✅ | ❌ |
| 后台动态 | ❌ | ✅ | ✅ | ✅ |
| 后台展柜 | ✅ | ✅ | ✅ | ⚠️ 仅动画 |
| 后台追番 | ✅ | ✅ | ✅ | ❌ |
| 后台媒体库 | ✅ | ✅ | ✅ | ✅ |
| 后台设置 | ❌ | ✅ | ✅ | ⚠️ 仅 is-dirty |
| 后台工具 | ✅ `.page.is-loading` + `#listState` | ✅ `#empty.empty` | ✅ `.page.is-error` + `.notice` | ✅ `.page.is-ok` + `.toast` |

**要求**：新增异步区域必须同时给出这四类类名（约定 `.is-loading` / `.empty` / `.is-error` / `.is-ok`），
并写进页面的「状态」段；空状态统一用「虚线框 + 一句话 + 一个次要动作」的现有语法。

后台的空状态与错误提示已统一为 `.empty` / `.notice`（含纸色弹层 `.dlg .notice`，见 §9.1）；**后台总览与后台工具**已补齐 loading / empty / error / success 四态。

---

## 11. 文件与渲染约定

- 页面专属样式 → `public/css/pages/<name>.css`；页面专属脚本 → `public/js/pages/<name>.js`；
  通过 `is:inline` 的 `<link>` / `<script src>` 引入（`public/` 不参与打包）。
- 页面样式**必须**在 `v2.css` 之后加载；**不要**写进 `v2.css`。
- 禁止 `<style>` 内联块（首页样式已抽到 `pages/home.css`）；禁止行内 `style=""` 做视觉样式
  （数据驱动的变量如 `--i`、`--rot` 除外）。
- 链接用路由（`/articles`），不出现 `.html`。
- 图片用 `mediaUrl()`，不要手拼 `/assets/`。
- 后台表单的下拉框（原生 `select` 与分类 combobox）共用同一套箭头与字段外观；分类候选列表用自绘 `.combo-list`（`role="listbox"`），不再使用浏览器 datalist，支持输入过滤、键盘选择与直接新建分类。组合框统一由 `public/js/combo.js`（`MyonCombo.attach`）实现，文章 / 展柜 / 动态三处复用；文章分类候选合并当前页分类与 `/api/v1/stats.categories.posts` 的全站分类。
- 页面里的原生 `select` 由 `public/js/combo.js` 自动替换成 MyonCombo 外观（原生 select 保留为数据模型，页面 JS 继续读写 `value`、监听 `change`；动态插入的 select 也会自动接管）。样式在 `public/css/combo.css`，前后台布局统一引入，不要逐页另写下拉样式或 `selectOption` 交互。

---

## 12. 本轮审计与处置

### 12.1 度量（改前 → 改后）

| 指标 | 改前 | 改后 |
| --- | --- | --- |
| 低于 10px 的字号声明 | **101 处**（7.5 / 8 / 8.5 / 9 / 9.5px） | **0** |
| 硬编码纸色/墨色/粉色（页面 + 后台） | 前台 33 处、后台 109 处 | **0**（全部 `color-mix` + 令牌） |
| 逐页覆盖共享组件的规则 | 5 个页面、38 行 | **0** |
| 内页页头留白 | 26 / 30 / 40 / 56px 四种 | **32px 一种** |
| 内页 h1 字号 | 66px / 76px 两种 | **`clamp(44px,4.8vw,68px)` 一种** |
| 统计条小字 | 7.5 / 8 / 10px + 5 种颜色 | **10px + `--ink-62` 一种** |
| WCAG AA 文字对比度失败（浅色主题） | 首页 8、文章详情 4、文章 1、动态 1、工具 1 | **0** |
| WCAG AA 文字对比度失败（暗色主题） | 首页 10、动态 12、工具 7、追番 5、文章详情 3、文章 4、展柜 1 | **0** |
| 未定义的令牌引用（幽灵 token） | 2 处（`--pp-40`） | **0** |
| 前台半档字号（.5 档） | 37 处（10.5 / 11.5 / 12.5 / 13.5 / 14.5 / 16.5 / 17.5 / 18.5） | **0**（全部整数化） |
| 后台半档字号（.5 档） | 130 处（11.5 / 12.5 / 13.5 / 14.5） | **0**（全部整数化） |
| 首页 `<style is:global>` 内联样式块 | 1 处 / 256 行 | **0**（抽成 `pages/home.css`） |
| 后台重复组件 | 开关 3 套、空状态 6 套、分页 4 套、提示条 6 套 | **4 套共享组件**（`.switch` / `.empty` / `.pager` / `.notice`） |

### 12.2 P0 —— 真 bug（已修）

| # | 问题 | 位置 | 处置 |
| --- | --- | --- | --- |
| 1 | `.stat-box .k` 用 `--ink-45`，纸底仅 2.92:1，全站最小标签不可读 | `v2.css:111` | 提到 `--ink-62` |
| 2 | 暗色下粉底上的墨字翻成浅字，1.99:1（`.panel-tab`、选中态、今日格、年份书脊、封面徽标） | `v2.css`、`article.css`、`bangumi.css`、`articles.css`、`tools.css`、`index.astro` | 统一改 `--on-pink` |
| 3 | 暗色下 `.stat-box.is-ink` 反白成浅底，小字仍是浅粉 | `v2.css` | 加暗色覆盖 |
| 4 | `var(--pp-40)` 后台幽灵令牌（永远走 fallback） | `admin-tools.css:40,42` | 改为 `var(--pp-55)` |
| 5 | 页面把纸色写成 `rgba(247,243,239,…)`，暗色下失效 | 前台 6 个页面 CSS | 改 `color-mix(var(--paper))` |
| 6 | 装饰性粉色写死，后台改主题色后图框/灯箱仍是粉 | `v2.css`、`gallery.css` | 改 `color-mix(var(--pink))` |
| 7 | 封面徽标用行内样式 `background:var(--ink);color:var(--pink)`，暗色下 1.99:1 | `index.astro` | 抽成 `.cover-badge` + 暗色规则 |
| 8 | 首页第 3 屏 `.mini-panel.is-pink` 的角标沿用 `--ink-62` 压粉底，3.61:1 | `pages/home.css` | 粉底角标改 `--on-pink` |

### 12.3 P1 —— 一致性收敛（已修）

| # | 问题 | 处置 |
| --- | --- | --- |
| 8 | 5 个页面各自覆盖 `.room-head` / `.room-head h1` / `.room-head .chapter` / `.stat-box` | 全部删除，回归 v2 唯一口径 |
| 9 | `.stat-box` 的 `.k` 每页一个字号一个色（7.5/8/10px，ink-45/ink-80/ink-62） | v2 定死 10px + `--ink-62`，补 `is-pink` / `is-ink` 小字色 |
| 10 | 全站 101 处 <10px 小字（含 v2 自身 8.5/9/9.5px） | 统一抬到 10px（`--fs-1`） |
| 11 | 贴纸/标签/面板签/mono 用 10.5 / 11 / 11.5 三种写法 | 收敛到 `--fs-2`（11px） |
| 12 | 后台 109 处纸色/墨色/粉色字面量 | 全部换令牌或 `color-mix` |
| 13 | 后台滚动条、选区、停用态颜色写死 | 新增 `--pp-off` / `--pp-track`，选区用 `--on-pink` |
| 14 | 后台 3 套开关（42×22 / 44×24 / 38×20，三种状态属性） | 合并为 `.switch`（44×24，只认 `data-on`） |
| 15 | 后台 6 套空状态（实底/虚线/居中/贴纸四种写法） | 合并为 `.empty`（`.empty--inline` 用于表单内） |
| 16 | 后台 4 套分页（`.pager2`、`.pg-*`、两套按钮） | 合并为 `.pager` + `.pager-btn` |
| 17 | 后台 6 套提示条（左粉条 / 描边 / 整圈粉框等） | 合并为 `.notice` + `--info/--warn/--ok/--error` 四个语气 |
| 18 | 后台 130 处半档字号（11.5 / 12.5 / 13.5 / 14.5） | 整数化（11.5→12 / 12.5→13 / 13.5→14 / 14.5→15） |
| 19 | 复审漂移清理：`admin-articles.css` 残留 `11.5px`、`article.css` 代码块硬编码色、`articles/[slug].astro` 404 块行内样式、`home.css` 重复/死规则、后台工具弹层自定义 `.tool-banner`、总览 `#maintSwitch` `aria-label` 与 `aria-checked` 语义相反、总览与工具两页异步四态缺失 | 全部收敛：`11.5px` → `12px`；代码块高亮抽至 `v2.css` 令牌（`--code-*` + `--pink-soft`）；文章 404 样式抽至 `article.css`（`.art-missing`）；清理 `home.css` 冗余声明；`.tool-banner` 合并到 `.dlg .notice`；`#maintSwitch` 改为 `aria-label="站点营业"`；补齐总览与工具四态 |

### 12.4 P2 —— 待办（未做，附证据）

| # | 事项 | 证据 / 量级 | 为什么没做 |
| --- | --- | --- | --- |
| 20 | v2 里的暗色规则仍包含页面级选择器（`.moment--pink` / `.schedule` / `.drawer` 等） | `v2.css` 暗色段约 60 行 | 机械搬迁但跨 5 个页面文件，建议单独提交便于回滚 |
| 21 | 底栏链接点击高度 < 24px | `a.sb-icp` 14px 高 | 固定底栏高度受限，需先定是否加内边距 |
| 22 | 非 4px 网格间距 | 14–16 个值/页 | 全局替换会破坏版式节奏，按 §4 渐进处理 |

---

## 13. 提交前检查

```bash
pnpm lint && pnpm check && pnpm test && pnpm build && pnpm deploy:dry && pnpm test:e2e
```

视觉检查（改样式时必做，两主题 × 两宽度）：

| 主题 | 入口 | 看什么 |
| --- | --- | --- |
| 浅色 | `?theme=light` | 纸底、墨字、粉底墨字、统计条、页头留白 |
| 暗色 | `?theme=dark` | 反白组件（`.is-ink`、`.brand`、`.btn--ink`、`.moment--ink`）的字色 |
| 宽度 1440×900 | — | 桌面横屏：页头与水印、统计条一行、首页纵向滚轮 + 透明度切页 |
| 宽度 1080×1920 / 820×1180 | — | 桌面/平板竖屏：顶栏单行不溢出、靠右三横线按钮可展开二级菜单（含后台入口）、底栏单行且首页隐藏左侧页码器、首页保持 4/5 封面图与重叠关系（README 纸卡加宽无滚动完整展示/角标/双图装饰/拼贴尺寸受控）、首页横向翻页、灯箱上下堆叠、无横向滚动 |
| 宽度 390×844 | — | 手机竖屏：顶栏单行（58px）且三横线菜单展开可点、安全区不遮挡、底栏单行（48px，首页隐藏左侧页码器）、首页保持同款 4/5 封面与无滚动完整展示的 README 纸卡叠加不越界、首页横向滑动翻页、正文表格不撑破、无横向滚动 |
| 后台 | `/admin/*` | 开关（`.switch`）尺寸一致、空状态（`.empty`）不塌、分页（`.pager`）不断行、提示条（`.notice`）语气色正确；390 手机端导航单行横滚、文章/工具表卡片化、触控下媒体卡操作区可见 |

---

## 14. 已拍板的取舍与落地状态

| # | 取舍 | 结论 | 落地 |
| --- | --- | --- | --- |
| Q1 | 后台断点与前台不同 | 承认后台例外：前台 1100 / 760（+ `orientation: portrait`），后台 1240 / 1100 / 900 / 600 | ✅ 已写进 §7 与相关 CSS |
| Q2 | 首页样式在 `index.astro` 的 `<style is:global>` | 抽成 `public/css/pages/home.css`，用 `<link>` 在原位置之后加载 | ✅ 已抽（256 行），层叠顺序不变 |
| Q3 | 后台开关 / 空状态 / 分页 / 提示条重复实现 | 合并成 `admin.css` 的 4 套共享组件，连 JS 一起改 | ✅ 已合并（23 个文件），旧类名清零；API 见 §9.1 |
| Q4 | 英文大写眉标 | 保留（设计语言的一部分） | ✅ §1 已写明；审计工具的该条提示视为误报 |
| Q5 | 前台 + 后台半档字号 | 收敛成整数档 | ✅ 前台 37 处、后台 130 处清零 |
| Q6 | 首页在移动端与竖屏下的翻页方式 | 保留七页同人志结构，仅在 `≤1100px` / `orientation: portrait` 改为横向翻页；桌面横屏保留纵向滚轮与透明度淡入淡出 | ✅ 已在 `home.css` + `index.astro` + `responsive.spec.ts` 落地 |
| Q7 | 竖屏与触控适配范围 | 全覆盖手机 + 平板竖屏 + 桌面竖屏副屏，前后台同步适配，媒体卡与表格按触控/卡片化处理 | ✅ 已更新 `v2.css`、`admin.css`、各页面 CSS 与 `design-spec.md` |
| Q8 | 竖屏/窄屏顶底栏一行排不下 | `(max-width: 1100px), (orientation: portrait)` 起顶栏保持单行，靠右三横线按钮通过 `popover="auto"`（附降级）展开含 `/admin` 的二级导航；底栏隐藏 `.sb-tech` / `.sb-mail` / `.hint` 及首页左侧 `.sb-left` / `.pager`，确保单行排布 | ✅ 已在 `SiteLayout.astro`、`index.astro`、`site.js`、`v2.css`、`home.css` 与 `responsive.spec.ts` 落地 |
| Q9 | 竖屏下首页图片大小与叠加关系 | 竖屏/窄屏在保证视口不溢出的前提下收敛 `.p1 .frame-wrap` / `.p2 .side` / `.p4 .collage` 尺寸，保留封面 `4/5` 比例、`.about-card` 加宽取消裁切并在无滚动条下完整显示内容，同步保留角标贴纸、文章双图叠加与展柜拼贴层次 | ✅ 已在 `home.css` 与 `responsive.spec.ts` 落地 |

新的待办与取舍见 §12.4；新增组件前先读 §5（组件归属规则）与 §9.1（后台共享组件）。
