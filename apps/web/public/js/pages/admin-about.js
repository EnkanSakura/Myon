(function () {
  "use strict";

  /* ==========================================================================
     后台 · 关于 / README
     - GET  /api/v1/about         公开读取 markdown / updatedAt
     - PUT  /api/v1/admin/about   保存 markdown（需要顶栏的「管理令牌」）
     预览由本地 markdown.js 渲染，保存成功才代表前台会更新。
     ========================================================================== */

  function T(key, params) {
    return window.MyonI18n ? window.MyonI18n.t(key, params) : key;
  }

  var TOKEN_KEY = "myon-admin-token";

  var pageEl = document.querySelector(".page[data-api]");
  var SAVE_API = pageEl ? pageEl.getAttribute("data-api") || "" : "";
  var READ_API = pageEl ? pageEl.getAttribute("data-read-api") || "" : "";
  // 尺寸档位：与文章编辑器一致，由页面用 @myon/shared 的 mediaImageSizes 渲染成 JSON。
  var IMAGE_SIZES = (function () {
    var raw = pageEl ? pageEl.getAttribute("data-image-sizes") : "";
    var image = window.MyonImage;
    if (image && typeof image.parseSizes === "function") return image.parseSizes(raw);
    var fallback = ["480", "720", "1080", "1440", "orig"];
    return fallback;
  })();
  // 工具栏「图片」按钮复用共享媒体选择器，接口地址由服务端渲染在 .page 上。
  var mediaConfig = {
    api: pageEl ? pageEl.getAttribute("data-api-media") || "" : "",
    gifApi: pageEl ? pageEl.getAttribute("data-gif-api") || "" : "",
    base: pageEl ? pageEl.getAttribute("data-media-base") || "/media/" : "/media/",
    // 关于 / README 正文图片默认归入「关于」分类（D1 预置分类 id）
    categoryId: "cat_about",
    sizes: IMAGE_SIZES,
    // README 正文与文章正文一样，默认长边 720px。
    defaultSize: "720"
  };

  var input = document.getElementById("mdInput");
  var preview = document.getElementById("mdPreview");
  var counts = document.getElementById("mdCounts");
  var sourceTag = document.getElementById("sourceTag");
  var saveState = document.getElementById("saveState");
  var saveBtn = document.getElementById("saveBtn");
  var reloadBtn = document.getElementById("reloadBtn");
  var toastEl = document.getElementById("toast");
  var banner = document.getElementById("abBanner");
  var bannerK = document.getElementById("abBannerK");
  var bannerTitle = document.getElementById("abBannerTitle");
  var bannerText = document.getElementById("abBannerText");
  var tokenBtn = document.getElementById("abToken");
  var retryBtn = document.getElementById("abRetry");

  var dirty = false;
  var saving = false;
  var loaded = false;
  var updatedAt = null;
  var toastTimer = null;

  function readStore(key) {
    try { return localStorage.getItem(key); } catch (e) { return null; }
  }
  function pad2(n) { return String(n).padStart(2, "0"); }
  function timeNow() {
    var d = new Date();
    return pad2(d.getHours()) + ":" + pad2(d.getMinutes());
  }
  function stamp(value) {
    if (!value) return "—";
    var date = new Date(value);
    if (Number.isNaN(date.getTime())) return String(value).slice(0, 16).replace("T", " ");
    return date.getFullYear() + "." + pad2(date.getMonth() + 1) + "." + pad2(date.getDate()) +
      " " + pad2(date.getHours()) + ":" + pad2(date.getMinutes());
  }
  function toast(text) {
    toastEl.textContent = text;
    toastEl.classList.add("is-on");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove("is-on"); }, 3200);
  }
  function setState(text, on) {
    saveState.textContent = text;
    saveState.classList.toggle("is-on", !!on);
  }
  function setSource(text) { sourceTag.textContent = text; }

  function setNotice(tone, title, text, options) {
    var opts = options || {};
    banner.hidden = false;
    banner.classList.remove("notice--info", "notice--warn", "notice--ok", "notice--error");
    banner.classList.add("notice--" + tone);
    bannerK.textContent = tone === "error" ? "ERR" : tone === "warn" ? "WARN" : "INFO";
    bannerTitle.textContent = title;
    bannerText.textContent = text || "";
    bannerText.hidden = !text;
    tokenBtn.hidden = !opts.token;
    retryBtn.hidden = !opts.retry;
  }
  function hideNotice() {
    banner.hidden = true;
    tokenBtn.hidden = true;
    retryBtn.hidden = true;
  }

  function stats(md) {
    var chars = md.replace(/\s/g, "").length;
    var paras = md.split(/\n\s*\n/).filter(function (s) { return s.trim().length > 0; }).length;
    var heads = (md.match(/^#{1,3}\s/gm) || []).length;
    return T("admin.about.stats", {
      chars: chars.toLocaleString("en-US"),
      paras: paras,
      heads: heads
    });
  }

  /* 共享 Markdown 编辑器：工具栏 + 预览都由它负责；页面只保留字数与保存状态。 */
  var editor = null;
  if (window.MyonMarkdownEditor) {
    editor = window.MyonMarkdownEditor.mount({
      textarea: input,
      preview: preview,
      mode: "about",
      media: mediaConfig
    });
  }

  function render() {
    var md = input.value;
    if (editor) {
      editor.render();
    } else if (window.MyonMarkdown) {
      preview.innerHTML = window.MyonMarkdown.render(md);
    } else {
      preview.textContent = md;
    }
    counts.textContent = stats(md);
  }

  function setEditable(on) {
    input.disabled = !on;
    reloadBtn.disabled = false;
    saveBtn.disabled = !on || saving;
  }

  function markDirty() {
    if (!loaded) return;
    dirty = true;
    setState(T("admin.about.stateUnsaved"), true);
    setSource(T("admin.about.sourceUnsaved"));
  }

  /** 读取服务端的当前版本；成功后清掉未保存状态。 */
  function load() {
    if (!READ_API) {
      setNotice(
        "error",
        T("admin.about.errMissingReadApi"),
        T("admin.about.errMissingReadApiText"),
        { retry: false }
      );
      setState(T("admin.about.stateMissingApi"), true);
      return;
    }
    loaded = false;
    dirty = false;
    setEditable(false);
    hideNotice();
    setState(T("admin.about.reading"), false);
    setSource(T("admin.about.sourceLoading"));
    fetch(READ_API, { headers: { accept: "application/json" }, cache: "no-store" })
      .then(function (response) {
        return response.json().catch(function () { return {}; }).then(function (body) {
          return { status: response.status, ok: response.ok, body: body };
        });
      })
      .then(function (result) {
        if (!result.ok) throw new Error("HTTP " + result.status);
        var markdown = result.body && typeof result.body.markdown === "string" ? result.body.markdown : "";
        input.value = markdown;
        updatedAt = result.body && result.body.updatedAt ? result.body.updatedAt : null;
        loaded = true;
        setEditable(true);
        render();
        setState(T("admin.about.stateLoaded", { time: timeNow() }), false);
        setSource(
          updatedAt
            ? T("admin.about.sourceServerUpdated", { time: stamp(updatedAt) })
            : T("admin.about.sourceServerEmpty")
        );
      })
      .catch(function (error) {
        setState(T("admin.about.stateLoadFail"), true);
        setSource(T("admin.about.sourceFail"));
        setNotice(
          "error",
          T("admin.about.errLoadTitle"),
          (error && error.message ? error.message : T("admin.auth.networkError")) +
            T("admin.about.errLoadSuffix"),
          { retry: true }
        );
      });
  }

  function isAccessAuth() {
    return !!(document.body && document.body.getAttribute("data-auth-mode") === "access");
  }

  function save() {
    if (!loaded || saving) return;
    var token = (readStore(TOKEN_KEY) || "").trim();
    if (!token && !isAccessAuth()) {
      setNotice("info", T("admin.auth.notConnectedTitle"), T("admin.auth.notConnectedText"), { token: true });
      toast(T("admin.auth.needTokenToast"));
      return;
    }
    if (!SAVE_API) {
      setNotice("error", T("admin.about.errMissingSaveApi"), T("admin.about.errMissingSaveApiText"), {});
      return;
    }

    saving = true;
    saveBtn.disabled = true;
    saveBtn.textContent = T("common.actions.saving");
    setState(T("common.actions.saving"), false);
    hideNotice();

    var headers = {
      accept: "application/json",
      "content-type": "application/json"
    };
    if (token) headers["x-admin-token"] = token;
    fetch(SAVE_API, {
      method: "PUT",
      headers: headers,
      credentials: "same-origin",
      cache: "no-store",
      body: JSON.stringify({ markdown: input.value })
    })
      .then(function (response) {
        return response.json().catch(function () { return {}; }).then(function (body) {
          return { status: response.status, ok: response.ok, body: body };
        });
      })
      .then(function (result) {
        if (result.status === 401) {
          setNotice("error", T("admin.about.errSaveAuthTitle"), T("admin.auth.invalidText"), { token: true });
          setState(T("admin.about.stateUnauth"), true);
          toast(T("admin.about.errSaveAuthToast"));
          return;
        }
        if (result.status === 503) {
          setNotice("warn", T("admin.about.errSaveReadOnlyTitle"), T("admin.auth.readOnlyText"), {});
          setState(T("admin.about.stateReadOnly"), true);
          toast(T("admin.about.errSaveReadOnlyToast"));
          return;
        }
        if (result.status === 400) {
          var issues = result.body && result.body.issues ? result.body.issues : [];
          setNotice(
            "error",
            T("admin.about.errSaveInvalidTitle"),
            issues.length
              ? issues[0].path + "：" + issues[0].message
              : T("admin.about.errSaveInvalidText"),
            {}
          );
          setState(T("admin.about.stateInvalid"), true);
          toast(T("admin.about.errSaveInvalidToast"));
          return;
        }
        if (!result.ok) throw new Error("HTTP " + result.status);
        var item = result.body && result.body.item ? result.body.item : result.body;
        if (item && typeof item.markdown === "string" && item.markdown !== input.value) {
          input.value = item.markdown;
          render();
        }
        updatedAt = item && item.updatedAt ? item.updatedAt : new Date().toISOString();
        dirty = false;
        setState(T("admin.about.stateSaved", { time: timeNow() }), false);
        setSource(
          updatedAt
            ? T("admin.about.sourceServerUpdated", { time: stamp(updatedAt) })
            : T("admin.about.sourceServer")
        );
        hideNotice();
        toast(T("admin.about.toastSaved"));
      })
      .catch(function (error) {
        setNotice(
          "error",
          T("admin.about.errSaveTitle"),
          (error && error.message ? error.message : T("admin.auth.networkError")) +
            T("admin.about.errSaveSuffix"),
          { retry: false }
        );
        setState(T("admin.about.stateSaveFail"), true);
        toast(T("admin.about.errSaveToast"));
      })
      .then(function () {
        saving = false;
        saveBtn.textContent = T("common.actions.save");
        saveBtn.disabled = !loaded;
      });
  }

  function reload() {
    if (dirty && !window.confirm(T("admin.about.reloadConfirm"))) return;
    load();
  }

  input.addEventListener("input", function () {
    markDirty();
    counts.textContent = stats(input.value);
    if (!editor && window.MyonMarkdown) {
      preview.innerHTML = window.MyonMarkdown.render(input.value);
    }
  });
  saveBtn.addEventListener("click", save);
  reloadBtn.addEventListener("click", reload);
  retryBtn.addEventListener("click", load);
  document.addEventListener("keydown", function (event) {
    if ((event.metaKey || event.ctrlKey) && (event.key === "s" || event.key === "S")) {
      event.preventDefault();
      save();
    }
  });

  render();
  load();
})();
