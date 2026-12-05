(function () {
  "use strict";

  /* ==========================================================================
     后台 · 工具：真实接口数据
     - GET    /api/v1/admin/tools       列表（按 position、id 升序）
     - POST   /api/v1/admin/tools       新建
     - PATCH  /api/v1/admin/tools/:id   编辑 / 启停
     - DELETE /api/v1/admin/tools/:id   删除
     令牌存在 localStorage['myon-admin-token']，请求时放 x-admin-token。
     slug 是前台工具页地址 /tools/<slug>，必填；重复时接口返回 409 slug_taken。
     启停与编辑都写 D1，前台 /tools 只读启用项。
     ========================================================================== */

  function T(key, params) {
    return window.MyonI18n ? window.MyonI18n.t(key, params) : key;
  }

  var TOKEN_KEY = "myon-admin-token";
  var BUILTIN_LABEL = {
    "x-downloader": T("admin.tools.builtins.x-downloader"),
    "lc-calculator": T("admin.tools.builtins.lc-calculator"),
    "comic-downloader": T("admin.tools.builtins.comic-downloader")
  };
  var HREF_RE = /^(\/|https?:\/\/)/;
  var SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
  var FIELD_IDS = {
    slug: "fSlug",
    name: "fName",
    description: "fDesc",
    kind: "fKind",
    keywords: "fKeywords",
    toolKey: "fKey",
    href: "fHref",
    position: "fPosition"
  };
  var NOTICE_TONES = ["notice--info", "notice--warn", "notice--ok", "notice--error"];

  function $(id) {
    return document.getElementById(id);
  }
  function readStore(key) {
    try {
      return localStorage.getItem(key);
    } catch (e) {
      return null;
    }
  }
  function pad2(n) {
    return String(n).padStart(2, "0");
  }
  function each(list, fn) {
    Array.prototype.forEach.call(list, fn);
  }
  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }
  function fmtUpdated(value) {
    if (!value) return "—";
    var d = new Date(value);
    if (isNaN(d.getTime())) return String(value).slice(0, 16).replace("T", " ");
    return pad2(d.getMonth() + 1) + "." + pad2(d.getDate()) + " " + pad2(d.getHours()) + ":" + pad2(d.getMinutes());
  }
  function fmtFull(value) {
    if (!value) return "—";
    var d = new Date(value);
    if (isNaN(d.getTime())) return String(value).slice(0, 16).replace("T", " ");
    return (
      d.getFullYear() +
      "." +
      pad2(d.getMonth() + 1) +
      "." +
      pad2(d.getDate()) +
      " " +
      pad2(d.getHours()) +
      ":" +
      pad2(d.getMinutes())
    );
  }
  function fmtRelative(ms) {
    if (!ms) return "—";
    var diff = Date.now() - ms;
    if (diff < 0) diff = 0;
    var minute = 60000;
    var hour = 3600000;
    var day = 86400000;
    if (diff < minute) return T("common.time.justNow");
    if (diff < hour) return T("common.time.minutesAgo", { count: Math.floor(diff / minute) });
    if (diff < day) return T("common.time.hoursAgo", { count: Math.floor(diff / hour) });
    if (diff < 7 * day) return T("common.time.daysAgo", { count: Math.floor(diff / day) });
    var d = new Date(ms);
    return pad2(d.getMonth() + 1) + "." + pad2(d.getDate());
  }

  /* ---------------- 页面元素 ---------------- */
  var pageEl = document.querySelector(".page[data-api]");
  var API_URL = pageEl ? pageEl.getAttribute("data-api") || "" : "";

  var rowsEl = $("rows");
  var tblWrap = $("tblWrap");
  var listState = $("listState");
  var emptyEl = $("empty");
  var emptyText = $("emptyText");
  var emptyBtn = $("emptyBtn");
  var btnNewTool = $("btnNewTool");

  var mTotal = $("mTotal");
  var mEnabled = $("mEnabled");
  var mDisabled = $("mDisabled");
  var mUpdated = $("mUpdated");
  var mUpdatedNote = $("mUpdatedNote");
  var pTotal = $("pTotal");
  var pEnabled = $("pEnabled");
  var pUpdated = $("pUpdated");

  var banner = $("tbanner");
  var bannerK = $("bannerK");
  var bannerTitle = $("bannerTitle");
  var bannerText = $("bannerText");
  var bannerIssues = $("bannerIssues");
  var bannerTokenBtn = $("bannerToken");
  var bannerRetry = $("bannerRetry");

  var toastEl = $("toast");

  var toolDlg = $("toolDlg");
  var toolForm = $("toolForm");
  var toolDlgTab = $("toolDlgTab");
  var toolDlgTitle = $("toolDlgTitle");
  var toolDlgState = $("toolDlgState");
  var formBanner = $("formBanner");
  var formBannerK = $("formBannerK");
  var formBannerTitle = $("formBannerTitle");
  var formBannerText = $("formBannerText");
  var formIssues = $("formIssues");
  var formHint = $("formHint");
  var formMeta = $("formMeta");
  var formSave = $("formSave");
  var formCancel = $("formCancel");
  var fName = $("fName");
  var fSlug = $("fSlug");
  var fDesc = $("fDesc");
  var fKind = $("fKind");
  var fKeywords = $("fKeywords");
  var fKey = $("fKey");
  var fHref = $("fHref");
  var fPosition = $("fPosition");
  var fEnabled = $("fEnabled");

  var delDlg = $("delDlg");
  var delTarget = $("delTarget");
  var delOk = $("delOk");
  var delCancel = $("delCancel");

  /* ---------------- 状态 ---------------- */
  var state = {
    items: [],
    total: 0,
    ready: false,
    loading: false,
    saving: false,
    editing: null,
    deleting: null
  };
  var emptyAction = null;

  /* ---------------- 提示条 ---------------- */
  var toastTimer = null;
  function toast(text) {
    toastEl.textContent = text;
    toastEl.classList.add("is-on");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      toastEl.classList.remove("is-on");
    }, 3200);
  }

  function fillIssueList(listEl, issues) {
    listEl.replaceChildren();
    if (!issues || !issues.length) {
      listEl.hidden = true;
      return;
    }
    each(issues, function (issue) {
      var li = document.createElement("li");
      li.textContent = (issue.path ? issue.path + "：" : "") + (issue.message || T("admin.auth.validationFailed"));
      listEl.appendChild(li);
    });
    listEl.hidden = false;
  }

  function resetBannerActions() {
    bannerTokenBtn.hidden = true;
    bannerRetry.hidden = true;
    bannerRetry.onclick = null;
    bannerIssues.hidden = true;
  }

  function hideBanner() {
    banner.hidden = true;
    resetBannerActions();
  }

  function showBanner(tone, title, text, issues) {
    banner.hidden = false;
    each(NOTICE_TONES, function (name) {
      banner.classList.remove(name);
    });
    banner.classList.add("notice--" + tone);
    bannerK.textContent = tone === "error" ? "ERR" : tone === "warn" ? "WARN" : "INFO";
    bannerTitle.textContent = title;
    bannerText.textContent = text || "";
    bannerText.hidden = !text;
    fillIssueList(bannerIssues, issues || []);
    bannerTokenBtn.hidden = true;
    bannerRetry.hidden = true;
    bannerRetry.onclick = null;
  }

  /** 需要令牌时把用户引到顶栏的管理令牌弹窗。 */
  function bannerToken() {
    bannerTokenBtn.hidden = false;
  }

  function openToken() {
    if (window.MyonAdminToken) window.MyonAdminToken.open();
  }

  function bannerRetryButton(label, fn) {
    bannerRetry.hidden = false;
    bannerRetry.textContent = label;
    bannerRetry.onclick = fn;
  }

  /* ---------------- 接口 ---------------- */
  function apiError(status, message) {
    var err = new Error(message || "request_failed");
    err.status = status || 0;
    return err;
  }

  function isAccessAuth() {
    return !!(document.body && document.body.getAttribute("data-auth-mode") === "access");
  }

  function apiRequest(path, options) {
    var opts = options || {};
    var headers = { accept: "application/json" };
    var token = (readStore(TOKEN_KEY) || "").trim();
    if (token) headers["x-admin-token"] = token;
    var init = {
      method: opts.method || "GET",
      headers: headers,
      credentials: "same-origin",
      cache: "no-store"
    };
    if (opts.body !== undefined) {
      headers["content-type"] = "application/json";
      init.body = JSON.stringify(opts.body);
    }
    if (!API_URL) return Promise.reject(apiError(0, "missing_api_url"));
    return fetch(API_URL + (path || ""), init).then(function (res) {
      return res
        .json()
        .catch(function () {
          return null;
        })
        .then(function (data) {
          return { res: res, data: data };
        });
    });
  }

  /* ---------------- 统计与空态 ---------------- */
  function isEnabled(value) {
    return value === true || value === 1;
  }

  function resetSummary() {
    mTotal.textContent = "—";
    mEnabled.textContent = "—";
    mDisabled.textContent = "—";
    mUpdated.textContent = "—";
    mUpdated.removeAttribute("title");
    mUpdatedNote.textContent = T("admin.tools.mUpdatedNote");
    pTotal.textContent = "—";
    pEnabled.textContent = "—";
    pUpdated.textContent = "—";
    pUpdated.removeAttribute("title");
  }

  function renderSummary() {
    var total = typeof state.total === "number" ? state.total : state.items.length;
    var enabled = 0;
    var latest = 0;
    each(state.items, function (item) {
      if (isEnabled(item.enabled)) enabled += 1;
      var t = Date.parse(item.updatedAt || "");
      if (!isNaN(t) && t > latest) latest = t;
    });
    var disabled = Math.max(0, total - enabled);

    mTotal.textContent = String(total);
    mEnabled.textContent = String(enabled);
    mDisabled.textContent = String(disabled);
    if (latest) {
      mUpdated.textContent = fmtRelative(latest);
      mUpdated.title = fmtFull(new Date(latest).toISOString());
      mUpdatedNote.textContent = T("admin.tools.mUpdatedLast", {
        time: fmtFull(new Date(latest).toISOString())
      });
    } else {
      mUpdated.textContent = "—";
      mUpdated.removeAttribute("title");
      mUpdatedNote.textContent = T("admin.tools.mUpdatedNone");
    }
    pTotal.textContent = String(total);
    pEnabled.textContent = String(enabled);
    pUpdated.textContent = latest ? fmtRelative(latest) : "—";
    if (latest) pUpdated.title = fmtFull(new Date(latest).toISOString());
    else pUpdated.removeAttribute("title");
  }

  function setEmpty(text, actionLabel, fn) {
    emptyText.textContent = text;
    emptyBtn.textContent = actionLabel || T("admin.tools.actNew");
    emptyBtn.hidden = !actionLabel;
    emptyAction = fn || null;
    emptyEl.hidden = false;
    tblWrap.hidden = true;
    listState.hidden = true;
    resetSummary();
  }

  function clearEmpty() {
    emptyEl.hidden = true;
  }

  function setPageState(cls) {
    if (!pageEl) return;
    pageEl.classList.remove("is-loading", "is-error", "is-ok");
    if (cls) pageEl.classList.add(cls);
    pageEl.setAttribute("aria-busy", cls === "is-loading" ? "true" : "false");
  }

  function setLoading(on, text) {
    state.loading = on;
    listState.hidden = !on;
    if (text) listState.textContent = text;
    if (on) {
      setPageState("is-loading");
      tblWrap.hidden = true;
      emptyEl.hidden = true;
      btnNewTool.disabled = true;
    }
  }

  /* ---------------- 加载 ---------------- */
  function handleNoToken() {
    state.ready = false;
    state.items = [];
    state.total = 0;
    setLoading(false);
    setPageState("");
    setEmpty(T("admin.auth.notConnectedEmpty"), T("admin.layout.tokenLabel"), openToken);
    showBanner("info", T("admin.auth.notConnectedTitle"), T("admin.auth.notConnectedText"));
    bannerToken();
  }

  function handleLoadError(err) {
    state.ready = false;
    state.items = [];
    state.total = 0;
    setLoading(false);
    setPageState("is-error");
    var status = err && err.status;
    if (status === 401) {
      setEmpty(T("admin.auth.invalidEmpty"), T("admin.layout.tokenLabel"), openToken);
      showBanner("error", T("admin.auth.invalidTitle"), T("admin.auth.invalidText"));
      bannerToken();
      return;
    }
    if (status === 503) {
      setEmpty(T("admin.auth.readOnlyEmpty"), T("common.actions.retry"), function () {
        loadTools();
      });
      showBanner("warn", T("admin.auth.readOnlyTitle"), T("admin.auth.readOnlyText"));
      bannerRetryButton(T("common.actions.retry"), function () {
        loadTools();
      });
      return;
    }
    setEmpty(T("admin.tools.loadFailEmpty"), T("common.actions.retry"), function () {
      loadTools();
    });
    showBanner(
      "error",
      status
        ? T("admin.tools.loadFailHttp", { status: status })
        : T("admin.tools.loadFail"),
      T("admin.auth.networkError")
    );
    bannerRetryButton(T("common.actions.retry"), function () {
      loadTools();
    });
  }

  function loadTools() {
    hideBanner();
    if (!API_URL) {
      handleLoadError(apiError(0, T("admin.auth.missingApiUrl")));
      return;
    }
    var token = (readStore(TOKEN_KEY) || "").trim();
    if (!token && !isAccessAuth()) {
      handleNoToken();
      return;
    }
    setLoading(true, T("admin.tools.loading"));
    apiRequest("")
      .then(function (result) {
        var status = result.res.status;
        if (status === 401) throw apiError(401);
        if (status === 503) throw apiError(503);
        if (!result.res.ok) throw apiError(status);
        var data = result.data || {};
        if (!Array.isArray(data.items)) throw apiError(0, T("admin.auth.missingItems"));
        state.items = data.items;
        state.total = typeof data.total === "number" ? data.total : data.items.length;
        state.ready = true;
        setLoading(false);
        setPageState("is-ok");
        hideBanner();
        btnNewTool.disabled = false;
        renderAll();
      })
      .catch(function (err) {
        handleLoadError(err);
      });
  }

  /* ---------------- 渲染 ---------------- */
  function kindText(item) {
    if (item.kind) return item.kind;
    if (item.toolKey) {
      return T("admin.tools.kindBuiltin", {
        name: BUILTIN_LABEL[item.toolKey] || item.toolKey
      });
    }
    if (item.href) return T("admin.tools.keyCustom");
    return T("admin.tools.kindUnset");
  }

  function buildRow(item, index) {
    var on = isEnabled(item.enabled);
    var tr = el("tr", "trow");
    tr.setAttribute("data-id", item.id || "");
    tr.setAttribute("data-on", String(on));
    if (!on) tr.classList.add("is-off");

    tr.appendChild(el("td", "c-no", pad2(index + 1)));

    var tdT = el("td", "c-t");
    tdT.appendChild(el("span", "t-name", item.name || T("admin.tools.unnamedTool")));
    tdT.appendChild(
      el("span", "t-slug", item.slug ? "/tools/" + item.slug : T("admin.tools.unsetSlug"))
    );
    var desc = el("span", "t-desc", item.description || T("admin.tools.noDesc"));
    desc.title = item.description || "";
    tdT.appendChild(desc);
    tr.appendChild(tdT);

    var tdKind = el("td", "c-kind");
    tdKind.appendChild(el("span", "kind-text", kindText(item)));
    tdKind.appendChild(
      el(
        "span",
        "kind-meta",
        item.toolKey
          ? T("admin.tools.kindMetaBuiltin", { key: item.toolKey })
          : T("admin.tools.kindMetaCustom")
      )
    );
    if (item.kind) tdKind.title = item.kind;
    tr.appendChild(tdKind);

    var tdSw = el("td", "c-sw");
    var cell = el("span", "switch-cell");
    var sw = el("button", "switch");
    sw.type = "button";
    sw.setAttribute("role", "switch");
    sw.setAttribute("data-on", String(on));
    sw.setAttribute("aria-checked", String(on));
    sw.setAttribute(
      "aria-label",
      T(on ? "admin.tools.switchDisableAria" : "admin.tools.switchEnableAria", {
        name: item.name || T("admin.tools.thisToolFallback")
      })
    );
    var track = el("span", "track");
    track.appendChild(el("span", "knob"));
    sw.appendChild(track);
    cell.appendChild(sw);
    cell.appendChild(
      el(
        "span",
        "switch-label",
        on ? T("admin.tools.statusEnabled") : T("admin.tools.statusDisabled")
      )
    );
    tdSw.appendChild(cell);
    tr.appendChild(tdSw);

    var tdOps = el("td", "c-ops");
    var ops = el("div", "row-ops");
    // 前台工具页统一走 /tools/<slug>；自定义工具的 href 由工具页 302 跳转。
    var openHref = item.slug ? "/tools/" + item.slug : "/tools";
    var open = el("a", "op op--go", T("admin.tools.opOpen"));
    open.href = openHref;
    open.target = "_blank";
    open.rel = "noopener";
    open.title = T("admin.tools.opOpenTitle", { href: openHref });
    ops.appendChild(open);

    var editBtn = el("button", "op", T("common.actions.edit"));
    editBtn.type = "button";
    editBtn.setAttribute("data-op", "edit");
    editBtn.setAttribute("data-id", item.id || "");
    ops.appendChild(editBtn);

    var delBtn = el("button", "op op--danger", T("common.actions.delete"));
    delBtn.type = "button";
    delBtn.setAttribute("data-op", "del");
    delBtn.setAttribute("data-id", item.id || "");
    ops.appendChild(delBtn);

    tdOps.appendChild(ops);
    tr.appendChild(tdOps);
    return tr;
  }

  function renderRows() {
    rowsEl.replaceChildren();
    var frag = document.createDocumentFragment();
    each(state.items, function (item, index) {
      frag.appendChild(buildRow(item, index));
    });
    rowsEl.appendChild(frag);
  }

  function renderAll() {
    renderSummary();
    renderRows();
    if (state.items.length === 0) {
      clearEmpty();
      emptyText.textContent = T("admin.tools.emptyFirst");
      emptyBtn.textContent = T("admin.tools.actNew");
      emptyBtn.hidden = false;
      emptyAction = function () {
        openForm(null);
      };
      emptyEl.hidden = false;
      tblWrap.hidden = true;
      listState.hidden = true;
      return;
    }
    clearEmpty();
    tblWrap.hidden = false;
    listState.hidden = true;
  }

  function findItem(id) {
    var found = null;
    each(state.items, function (item) {
      if (item.id === id) found = item;
    });
    return found;
  }

  function replaceItem(item) {
    if (!item || !item.id) return;
    for (var i = 0; i < state.items.length; i++) {
      if (state.items[i].id === item.id) {
        state.items[i] = item;
        return;
      }
    }
  }

  /* ---------------- 启停 ---------------- */
  function handleWriteError(result, label) {
    var status = result.res.status;
    if (status === 401) {
      showBanner(
        "error",
        T("admin.tools.writeFailAuth", { action: label }),
        T("admin.auth.invalidText")
      );
      bannerToken();
      toast(T("admin.tools.writeFailAuth", { action: label }));
      return;
    }
    if (status === 503) {
      showBanner(
        "warn",
        T("admin.tools.writeFailReadOnly", { action: label }),
        T("admin.auth.readOnlyText")
      );
      toast(T("admin.tools.writeFailReadOnly", { action: label }));
      return;
    }
    toast(T("admin.tools.writeFailHttp", { action: label, status: status }));
  }

  function toggleEnabled(item, sw) {
    if (!item || sw.disabled) return;
    sw.disabled = true;
    apiRequest("/" + encodeURIComponent(item.id), { method: "PATCH", body: { enabled: !isEnabled(item.enabled) } })
      .then(function (result) {
        if (result.res.ok && result.data && result.data.item) {
          replaceItem(result.data.item);
          renderAll();
          toast(
            T(item.enabled ? "admin.tools.toggleDisabled" : "admin.tools.toggleEnabled", {
              name: item.name || T("admin.tools.toolFallback")
            })
          );
          return;
        }
        if (result.res.status === 404) {
          toast(T("admin.tools.toggleNotFound"));
          loadTools();
          return;
        }
        handleWriteError(result, T("admin.tools.actionToggle"));
      })
      .catch(function () {
        toast(T("admin.tools.toggleFailNetwork"));
      })
      .then(function () {
        sw.disabled = false;
      });
  }

  /* ---------------- 新建 / 编辑 ---------------- */
  function hideFormBanner() {
    formBanner.hidden = true;
    formIssues.hidden = true;
  }

  function showFormBanner(tone, title, text, issues) {
    var resolved = tone === "warn" ? "warn" : "error";
    formBanner.hidden = false;
    each(NOTICE_TONES, function (name) {
      formBanner.classList.remove(name);
    });
    formBanner.classList.add("notice--" + resolved);
    formBanner.setAttribute("role", resolved === "error" ? "alert" : "status");
    formBannerK.textContent = resolved === "warn" ? "WARN" : "ERR";
    formBannerTitle.textContent = title;
    formBannerText.textContent = text || "";
    formBannerText.hidden = !text;
    fillIssueList(formIssues, issues || []);
  }

  function clearFieldMarks() {
    each(document.querySelectorAll(".tool-fields .tf.is-invalid"), function (tf) {
      tf.classList.remove("is-invalid");
    });
  }

  function markFields(paths) {
    clearFieldMarks();
    each(paths || [], function (path) {
      var id = FIELD_IDS[path];
      if (!id) return;
      var input = $(id);
      var tf = input && input.closest(".tf");
      if (tf) tf.classList.add("is-invalid");
    });
  }

  function focusFirstIssue(issues) {
    if (!issues || !issues.length) return;
    for (var i = 0; i < issues.length; i++) {
      var id = FIELD_IDS[issues[i].path];
      if (id && $(id)) {
        $(id).focus();
        return;
      }
    }
    fName.focus();
  }

  function syncFormHint() {
    var key = fKey.value;
    if (key) {
      formHint.textContent = T("admin.tools.formHintBuiltin", {
        name: BUILTIN_LABEL[key] || key
      });
    } else {
      formHint.textContent = T("admin.tools.formHintCustom");
    }
  }

  function setFormBusy(on) {
    state.saving = on;
    formSave.disabled = on;
    formCancel.disabled = on;
    fKey.disabled = on;
    fSlug.disabled = on;
    if (on) {
      formSave.textContent = state.editing
        ? T("common.actions.saving")
        : T("admin.tools.btnCreating");
    } else {
      formSave.textContent = state.editing
        ? T("admin.tools.btnSaveEdit")
        : T("admin.tools.btnCreate");
    }
  }

  function openForm(item) {
    state.editing = item || null;
    hideFormBanner();
    clearFieldMarks();
    toolForm.reset();
    fPosition.value = "0";
    fEnabled.checked = true;
    fKey.value = "";

    if (item) {
      fName.value = item.name || "";
      fSlug.value = item.slug || "";
      fDesc.value = item.description || "";
      fKind.value = item.kind || "";
      fKeywords.value = item.keywords || "";
      if (item.toolKey && BUILTIN_LABEL[item.toolKey]) fKey.value = item.toolKey;
      fHref.value = item.href || "";
      fPosition.value = String(typeof item.position === "number" ? item.position : 0);
      fEnabled.checked = isEnabled(item.enabled);
      toolDlgTab.textContent = T("admin.tools.dlgTabEdit");
      toolDlgTitle.textContent = T("admin.tools.dlgTitleEdit");
      toolDlgState.textContent = T("admin.tools.dlgUpdatedAt", { time: fmtUpdated(item.updatedAt) });
      formMeta.textContent = T("admin.tools.dlgMetaId", { id: item.id || "—" });
    } else {
      toolDlgTab.textContent = T("admin.tools.dlgTabNew");
      toolDlgTitle.textContent = T("admin.tools.dlgTitleNew");
      toolDlgState.textContent = T("admin.tools.dlgUnsaved");
      formMeta.textContent = "";
    }
    setFormBusy(false);
    syncFormHint();
    if (typeof toolDlg.showModal === "function") toolDlg.showModal();
    fName.focus();
  }

  function closeForm(force) {
    if (state.saving && !force) return;
    if (typeof toolDlg.close === "function") toolDlg.close();
    state.editing = null;
  }

  function collectForm() {
    var rawPosition = fPosition.value.trim();
    var position = rawPosition === "" ? 0 : Number(rawPosition);
    return {
      slug: fSlug.value.trim(),
      name: fName.value.trim(),
      description: fDesc.value.trim(),
      kind: fKind.value.trim(),
      keywords: fKeywords.value.trim(),
      toolKey: fKey.value || null,
      href: fHref.value.trim() || null,
      enabled: fEnabled.checked,
      position: position
    };
  }

  function validateForm(data) {
    var issues = [];
    if (!data.slug) issues.push({ path: "slug", message: T("admin.tools.validation.slugRequired") });
    else if (data.slug.length < 2 || data.slug.length > 40) {
      issues.push({ path: "slug", message: T("admin.tools.validation.slugLength") });
    } else if (!SLUG_RE.test(data.slug)) {
      issues.push({ path: "slug", message: T("admin.tools.validation.slugFormat") });
    }
    if (!data.name) issues.push({ path: "name", message: T("admin.tools.validation.nameRequired") });
    else if (data.name.length > 60) issues.push({ path: "name", message: T("admin.tools.validation.nameMax") });
    if (data.description.length > 200) issues.push({ path: "description", message: T("admin.tools.validation.descMax") });
    if (data.kind.length > 80) issues.push({ path: "kind", message: T("admin.tools.validation.kindMax") });
    if (data.keywords.length > 200) issues.push({ path: "keywords", message: T("admin.tools.validation.keywordsMax") });
    if (data.href && data.href.length > 300) issues.push({ path: "href", message: T("admin.tools.validation.hrefMax") });
    else if (data.href && !HREF_RE.test(data.href)) {
      issues.push({ path: "href", message: T("admin.tools.validation.hrefFormat") });
    }
    if (!data.toolKey && !data.href) {
      issues.push({ path: "href", message: T("admin.tools.validation.hrefRequired") });
    }
    if (!isFinite(data.position) || Math.floor(data.position) !== data.position) {
      issues.push({ path: "position", message: T("admin.tools.validation.posInt") });
    } else if (data.position < 0 || data.position > 9999) {
      issues.push({ path: "position", message: T("admin.tools.validation.posRange") });
    }
    return issues;
  }

  function submitForm(e) {
    e.preventDefault();
    if (state.saving) return;
    var data = collectForm();
    var issues = validateForm(data);
    clearFieldMarks();
    if (issues.length) {
      showFormBanner("error", T("admin.tools.formInvalidTitle"), T("admin.auth.fixIssues"), issues);
      markFields(
        issues.map(function (issue) {
          return issue.path;
        })
      );
      focusFirstIssue(issues);
      return;
    }

    var editing = state.editing;
    var path = editing ? "/" + encodeURIComponent(editing.id) : "";
    setFormBusy(true);
    hideFormBanner();

    apiRequest(path, { method: editing ? "PATCH" : "POST", body: data })
      .then(function (result) {
        if (result.res.ok && result.data && result.data.item) {
          var item = result.data.item;
          closeForm(true);
          toast(
            T(editing ? "admin.tools.toastSaved" : "admin.tools.toastCreated", {
              name: item.name || data.name
            })
          );
          loadTools();
          return;
        }
        if (result.res.status === 409) {
          showFormBanner(
            "error",
            T("admin.tools.errSlugTakenTitle"),
            T("admin.tools.errSlugTakenText", { slug: data.slug }),
            [{ path: "slug", message: T("admin.tools.validation.slugTaken") }]
          );
          markFields(["slug"]);
          fSlug.focus();
          return;
        }
        if (result.res.status === 400) {
          var serverIssues = (result.data && result.data.issues) || [];
          showFormBanner("error", T("admin.tools.errSaveInvalid"), T("admin.auth.fixFields"), serverIssues);
          markFields(
            serverIssues.map(function (issue) {
              return issue.path;
            })
          );
          focusFirstIssue(serverIssues);
          return;
        }
        if (result.res.status === 401) {
          showFormBanner("error", T("admin.tools.errSaveAuth"), T("admin.auth.invalidText"));
          return;
        }
        if (result.res.status === 503) {
          showFormBanner("warn", T("admin.tools.errSaveReadOnly"), T("admin.auth.readOnlyText"));
          return;
        }
        showFormBanner(
          "error",
          T("admin.tools.errSaveHttp", { status: result.res.status }),
          T("admin.auth.networkError")
        );
      })
      .catch(function () {
        showFormBanner("error", T("admin.tools.errSaveNetwork"), T("admin.auth.checkNetwork"));
      })
      .then(function () {
        setFormBusy(false);
      });
  }

  /* ---------------- 删除 ---------------- */
  function openDelete(item) {
    state.deleting = item;
    var meta = T("admin.tools.delCustomTool");
    if (item.toolKey) meta = T("admin.tools.kindMetaBuiltin", { key: item.toolKey });
    else if (item.href) meta = T("admin.tools.delCustomHref", { href: item.href });
    delTarget.textContent =
      "「" + (item.name || T("admin.tools.unnamedToolShort")) + "」 · " + meta +
      " · " + (item.slug ? "/tools/" + item.slug : T("admin.tools.unsetSlug")) +
      " · " + (isEnabled(item.enabled) ? T("admin.tools.statusEnabled") : T("admin.tools.statusDisabled"));
    delOk.disabled = false;
    delOk.textContent = T("common.actions.delete");
    if (typeof delDlg.showModal === "function") delDlg.showModal();
  }

  function closeDelete() {
    if (typeof delDlg.close === "function") delDlg.close();
    state.deleting = null;
  }

  function confirmDelete() {
    var item = state.deleting;
    if (!item || delOk.disabled) return;
    delOk.disabled = true;
    delOk.textContent = T("admin.tools.delBusy");
    apiRequest("/" + encodeURIComponent(item.id), { method: "DELETE" })
      .then(function (result) {
        if (result.res.ok) {
          closeDelete();
          toast(T("admin.tools.toastDeleted", { name: item.name || T("admin.tools.toolFallback") }));
          loadTools();
          return;
        }
        if (result.res.status === 404) {
          closeDelete();
          toast(T("admin.tools.toggleNotFound"));
          loadTools();
          return;
        }
        closeDelete();
        handleWriteError(result, T("common.actions.delete"));
      })
      .catch(function () {
        closeDelete();
        showBanner("error", T("admin.tools.delFailNetworkTitle"), T("admin.tools.delFailNetworkText"));
        bannerRetryButton(T("common.actions.retry"), function () {
          loadTools();
        });
        toast(T("admin.tools.toastDeleteFailNetwork"));
      });
  }

  /* ---------------- 事件绑定 ---------------- */
  rowsEl.addEventListener("click", function (e) {
    var target = e.target;
    if (!target || !target.closest) return;
    var opBtn = target.closest("[data-op]");
    if (opBtn) {
      var id = opBtn.getAttribute("data-id");
      var item = findItem(id);
      if (!item) return;
      var op = opBtn.getAttribute("data-op");
      if (op === "edit") openForm(item);
      else if (op === "del") openDelete(item);
      return;
    }
    var sw = target.closest(".switch");
    if (!sw) return;
    var row = sw.closest(".trow");
    if (!row) return;
    var rowItem = findItem(row.getAttribute("data-id"));
    if (rowItem) toggleEnabled(rowItem, sw);
  });

  btnNewTool.addEventListener("click", function () {
    if (!state.ready) {
      toast(T("admin.auth.needTokenOpenToast"));
      return;
    }
    openForm(null);
  });
  emptyBtn.addEventListener("click", function () {
    if (emptyAction) emptyAction();
  });

  toolForm.addEventListener("submit", submitForm);
  formCancel.addEventListener("click", function () {
    closeForm(false);
  });
  toolDlg.addEventListener("close", function () {
    if (!state.saving) state.editing = null;
  });
  fKey.addEventListener("change", function () {
    syncFormHint();
    clearFieldMarks();
  });
  fHref.addEventListener("input", function () {
    clearFieldMarks();
  });
  fSlug.addEventListener("input", function () {
    clearFieldMarks();
  });

  delCancel.addEventListener("click", closeDelete);
  delOk.addEventListener("click", confirmDelete);
  delDlg.addEventListener("close", function () {
    state.deleting = null;
  });

  /* ---------------- 初始化 ---------------- */
  resetSummary();
  loadTools();
})();
