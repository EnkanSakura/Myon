(function () {
  "use strict";

  /* ==========================================================================
     Myon · 后台共享 Markdown 编辑器
     - 在 textarea 上方自动插入快捷工具栏（加粗 / 斜体 / 删除线 / 行内代码 /
       标题 / 引用 / 列表 / 任务 / 代码块 / 链接 / 图片 / 分隔线 /
       行内公式 / 块级公式 / 提醒框 / 剧透 / 图片网格 / 外部网站卡片）
     - 编辑后派发 textarea 的 input 事件（页面已有的字数、脏状态逻辑照常工作）
     - 预览：about 模式用 MyonMarkdown.render()，article 模式用
       MyonMarkdown.renderArticle()（去 h1、h2 编号、代码块卡片，对齐前台正文）
     - 图片按钮复用 MyonMediaPicker（现有 R2 图片 + 上传）；传了 media.sizes 时
       选择器带尺寸档位，插入 Markdown 会按所选档位生成 ?size=…&q=80
     - 面板头的「全屏」按钮把编辑区 + 预览区两栏一起铺满视口，Esc 退出
       （弹窗关闭时会自动退出，避免页面被锁滚动）

     用法：
       MyonMarkdownEditor.mount({
         textarea: "#mdInput",
         preview: "#mdPreview",
         mode: "about" | "article",
         // 可省略；省略时「图片」按钮禁用
         media: {
           api, gifApi, base,              // 必填（api 为空则按钮禁用）
           sizes: ["480", "720", "1080", "1440", "orig"], // 可选；传了才显示尺寸栏
           defaultSize: "720"              // 可选；默认插入档位
         }
       })  ->  { render(), focus() }
     ========================================================================== */

  function T(key, params) {
    return window.MyonI18n ? window.MyonI18n.t(key, params) : key;
  }

  // 内容图片默认档位与质量：和 @myon/shared 的 defaultMediaImageSize / mediaImageQuality 一致。
  // 关于页不传 sizes 时仍插入普通 /media/<key>（不追加转换参数）。
  var DEFAULT_IMAGE_SIZE = "720";
  var IMAGE_QUALITY = 80;

  var TOOL_GROUPS = [
    [
      { act: "bold", label: T("common.markdown.tools.boldLabel"), title: T("common.markdown.tools.boldTitle") },
      { act: "italic", label: T("common.markdown.tools.italicLabel"), title: T("common.markdown.tools.italicTitle") },
      { act: "strike", label: T("common.markdown.tools.strikeLabel"), title: T("common.markdown.tools.strikeTitle") },
      { act: "code", label: T("common.markdown.tools.codeLabel"), title: T("common.markdown.tools.codeTitle") }
    ],
    [
      { act: "h2", label: T("common.markdown.tools.h2Label"), title: T("common.markdown.tools.h2Title") },
      { act: "h3", label: T("common.markdown.tools.h3Label"), title: T("common.markdown.tools.h3Title") }
    ],
    [
      { act: "quote", label: T("common.markdown.tools.quoteLabel"), title: T("common.markdown.tools.quoteTitle") },
      { act: "ul", label: T("common.markdown.tools.ulLabel"), title: T("common.markdown.tools.ulTitle") },
      { act: "ol", label: T("common.markdown.tools.olLabel"), title: T("common.markdown.tools.olTitle") },
      { act: "task", label: T("common.markdown.tools.taskLabel"), title: T("common.markdown.tools.taskTitle") }
    ],
    [
      { act: "codeblock", label: T("common.markdown.tools.codeblockLabel"), title: T("common.markdown.tools.codeblockTitle") },
      { act: "link", label: T("common.markdown.tools.linkLabel"), title: T("common.markdown.tools.linkTitle") },
      { act: "image", label: T("common.markdown.tools.imageLabel"), title: T("common.markdown.tools.imageTitle") },
      { act: "hr", label: T("common.markdown.tools.hrLabel"), title: T("common.markdown.tools.hrTitle") }
    ],
    [
      { act: "math", label: T("common.markdown.tools.mathLabel"), title: T("common.markdown.tools.mathTitle") },
      { act: "mathblock", label: T("common.markdown.tools.mathblockLabel"), title: T("common.markdown.tools.mathblockTitle") },
      { act: "alert", label: T("common.markdown.tools.alertLabel"), title: T("common.markdown.tools.alertTitle") },
      { act: "spoiler", label: T("common.markdown.tools.spoilerLabel"), title: T("common.markdown.tools.spoilerTitle") },
      { act: "grid", label: T("common.markdown.tools.gridLabel"), title: T("common.markdown.tools.gridTitle") },
      { act: "linkcard", label: T("common.markdown.tools.linkcardLabel"), title: T("common.markdown.tools.linkcardTitle") }
    ]
  ];

  /* 提醒框类型：与 GitHub 的 5 种 callout 对齐（toolbar 下拉菜单用） */
  var ALERT_TYPES = [
    { type: "NOTE", label: T("common.markdown.alerts.NOTE") },
    { type: "TIP", label: T("common.markdown.alerts.TIP") },
    { type: "IMPORTANT", label: T("common.markdown.alerts.IMPORTANT") },
    { type: "WARNING", label: T("common.markdown.alerts.WARNING") },
    { type: "CAUTION", label: T("common.markdown.alerts.CAUTION") }
  ];

  /* 外链卡二级菜单：选站点类型后直接插入预置的 ::link 文本，
     并把 URL 占位符选中，方便直接粘贴/覆盖，不再弹浏览器对话框。 */
  var LINK_CARD_PRESETS = [
    { key: "github", label: "GitHub", short: "github.com", url: "https://github.com/owner/repo" },
    { key: "bilibili", label: "Bilibili", short: "bilibili.com", url: "https://www.bilibili.com/video/BV..." },
    { key: "youtube", label: "YouTube", short: "youtube.com", url: "https://www.youtube.com/watch?v=..." },
    { key: "bangumi", label: "Bangumi", short: "bgm.tv", url: "https://bgm.tv/subject/..." },
    { key: "wikipedia", label: "Wikipedia", short: "wikipedia.org", url: "https://zh.wikipedia.org/wiki/..." },
    { key: "x", label: "X / Twitter", short: "x.com", url: "https://x.com/user/status/..." },
    { key: "custom", label: T("common.markdown.tools.customLinkLabel"), short: T("common.markdown.tools.customLinkShort"), url: "https://example.com/" }
  ];

  function resolve(value) {
    if (!value) return null;
    if (typeof value === "string") return document.querySelector(value);
    return value;
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function buildToolbar(hasPicker) {
    var bar = el("div", "md-toolbar");
    bar.setAttribute("role", "toolbar");
    bar.setAttribute("aria-label", T("common.markdown.toolbarAria"));
    TOOL_GROUPS.forEach(function (group, groupIndex) {
      if (groupIndex > 0) {
        var sep = el("span", "md-tool-sep");
        sep.setAttribute("aria-hidden", "true");
        bar.appendChild(sep);
      }
      group.forEach(function (item) {
        var btn = el("button", "md-tool", item.label);
        btn.type = "button";
        btn.setAttribute("data-md-act", item.act);
        btn.setAttribute("title", item.title);
        btn.setAttribute("aria-label", item.title);
        if (item.act === "image" && !hasPicker) {
          btn.disabled = true;
          btn.title = T("common.markdown.pickerNotLoaded");
        }
        if (item.act === "alert") {
          var wrap = el("span", "md-tool-wrap");
          btn.setAttribute("aria-haspopup", "menu");
          btn.setAttribute("aria-expanded", "false");
          var menu = el("span", "md-menu");
          menu.hidden = true;
          menu.setAttribute("role", "menu");
          menu.setAttribute("aria-label", T("common.markdown.alertMenuAria"));
          ALERT_TYPES.forEach(function (typeInfo) {
            var itemBtn = el("button", "md-menu-item");
            itemBtn.type = "button";
            itemBtn.setAttribute("role", "menuitem");
            itemBtn.setAttribute("data-alert-type", typeInfo.type);
            itemBtn.setAttribute(
              "aria-label",
              T("common.markdown.alertItemAria", { label: typeInfo.label, type: typeInfo.type })
            );
            itemBtn.appendChild(el("span", "md-menu-label", typeInfo.label));
            itemBtn.appendChild(el("span", "md-menu-type", typeInfo.type));
            menu.appendChild(itemBtn);
          });
          wrap.appendChild(btn);
          wrap.appendChild(menu);
          bar.appendChild(wrap);
          return;
        }
        if (item.act === "linkcard") {
          var linkWrap = el("span", "md-tool-wrap");
          btn.setAttribute("aria-haspopup", "menu");
          btn.setAttribute("aria-expanded", "false");
          var linkMenu = el("span", "md-menu");
          linkMenu.hidden = true;
          linkMenu.setAttribute("role", "menu");
          linkMenu.setAttribute("aria-label", T("common.markdown.linkMenuAria"));
          LINK_CARD_PRESETS.forEach(function (preset) {
            var presetBtn = el("button", "md-menu-item");
            presetBtn.type = "button";
            presetBtn.setAttribute("role", "menuitem");
            presetBtn.setAttribute("data-link-preset", preset.key);
            presetBtn.setAttribute(
              "aria-label",
              T("common.markdown.linkItemAria", { label: preset.label })
            );
            presetBtn.appendChild(el("span", "md-menu-label", preset.label));
            presetBtn.appendChild(el("span", "md-menu-type", preset.short));
            linkMenu.appendChild(presetBtn);
          });
          linkWrap.appendChild(btn);
          linkWrap.appendChild(linkMenu);
          bar.appendChild(linkWrap);
          return;
        }
        bar.appendChild(btn);
      });
    });
    return bar;
  }

  function mount(options) {
    options = options || {};
    var textarea = resolve(options.textarea);
    var preview = resolve(options.preview);
    if (!textarea) {
      throw new Error("MyonMarkdownEditor.mount: textarea 不存在");
    }

    var mode = options.mode === "article" ? "article" : "about";
    var media = options.media || {};
    var picker = window.MyonMediaPicker && media.api ? window.MyonMediaPicker : null;
    var toolbar = buildToolbar(!!picker);
    if (textarea.parentNode) {
      textarea.parentNode.insertBefore(toolbar, textarea);
    }

    /* ---------- 全屏：编辑区 + 预览区左右并排铺满视口，Esc 退出 ---------- */
    var split = textarea.closest ? textarea.closest(".md-split") : null;
    var editorPanel = textarea.closest ? textarea.closest(".md-panel") : null;
    var previewPanel =
      preview && preview.closest ? preview.closest(".md-panel") : null;
    if (previewPanel === editorPanel) previewPanel = null;
    var fsButtons = [];
    var fullscreenOn = false;
    var fsReturnFocus = null;

    function createFsButton(panel) {
      if (!split || !panel) return;
      var head = panel.querySelector(".md-panel-head");
      if (!head) return;
      var btn = el("button", "md-fs-btn", T("common.markdown.fullscreen"));
      btn.type = "button";
      btn.title = T("common.markdown.fullscreenTitle");
      btn.setAttribute("aria-label", T("common.markdown.fullscreenAria"));
      btn.setAttribute("aria-pressed", "false");
      head.appendChild(btn);
      btn.addEventListener("click", function () {
        toggleFullscreen();
      });
      fsButtons.push(btn);
    }

    function syncFullscreen() {
      if (!split) return;
      split.classList.toggle("is-fullscreen", fullscreenOn);
      fsButtons.forEach(function (btn) {
        btn.textContent = fullscreenOn ? T("common.markdown.restore") : T("common.markdown.fullscreen");
        btn.title = fullscreenOn
          ? T("common.markdown.restoreTitle")
          : T("common.markdown.fullscreenTitle");
        btn.setAttribute("aria-pressed", fullscreenOn ? "true" : "false");
      });
      document.body.classList.toggle("md-fs-open", fullscreenOn);
    }

    function toggleFullscreen() {
      if (!split) return;
      fullscreenOn = !fullscreenOn;
      if (fullscreenOn) fsReturnFocus = document.activeElement;
      syncFullscreen();
      if (fullscreenOn) {
        if (preview) preview.scrollTop = 0;
        textarea.focus();
      } else {
        var target = fsReturnFocus;
        fsReturnFocus = null;
        if (target && typeof target.focus === "function") target.focus();
      }
    }

    function exitFullscreen(restoreFocus) {
      if (!fullscreenOn) return;
      fullscreenOn = false;
      syncFullscreen();
      var target = restoreFocus ? fsReturnFocus : null;
      fsReturnFocus = null;
      if (target && typeof target.focus === "function") target.focus();
    }

    createFsButton(editorPanel);
    createFsButton(previewPanel);

    // Esc 退出全屏：捕获阶段拦截，优先于 <dialog> 的默认关闭行为；
    // 工具栏下拉菜单展开时先交给菜单处理。
    document.addEventListener(
      "keydown",
      function (event) {
        if (event.key !== "Escape" || !fullscreenOn) return;
        if (toolbar.querySelector(".md-tool-wrap.is-open")) return;
        event.preventDefault();
        event.stopPropagation();
        exitFullscreen(true);
      },
      true
    );

    // 弹窗被关闭（取消 / 保存）时强制退出，避免页面残留 body 滚动锁
    var hostDialog = textarea.closest ? textarea.closest("dialog") : null;
    if (hostDialog) {
      hostDialog.addEventListener("cancel", function (event) {
        if (!fullscreenOn) return;
        event.preventDefault();
        exitFullscreen(true);
      });
      hostDialog.addEventListener("close", function () {
        exitFullscreen(false);
      });
    }

    var renderTimer = null;
    var savedRange = null;

    function value() {
      return textarea.value || "";
    }

    function caret() {
      return {
        start: textarea.selectionStart || 0,
        end: textarea.selectionEnd || 0
      };
    }

    function focusRange(start, end) {
      textarea.focus();
      textarea.setSelectionRange(start, end);
    }

    function fireInput() {
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    }

    function replaceRange(start, end, text, selectStart, selectEnd) {
      var current = value();
      textarea.value = current.slice(0, start) + text + current.slice(end);
      focusRange(selectStart, selectEnd);
      fireInput();
    }

    function wrapSelection(prefix, suffix, placeholder) {
      var range = caret();
      var selected = value().slice(range.start, range.end);
      var inner = selected || placeholder || "";
      var text = prefix + inner + suffix;
      var innerStart = range.start + prefix.length;
      replaceRange(range.start, range.end, text, innerStart, innerStart + inner.length);
    }

    function lineBlockPrefix(prefix) {
      var range = caret();
      var current = value();
      var from = current.lastIndexOf("\n", range.start - 1) + 1;
      var to = current.indexOf("\n", range.end);
      if (to < 0) to = current.length;
      var lines = current.slice(from, to).split("\n");
      var meaningful = lines.filter(function (line) {
        return line.trim().length > 0;
      });
      var allPrefixed = meaningful.length > 0;
      meaningful.forEach(function (line) {
        if (line.indexOf(prefix) !== 0) allPrefixed = false;
      });
      var nextLines = lines.map(function (line) {
        if (!line.trim()) return line;
        if (allPrefixed) return line.slice(prefix.length);
        return line.indexOf(prefix) === 0 ? line : prefix + line;
      });
      var nextBlock = nextLines.join("\n");
      var delta = nextBlock.length - (to - from);
      replaceRange(from, to, nextBlock, from, Math.max(from, to + delta));
    }

    function insertBlock(text, innerStart, innerEnd) {
      var range = caret();
      var current = value();
      var before = current.slice(0, range.start);
      var after = current.slice(range.end);
      var lead = before.length === 0 || /\n\n$/.test(before) ? "" : before.slice(-1) === "\n" ? "\n" : "\n\n";
      var tail = /\n$/.test(after) ? "" : "\n";
      var block = lead + text + tail;
      var start = range.start + lead.length + innerStart;
      replaceRange(range.start, range.end, block, start, range.start + lead.length + innerEnd);
    }

    /* ---------- 正文图片地址：传了尺寸档位才追加 ?size=…&q=80 ---------- */
    function imageSizes() {
      return media && Array.isArray(media.sizes) ? media.sizes : [];
    }

    function imageMarkdownUrl(key, size) {
      var base = media.base || "/media/";
      var url = String(base) + key;
      var sizes = imageSizes();
      // 关于页 / 未接入尺寸档位的调用：保持旧行为，插入普通 /media/<key>。
      if (!sizes.length) return url;
      var image = window.MyonImage;
      if (!image || typeof image.withSize !== "function") return url;
      var edge = size || media.defaultSize || DEFAULT_IMAGE_SIZE;
      return image.withSize(url, edge, IMAGE_QUALITY);
    }

    function insertImage() {
      if (!picker) return;
      savedRange = caret();
      var sizes = imageSizes();
      var opts = {
        mode: "insert",
        api: media.api,
        gifApi: media.gifApi || "",
        base: media.base || "/media/",
        // 入口默认分类：文章编辑器 cat_posts、关于页 cat_about（由页面 media 配置传入）
        categoryId: media.categoryId || "",
        onPick: function (item, size) {
          if (!item || !item.key) return;
          var range = savedRange || caret();
          var alt =
            String(item.filename || item.key)
              .replace(/\.[a-z0-9]{1,8}$/i, "")
              .replace(/[[\]()]/g, "")
              .trim() || T("common.markdown.placeholders.imageAlt");
          var markdown = "![" + alt + "](" + imageMarkdownUrl(item.key, size) + ")";
          savedRange = null;
          textarea.value = value().slice(0, range.start) + markdown + value().slice(range.end);
          focusRange(range.start + markdown.length, range.start + markdown.length);
          fireInput();
        }
      };
      // 尺寸档位只在文章编辑器启用；关于页不传 sizes，选择器不显示尺寸栏。
      if (sizes.length) {
        opts.sizes = sizes;
        opts.defaultSize = media.defaultSize || DEFAULT_IMAGE_SIZE;
        opts.size = media.defaultSize || DEFAULT_IMAGE_SIZE;
      }
      picker.open(opts);
    }

    function insertLinkCard(preset) {
      var target = preset || LINK_CARD_PRESETS[LINK_CARD_PRESETS.length - 1];
      var text = '::link{url="' + target.url + '"}';
      // 选中 URL 占位符：插入后直接粘贴目标链接即可整段替换。
      var urlStart = text.indexOf(target.url);
      if (urlStart < 0) {
        insertBlock(text, 0, 0);
        return;
      }
      insertBlock(text, urlStart, urlStart + target.url.length);
    }

    function insertAlert(type) {
      var upper = String(type || "NOTE").toUpperCase();
      var known = false;
      ALERT_TYPES.forEach(function (item) {
        if (item.type === upper) known = true;
      });
      if (!known) upper = "NOTE";
      var placeholder = T("common.markdown.placeholders.alert");
      var text = "> [!" + upper + "]\n> " + placeholder;
      var contentStart = text.indexOf(placeholder);
      insertBlock(text, contentStart, contentStart + placeholder.length);
    }

    function act(name, arg) {
      if (textarea.disabled || textarea.readOnly) return;
      switch (name) {
        case "bold":
          wrapSelection("**", "**", T("common.markdown.placeholders.bold"));
          break;
        case "italic":
          wrapSelection("*", "*", T("common.markdown.placeholders.italic"));
          break;
        case "strike":
          wrapSelection("~~", "~~", T("common.markdown.placeholders.strike"));
          break;
        case "code":
          wrapSelection("`", "`", T("common.markdown.placeholders.code"));
          break;
        case "h2":
          lineBlockPrefix("## ");
          break;
        case "h3":
          lineBlockPrefix("### ");
          break;
        case "quote":
          lineBlockPrefix("> ");
          break;
        case "ul":
          lineBlockPrefix("- ");
          break;
        case "ol":
          lineBlockPrefix("1. ");
          break;
        case "task":
          lineBlockPrefix("- [ ] ");
          break;
        case "codeblock":
          var fence = "```\n\n```";
          insertBlock(fence, 4, 4);
          break;
        case "link":
          var range = caret();
          var selected = value().slice(range.start, range.end);
          if (selected) {
            var link = "[" + selected + "](https://)";
            var urlStart = range.start + selected.length + 3;
            replaceRange(range.start, range.end, link, urlStart, urlStart + 8);
          } else {
            var linkText = T("common.markdown.placeholders.link");
            var empty = "[" + linkText + "](https://)";
            replaceRange(range.start, range.end, empty, range.start + 1, range.start + 1 + linkText.length);
          }
          break;
        case "image":
          insertImage();
          break;
        case "math":
          wrapSelection("$", "$", "E=mc^2");
          break;
        case "mathblock":
          insertBlock("$$\n\n$$", 3, 3);
          break;
        case "alert":
          insertAlert(arg || "NOTE");
          break;
        case "spoiler":
          wrapSelection(":spoiler[", "]", T("common.markdown.placeholders.spoiler"));
          break;
        case "grid":
          insertBlock("[grid]\n\n[/grid]", 7, 7);
          break;
        case "hr":
          insertBlock("---\n", 0, 0);
          break;
        default:
          break;
      }
    }

    function renderPreview() {
      if (!preview) return;
      var md = value();
      var renderer = window.MyonMarkdown;
      if (!renderer) {
        preview.textContent = md;
        return;
      }
      preview.innerHTML = mode === "article" && renderer.renderArticle
        ? renderer.renderArticle(md)
        : renderer.render(md);
    }

    function render() {
      clearTimeout(renderTimer);
      renderTimer = null;
      renderPreview();
    }

    textarea.addEventListener("input", function () {
      clearTimeout(renderTimer);
      renderTimer = setTimeout(renderPreview, 140);
    });

    // KaTeX 由页面模块脚本异步加载，到位后把已有内容重渲染一次（公式不再退回源码）
    document.addEventListener("myon:katex-ready", function () {
      renderPreview();
    });
    // 页面模块先于编辑器执行时，事件已经派发过；这里补一次首渲染。
    if (window.MyonKatex) renderPreview();

    function closeAlertMenus() {
      Array.prototype.forEach.call(
        toolbar.querySelectorAll(".md-tool-wrap.is-open"),
        function (wrap) {
          wrap.classList.remove("is-open");
          var trigger = wrap.querySelector(".md-tool");
          var menu = wrap.querySelector(".md-menu");
          if (trigger) trigger.setAttribute("aria-expanded", "false");
          if (menu) menu.hidden = true;
        }
      );
    }

    function toggleAlertMenu(trigger) {
      var wrap = trigger.parentNode;
      var menu = wrap.querySelector(".md-menu");
      if (!menu) return;
      var wasOpen = wrap.classList.contains("is-open");
      closeAlertMenus();
      if (wasOpen) {
        trigger.focus();
        return;
      }
      wrap.classList.add("is-open");
      menu.hidden = false;
      trigger.setAttribute("aria-expanded", "true");
      var first = menu.querySelector(".md-menu-item");
      if (first) first.focus();
    }

    toolbar.addEventListener("mousedown", function (event) {
      if (event.target.closest(".md-tool, .md-menu-item")) event.preventDefault();
    });
    toolbar.addEventListener("click", function (event) {
      var menuItem = event.target.closest(".md-menu-item");
      if (menuItem) {
        var alertType = menuItem.getAttribute("data-alert-type");
        var presetKey = menuItem.getAttribute("data-link-preset");
        closeAlertMenus();
        if (alertType) {
          act("alert", alertType);
          return;
        }
        if (presetKey) {
          var preset = null;
          LINK_CARD_PRESETS.forEach(function (candidate) {
            if (candidate.key === presetKey) preset = candidate;
          });
          insertLinkCard(preset);
          return;
        }
        return;
      }
      var menuTrigger = event.target.closest(
        '.md-tool[data-md-act="alert"], .md-tool[data-md-act="linkcard"]'
      );
      if (menuTrigger) {
        toggleAlertMenu(menuTrigger);
        return;
      }
      closeAlertMenus();
      var btn = event.target.closest(".md-tool");
      if (!btn || btn.disabled) return;
      act(btn.getAttribute("data-md-act"));
    });

    // 点击工具栏之外或按 Esc 收起提醒框下拉菜单
    document.addEventListener("click", function (event) {
      if (event.target.closest && event.target.closest(".md-tool-wrap")) return;
      closeAlertMenus();
    });
    document.addEventListener(
      "keydown",
      function (event) {
        if (event.key !== "Escape") return;
        var open = toolbar.querySelector(".md-tool-wrap.is-open");
        if (!open) return;
        event.preventDefault();
        event.stopPropagation();
        var trigger = open.querySelector(".md-tool");
        closeAlertMenus();
        if (trigger) trigger.focus();
      },
      true
    );

    return {
      render: render,
      focus: function () {
        textarea.focus();
      }
    };
  }

  window.MyonMarkdownEditor = { mount: mount };
})();
