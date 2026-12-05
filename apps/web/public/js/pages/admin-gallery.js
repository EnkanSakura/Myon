(function () {
  "use strict";

  function T(key, params) {
    return window.MyonI18n ? window.MyonI18n.t(key, params) : key;
  }
  var ALL_CAT = T("common.actions.all");

  /* ---------------- 常量与工具 ---------------- */
  var TOKEN_KEY = "myon-admin-token";
  var MEDIA_PREFIX = "/media/";

  var pageEl = document.querySelector(".page[data-api]");
  var API = pageEl ? pageEl.getAttribute("data-api") : "";
  var STATS_API = pageEl ? pageEl.getAttribute("data-stats-api") : "";
  // 「媒体库」按钮复用共享选择器（接口地址与图片前缀都由服务端渲染）。
  var MEDIA_API = pageEl ? pageEl.getAttribute("data-api-media") || "" : "";
  var GIF_API = pageEl ? pageEl.getAttribute("data-gif-api") || "" : "";
  var MEDIA_BASE = pageEl ? pageEl.getAttribute("data-media-base") || "/media/" : "/media/";
  // 尺寸档位：由页面用 @myon/shared 的 mediaImageSizes 渲染成 JSON。
  var IMAGE_SIZES = (function () {
    var raw = pageEl ? pageEl.getAttribute("data-image-sizes") : "";
    var image = window.MyonImage;
    if (image && typeof image.parseSizes === "function") return image.parseSizes(raw);
    return ["480", "720", "1080", "1440", "orig"];
  })();
  // 老数据没有 mediaSize 时按默认 720 处理；与 @myon/shared 的 defaultMediaImageSize 一致。
  var DEFAULT_MEDIA_SIZE = "720";

  function $(id) { return document.getElementById(id); }
  function each(list, fn) { Array.prototype.forEach.call(list, fn); }
  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }
  function readStore(key) {
    try { return localStorage.getItem(key); } catch (e) { return null; }
  }
  function pad2(n) { return String(n).padStart(2, "0"); }
  function timeNow() {
    var d = new Date();
    return pad2(d.getHours()) + ":" + pad2(d.getMinutes());
  }

  /* ---------------- 元素 ---------------- */
  var toastEl = $("toast");
  var authBanner = $("authBanner");
  var authK = $("authK");
  var authTitle = $("authTitle");
  var authText = $("authText");
  var authToken = $("authToken");
  var NOTICE_TONES = ["notice--info", "notice--warn", "notice--ok", "notice--error"];
  var grid = $("galGrid");
  var loadingEl = $("galLoading");
  var stateEl = $("galState");
  var stateK = $("galStateK");
  var stateTitle = $("galStateTitle");
  var stateText = $("galStateText");
  var retryBtn = $("galRetry");
  var catBtns = $("catChips");
  var galCount = $("galCount");
  var sortSelect = $("galSortSelect");
  var clearFilters = $("clearFilters");
  var pgNow = $("pgNow");
  var pgPages = $("pgPages");
  var pgSize = $("pgSize");
  var pgTotal = $("pgTotal");
  var pgPrev = $("pgPrev");
  var pgNext = $("pgNext");
  var slotMap = $("slotMap");
  var occCount = $("occCount");
  var emptyCount = $("emptyCount");
  var spTag = $("spTag");
  var recentList = $("recentList");
  var selNo = $("selNo");
  var selName = $("selName");
  var selMeta = $("selMeta");
  var selSt = $("selSt");
  var btnEditSel = $("btnEditSel");
  var btnToggleSel = $("btnToggleSel");
  var btnDelSel = $("btnDelSel");
  var editDlg = $("editDlg");
  var editForm = $("editForm");
  var editDlgTab = $("editDlgTab");
  var editDlgTitle = $("editDlgTitle");
  var editMode = $("editMode");
  var editErr = $("editErr");
  var editSubmit = $("editSubmit");
  var editCancel = $("editCancel");
  var editPreview = $("editPreview");
  var editPreviewImg = $("editPreviewImg");
  var editPreviewText = $("editPreviewText");
  var delDlg = $("delDlg");
  var delDlgText = $("delDlgText");
  var delCancel = $("delCancel");
  var delOk = $("delOk");

  /* ---------------- 页面状态 ---------------- */
  var state = {
    items: [],
    stats: null,
    total: 0,
    limit: 20,
    page: 1,
    pages: 1,
    filter: ALL_CAT,
    sort: "slot",
    selectedId: null,
    locked: false,
    loading: false,
    saving: false,
    editing: null,
    pendingDelete: null,
    // 当前编辑表单里的图片尺寸档位（新建 / 老数据默认 720）
    mediaSize: DEFAULT_MEDIA_SIZE
  };

  var toastTimer = null;
  function toast(text) {
    toastEl.textContent = text;
    toastEl.classList.add("is-on");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove("is-on"); }, 3200);
  }

  /* ---------------- 令牌 / 授权 ---------------- */
  function tokenValue() { return (readStore(TOKEN_KEY) || "").trim(); }
  function isAccessAuth() {
    return !!(document.body && document.body.getAttribute("data-auth-mode") === "access");
  }
  function hasAuth() { return isAccessAuth() || !!tokenValue(); }
  function setNoticeTone(tone) {
    each(NOTICE_TONES, function (name) { authBanner.classList.remove(name); });
    authBanner.classList.add("notice--" + tone);
  }
  function showAuth(tone, title, text) {
    authBanner.hidden = false;
    setNoticeTone(tone);
    authK.textContent = tone === "error" ? "ERR" : tone === "warn" ? "WARN" : "INFO";
    authTitle.textContent = title;
    authText.textContent = text;
    authToken.hidden = true;
  }
  function hideAuth() { authBanner.hidden = true; authToken.hidden = true; }

  function request(method, url, body) {
    var headers = { accept: "application/json" };
    var token = tokenValue();
    if (token) headers["x-admin-token"] = token;
    var init = { method: method, headers: headers, credentials: "same-origin", cache: "no-store" };
    if (body !== undefined) {
      headers["content-type"] = "application/json";
      init.body = JSON.stringify(body);
    }
    return fetch(url, init);
  }
  function readJson(res) { return res.json().catch(function () { return {}; }); }

  function authFailed() {
    state.locked = true;
    setLoading(false);
    grid.replaceChildren();
    showAuth("error", T("admin.auth.invalidTitle"), T("admin.auth.invalidText"));
    authToken.hidden = false;
    showState("LOCK", T("admin.auth.invalidTitle"), T("admin.auth.invalidText"), true);
    toast(T("admin.auth.invalidTitle"));
  }
  function adminMissing() {
    state.locked = true;
    setLoading(false);
    grid.replaceChildren();
    showAuth("warn", T("admin.auth.readOnlyTitle"), T("admin.auth.readOnlyText"));
    showState("LOCK", T("admin.auth.readOnlyTitle"), T("admin.gallery.readOnlyLock"), true);
    toast(T("admin.auth.readOnlyTitle"));
  }

  /* ---------------- 展示工具 ---------------- */
  function mediaUrl(key) {
    if (!key) return "";
    return MEDIA_PREFIX + String(key).replace(/^\/+/, "");
  }

  /** 站内图片低清预览地址；外链 / 空值由 MyonImage 原样返回。 */
  function previewSrc(src, width) {
    var image = window.MyonImage;
    return image && typeof image.preview === "function"
      ? image.preview(src, width)
      : src;
  }

  /** 内容图按尺寸档位取转换地址（orig 时带 size=orig）。 */
  function contentSrc(src, size) {
    var image = window.MyonImage;
    return image && typeof image.content === "function"
      ? image.content(src, size || DEFAULT_MEDIA_SIZE)
      : src;
  }

  /** 尺寸档位文案：「长边 720px」/「原图」。 */
  function sizeText(size) {
    var image = window.MyonImage;
    if (image && typeof image.describe === "function") return image.describe(size);
    return String(size) === "orig" ? T("common.image.orig") : T("common.image.edgePx", { size: size });
  }

  /** 从表单里的媒体地址反推媒体库 key（兼容站内路径 / 旧 /assets/ / 纯 key）。 */
  function mediaKeyOf(value) {
    var raw = String(value || "").trim();
    if (!raw || /^(https?:)?\/\//.test(raw)) return "";
    var base = MEDIA_BASE || "/media/";
    if (raw.indexOf(base) === 0) return raw.slice(base.length);
    if (raw.indexOf("/assets/") === 0) return raw.slice("/assets/".length);
    if (raw.indexOf("/media/") === 0) return raw.slice("/media/".length);
    return raw.replace(/^\/+/, "");
  }

  /** 表单里的尺寸文案：跟着 state.mediaSize 走。 */
  function paintMediaSizeText() {
    var label = $("fMediaSize");
    if (!label) return;
    var size = state.mediaSize || DEFAULT_MEDIA_SIZE;
    label.textContent = sizeText(size);
    label.title = T("admin.gallery.mediaSizeTitle", { size: sizeText(size) });
  }
  function formatDate(value) {
    return value ? String(value).slice(0, 10).replace(/-/g, ".") : "—";
  }
  function metaLine(item) {
    return [
      item.category,
      item.era,
      T("admin.gallery.slotPosition", { position: item.position }),
      T("admin.gallery.acquiredAt", { date: formatDate(item.createdAt) })
    ]
      .filter(Boolean)
      .join(" · ");
  }
  function findItem(id) {
    for (var i = 0; i < state.items.length; i++) {
      if (state.items[i].id === id) return state.items[i];
    }
    return null;
  }
  function findCard(id) {
    var cards = grid.querySelectorAll(".g-card");
    for (var i = 0; i < cards.length; i++) {
      if (cards[i].getAttribute("data-id") === id) return cards[i];
    }
    return null;
  }
  function defaultCategory() {
    if (state.items.length) return state.items[0].category;
    if (state.stats && state.stats.gallery && state.stats.gallery.categories.length) {
      return state.stats.gallery.categories[0].name;
    }
    return T("admin.gallery.defaultCategory");
  }
  function categoryNames() {
    var names = [];
    state.items.forEach(function (item) {
      if (names.indexOf(item.category) < 0) names.push(item.category);
    });
    if (state.stats && state.stats.gallery && state.stats.gallery.categories) {
      state.stats.gallery.categories.forEach(function (cat) {
        if (names.indexOf(cat.name) < 0) names.push(cat.name);
      });
    }
    return names;
  }

  /* ---------------- 页头 / 分页 ---------------- */
  function displayedCount() {
    if (state.stats && state.stats.gallery && typeof state.stats.gallery.displayed === "number") {
      return state.stats.gallery.displayed;
    }
    var n = 0;
    state.items.forEach(function (item) { if (item.displayed) n++; });
    return n;
  }
  function paintHeader() {
    var gallery = state.stats && state.stats.gallery ? state.stats.gallery : null;
    var total = gallery && typeof gallery.total === "number" ? gallery.total : state.total;
    var shown = displayedCount();
    $("gTotal").textContent = String(total);
    $("gShown").textContent = String(shown);
    pgNow.textContent = String(state.page);
    pgPages.textContent = String(state.pages);
    pgSize.textContent = String(state.limit);
    pgTotal.textContent = String(total);
    pgPrev.disabled = state.loading || state.page <= 1;
    pgNext.disabled = state.loading || state.page >= state.pages;
    if ($("railGallery")) $("railGallery").textContent = String(total);
  }

  /* ---------------- 空 / 错误 / 加载态 ---------------- */
  function showState(kind, title, text, retry) {
    stateEl.hidden = false;
    stateK.textContent = kind;
    stateTitle.textContent = title;
    stateText.textContent = text;
    retryBtn.hidden = !retry;
  }
  function hideState() { stateEl.hidden = true; }
  function setLoading(on) {
    state.loading = on;
    loadingEl.hidden = !on;
    grid.setAttribute("aria-busy", on ? "true" : "false");
    if (on) {
      grid.replaceChildren();
      hideState();
    }
    paintHeader();
  }

  /* ---------------- 分类筛选 ---------------- */
  function visibleItems() {
    var list = state.items.filter(function (item) {
      return state.filter === ALL_CAT || item.category === state.filter;
    });
    if (state.sort === "name") {
      list.sort(function (a, b) { return a.name.localeCompare(b.name, "zh-Hans-CN"); });
    } else if (state.sort === "new") {
      list.sort(function (a, b) { return String(b.createdAt).localeCompare(String(a.createdAt)); });
    } else {
      list.sort(function (a, b) {
        return a.position - b.position || String(a.no).localeCompare(String(b.no));
      });
    }
    return list;
  }

  function catButton(name, count, on) {
    var btn = el("button", "chip" + (on ? " is-on" : ""));
    btn.type = "button";
    btn.setAttribute("data-cat", name);
    btn.setAttribute("aria-pressed", on ? "true" : "false");
    btn.appendChild(document.createTextNode(name + " "));
    btn.appendChild(el("b", "", count));
    return btn;
  }
  function renderCats() {
    catBtns.replaceChildren();
    var counts = {};
    state.items.forEach(function (item) {
      counts[item.category] = (counts[item.category] || 0) + 1;
    });
    var names = Object.keys(counts);
    if (state.filter !== ALL_CAT && names.indexOf(state.filter) < 0) state.filter = ALL_CAT;
    catBtns.appendChild(catButton(ALL_CAT, state.items.length, state.filter === ALL_CAT));
    names.forEach(function (name) {
      catBtns.appendChild(catButton(name, counts[name], state.filter === name));
    });
    galCount.textContent = T("admin.gallery.shownCount", { count: visibleItems().length });
  }

  /* ---------------- 藏品卡片 ---------------- */
  function itemCard(item) {
    var card = el("article", "g-card" + (item.displayed ? "" : " is-off") + (item.id === state.selectedId ? " is-sel" : ""));
    card.setAttribute("data-id", item.id);
    card.setAttribute("data-cat", item.category);
    card.setAttribute("data-no", item.no);
    card.setAttribute("data-name", item.name);
    card.setAttribute("data-slot", String(item.position));
    card.setAttribute("data-status", item.displayed ? "on" : "off");
    card.setAttribute("tabindex", "0");
    card.setAttribute("role", "group");
    card.setAttribute("aria-label", item.no + " " + item.name);

    var thumb = el("div", "g-thumb");
    if (item.mediaKey) {
      var img = el("img");
      img.alt = item.name;
      img.loading = "lazy";
      // 列表缩略图走低清预览（长边 480px），不拉原图。
      img.src = previewSrc(mediaUrl(item.mediaKey), 480);
      img.addEventListener("error", function () {
        img.hidden = true;
        if (!thumb.querySelector(".g-nofig")) thumb.appendChild(noFig());
      });
      thumb.appendChild(img);
    } else {
      thumb.appendChild(noFig());
    }
    if (item.position > 0) thumb.appendChild(el("span", "g-slot", String(item.position)));

    var info = el("div", "g-info");
    var row = el("div", "g-row");
    row.appendChild(el("span", "", item.no));
    var status = el("span", "g-st");
    status.appendChild(el("i"));
    status.appendChild(
      document.createTextNode(
        item.displayed ? T("admin.gallery.statusOnline") : T("admin.gallery.statusOffline")
      )
    );
    row.appendChild(status);
    info.appendChild(row);
    info.appendChild(el("h3", "g-name", item.name));
    info.appendChild(el("p", "g-meta", metaLine(item)));

    var acts = el("div", "g-acts");
    acts.appendChild(actBtn("edit", T("common.actions.edit")));
    acts.appendChild(
      actBtn("toggle", item.displayed ? T("admin.gallery.btnOffline") : T("admin.gallery.btnOnline"))
    );
    acts.appendChild(actBtn("del", T("common.actions.delete")));
    info.appendChild(acts);

    card.appendChild(thumb);
    card.appendChild(info);
    return card;
  }
  function noFig() {
    var box = el("div", "g-nofig");
    box.appendChild(el("b", "", T("admin.gallery.noImage")));
    box.appendChild(el("span", "", "NO IMAGE"));
    return box;
  }
  function actBtn(act, label) {
    var btn = el("button", "g-act", label);
    btn.type = "button";
    btn.setAttribute("data-act", act);
    return btn;
  }

  function renderGrid() {
    grid.replaceChildren();
    var list = visibleItems();
    list.forEach(function (item) { grid.appendChild(itemCard(item)); });
    grid.setAttribute("aria-busy", state.loading ? "true" : "false");
    if (state.loading) return;

    if (!findItem(state.selectedId) || list.indexOf(findItem(state.selectedId)) < 0) {
      state.selectedId = list.length ? list[0].id : null;
    }
    paintSelection();
    renderSlots();
    // 没连上后台时保留 LOCK 提示，不要被“展柜还空着”覆盖。
    if (state.locked) return;
    if (state.total === 0) {
      showState("EMPTY", T("admin.gallery.emptyTitle"), T("admin.gallery.emptyText"), false);
    } else if (list.length === 0) {
      showState("FILTER", T("admin.gallery.emptyCategory"), T("admin.gallery.emptyCategoryHint"), false);
    } else {
      hideState();
    }
  }

  /* ---------------- 选中详情 ---------------- */
  function paintSelection() {
    var item = findItem(state.selectedId);
    each(grid.querySelectorAll(".g-card"), function (card) {
      card.classList.toggle("is-sel", card.getAttribute("data-id") === state.selectedId);
    });
    if (!item) {
      selNo.textContent = "—";
      selName.textContent = T("admin.gallery.selectedNone");
      selMeta.textContent = T("admin.gallery.selectedHint");
      selSt.innerHTML = '<i aria-hidden="true"></i>—';
      btnEditSel.disabled = true;
      btnToggleSel.disabled = true;
      btnDelSel.disabled = true;
      btnToggleSel.textContent = T("admin.gallery.btnOnline");
      return;
    }
    selNo.textContent = item.no;
    selName.textContent = item.name;
    selMeta.textContent = metaLine(item);
    selSt.innerHTML =
      '<i aria-hidden="true"></i>' +
      (item.displayed ? T("admin.gallery.statusOnline") : T("admin.gallery.statusOffline"));
    btnEditSel.disabled = false;
    btnToggleSel.disabled = false;
    btnDelSel.disabled = false;
    btnToggleSel.textContent = item.displayed
      ? T("admin.gallery.btnOffline")
      : T("admin.gallery.btnOnline");
  }
  function selectItem(id, scroll) {
    state.selectedId = id;
    paintSelection();
    renderSlots();
    if (scroll) {
      var card = findCard(id);
      if (card) card.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }

  /* ---------------- 柜位图 / 最近入藏 ---------------- */
  function renderSlots() {
    slotMap.replaceChildren();
    var selected = findItem(state.selectedId);
    var occupied = 0;
    for (var n = 1; n <= 9; n++) {
      var found = null;
      for (var i = 0; i < state.items.length; i++) {
        if (state.items[i].position === n) { found = state.items[i]; break; }
      }
      var classes = "slot";
      if (found) classes += " is-occ";
      if (found && selected && selected.id === found.id) classes += " is-focus";
      var btn = el("button", classes);
      btn.type = "button";
      btn.setAttribute("data-slot", String(n));
      btn.appendChild(el("span", "no", n));
      btn.appendChild(el("span", "nm", found ? found.no : T("admin.gallery.slotEmptyShort")));
      slotMap.appendChild(btn);
      if (found) occupied++;
    }
    occCount.textContent = String(occupied);
    emptyCount.textContent = String(9 - occupied);
    spTag.textContent = T("admin.gallery.slotRangeTag");
  }

  function renderRecent() {
    recentList.replaceChildren();
    var list = state.items.toSorted(function (a, b) {
      return String(b.createdAt).localeCompare(String(a.createdAt));
    }).slice(0, 3);
    if (!list.length) {
      recentList.appendChild(el("p", "empty empty--inline", T("admin.gallery.recentEmpty")));
      return;
    }
    list.forEach(function (item) {
      var row = el("button", "recent-row");
      row.type = "button";
      row.setAttribute("data-id", item.id);
      row.appendChild(el("span", "", item.no));
      row.appendChild(el("span", "rn-name", item.name));
      row.appendChild(el("span", "rn-date", formatDate(item.createdAt)));
      recentList.appendChild(row);
    });
  }

  /* ---------------- 读取数据 ---------------- */
  function renderAll() {
    paintHeader();
    renderCats();
    renderGrid();
    renderSlots();
    renderRecent();
  }

  function loadStats() {
    if (!STATS_API) return;
    fetch(STATS_API, { headers: { accept: "application/json" }, cache: "no-store" })
      .then(function (res) { return res.ok ? res.json() : null; })
      .then(function (body) {
        if (body && body.gallery) state.stats = body;
        paintHeader();
        renderCatOptions();
      })
      .catch(function () {});
  }

  function loadData() {
    if (!hasAuth()) {
      state.locked = true;
      setLoading(false);
      state.items = [];
      state.total = 0;
      state.pages = 1;
      state.selectedId = null;
      grid.replaceChildren();
      showAuth("info", T("admin.auth.notConnectedTitle"), T("admin.auth.notConnectedText"));
      authToken.hidden = false;
      showState("LOCK", T("admin.gallery.needTokenTitle"), T("admin.gallery.needTokenText"), false);
      renderAll();
      return;
    }

    setLoading(true);
    hideAuth();
    var offset = (state.page - 1) * state.limit;
    var url = API + "?limit=" + state.limit + "&offset=" + offset;

    request("GET", url)
      .then(function (res) {
        return readJson(res).then(function (body) { return { res: res, body: body }; });
      })
      .then(function (result) {
        var res = result.res;
        var body = result.body;
        if (res.status === 401) { authFailed(); return; }
        if (res.status === 503) { adminMissing(); return; }
        if (!res.ok) throw new Error("HTTP " + res.status);
        if (!body || !Array.isArray(body.items)) throw new Error(T("admin.auth.missingItems"));
        state.items = body.items;
        state.total = typeof body.total === "number" ? body.total : body.items.length;
        state.limit = typeof body.limit === "number" ? body.limit : state.limit;
        state.pages = Math.max(1, Math.ceil(state.total / state.limit));
        if (state.page > state.pages) {
          state.page = state.pages;
          loadData();
          return;
        }
        state.locked = false;
        setLoading(false);
        renderAll();
        loadStats();
      })
      .catch(function (err) {
        setLoading(false);
        grid.replaceChildren();
        showState(
          "ERR",
          T("admin.gallery.loadFail"),
          T("admin.gallery.loadFailDetail", {
            reason: err && err.message ? err.message : T("admin.auth.networkError")
          }),
          true
        );
        toast(T("admin.gallery.loadFailToast"));
      });
  }

  /* ---------------- 弹层：新增 / 编辑 ---------------- */
  var catCombo = null;

  function renderCatOptions() {
    if (catCombo) catCombo.refresh();
  }

  function initCatCombo() {
    if (!window.MyonCombo) return;
    catCombo = window.MyonCombo.attach({
      input: $("fCat"),
      list: $("catList"),
      toggle: $("fCatToggle"),
      getOptions: categoryNames
    });
  }

  function hideFormError() {
    editErr.hidden = true;
    each(document.querySelectorAll(".gfld.is-invalid"), function (fld) {
      fld.classList.remove("is-invalid");
    });
  }
  function showFormError(message, fieldId) {
    editErr.textContent = message;
    editErr.hidden = false;
    if (fieldId && $(fieldId)) {
      var fld = $(fieldId).closest(".gfld");
      if (fld) fld.classList.add("is-invalid");
      $(fieldId).focus();
    }
  }

  function updatePreview() {
    var key = $("fMedia").value.trim();
    paintMediaSizeText();
    if (!key) {
      editPreview.hidden = true;
      return;
    }
    var size = state.mediaSize || DEFAULT_MEDIA_SIZE;
    // 预览地址与前台展柜一致：按 mediaSize 取转换图（orig 时带 size=orig）。
    var src = contentSrc(mediaUrl(key), size);
    editPreview.hidden = false;
    editPreviewText.textContent = sizeText(size);
    editPreviewImg.hidden = false;
    editPreviewImg.onload = function () { editPreviewImg.hidden = false; };
    editPreviewImg.onerror = function () {
      editPreviewImg.hidden = true;
      editPreviewText.textContent = T("admin.gallery.previewFailed");
    };
    editPreviewImg.src = src;
  }

  /** 打开共享媒体选择器：回填媒体 key 与尺寸档位，再刷新预览。 */
  function openMediaPicker() {
    var picker = window.MyonMediaPicker;
    if (!picker || typeof picker.open !== "function") {
      toast(T("admin.auth.pickerNotLoaded"));
      return;
    }
    picker.open({
      mode: "pick",
      api: MEDIA_API,
      gifApi: GIF_API,
      base: MEDIA_BASE,
      // 展柜入口：上传默认归入「展柜」分类（cat_gallery）
      categoryId: "cat_gallery",
      sizes: IMAGE_SIZES,
      defaultSize: DEFAULT_MEDIA_SIZE,
      size: state.mediaSize || DEFAULT_MEDIA_SIZE,
      selectedKey: mediaKeyOf($("fMedia").value),
      onPick: function (item, size) {
        if (!item || !item.key) return;
        if (size) state.mediaSize = size;
        $("fMedia").value = item.key;
        updatePreview();
        toast(T("admin.gallery.toastPickedMedia", { size: sizeText(state.mediaSize) }));
      }
    });
  }

  function openEditor(item) {
    state.editing = item || null;
    state.saving = false;
    if (catCombo) catCombo.close();
    editDlgTab.textContent = item ? "EDIT" : "NEW";
    editDlgTitle.textContent = item ? T("admin.gallery.dlgTitleEdit") : T("admin.gallery.dlgTitleNew");
    editMode.textContent = "";
    $("fNo").value = item ? item.no : "";
    $("fName").value = item ? item.name : "";
    $("fCat").value = item ? item.category : defaultCategory();
    $("fEra").value = item && item.era ? item.era : "";
    $("fPos").value = String(item ? item.position : 0);
    $("fMedia").value = item && item.mediaKey ? item.mediaKey : "";
    // 编辑回填尺寸档位；老数据没有 mediaSize 时按默认 720。
    state.mediaSize = item && item.mediaSize ? item.mediaSize : DEFAULT_MEDIA_SIZE;
    $("fNote").value = item && item.note ? item.note : "";
    $("fDisplayed").checked = item ? !!item.displayed : false;
    hideFormError();
    renderCatOptions();
    updatePreview();
    editSubmit.disabled = false;
    editSubmit.textContent = T("common.actions.save");
    if (typeof editDlg.showModal === "function") editDlg.showModal();
    $("fNo").focus();
  }
  function closeEditor() {
    state.editing = null;
    if (catCombo) catCombo.close();
    if (typeof editDlg.close === "function") editDlg.close();
  }

  function readForm() {
    var position = parseInt($("fPos").value, 10);
    if (isNaN(position)) position = 0;
    var mediaKey = $("fMedia").value.trim() || null;
    return {
      no: $("fNo").value.trim(),
      name: $("fName").value.trim(),
      category: $("fCat").value.trim(),
      era: $("fEra").value.trim() || null,
      note: $("fNote").value.trim() || null,
      mediaKey: mediaKey,
      // 没填媒体 key 时不写尺寸，避免给空图位留一个无意义的档位。
      mediaSize: mediaKey ? state.mediaSize || DEFAULT_MEDIA_SIZE : null,
      displayed: $("fDisplayed").checked,
      position: position
    };
  }
  function validateForm(data) {
    if (!data.no) return { message: T("admin.gallery.errNoRequired"), field: "fNo" };
    if (!data.name) return { message: T("admin.gallery.errNameRequired"), field: "fName" };
    if (!data.category) return { message: T("admin.gallery.errCatRequired"), field: "fCat" };
    if (data.position < 0 || data.position > 9999) {
      return { message: T("admin.gallery.errPosRange"), field: "fPos" };
    }
    return null;
  }

  var FIELD_BY_PATH = {
    no: "fNo",
    name: "fName",
    category: "fCat",
    era: "fEra",
    note: "fNote",
    mediaKey: "fMedia",
    position: "fPos"
  };
  function issueText(body) {
    if (body && body.issues && body.issues.length) {
      return body.issues.map(function (issue) {
        return (issue.path ? issue.path + "：" : "") + issue.message;
      }).join("；");
    }
    return "";
  }
  function issueField(body) {
    var first = body && body.issues && body.issues[0];
    return first && FIELD_BY_PATH[first.path] ? FIELD_BY_PATH[first.path] : null;
  }

  function submitEditor(event) {
    event.preventDefault();
    if (state.saving) return;
    var data = readForm();
    var bad = validateForm(data);
    if (bad) {
      showFormError(bad.message, bad.field);
      return;
    }
    hideFormError();
    state.saving = true;
    editSubmit.disabled = true;
    editSubmit.textContent = T("common.actions.saving");

    var editing = state.editing;
    var method = editing ? "PATCH" : "POST";
    var url = editing ? API + "/" + encodeURIComponent(editing.id) : API;

    request(method, url, data)
      .then(function (res) {
        return readJson(res).then(function (body) {
          return { status: res.status, ok: res.ok, body: body };
        });
      })
      .then(function (result) {
        if (result.status === 401) { closeEditor(); authFailed(); return; }
        if (result.status === 503) { closeEditor(); adminMissing(); return; }
        if (result.status === 409) {
          showFormError(T("admin.gallery.errNoTaken"), "fNo");
          return;
        }
        if (result.status === 400) {
          showFormError(
            issueText(result.body) || T("admin.gallery.errInvalidFields"),
            issueField(result.body)
          );
          return;
        }
        if (!result.ok) throw new Error("HTTP " + result.status);
        var item = result.body && result.body.item ? result.body.item : null;
        if (editing) {
          toast(T("admin.gallery.toastSaved", { no: data.no }));
          if (item) state.selectedId = item.id;
        } else {
          toast(
            T(data.displayed ? "admin.gallery.toastAddedOnline" : "admin.gallery.toastAddedOffline", {
              no: data.no
            })
          );
          state.page = 1;
          state.filter = ALL_CAT;
          if (item) state.selectedId = item.id;
        }
        closeEditor();
        loadData();
      })
      .catch(function (err) {
        showFormError(
          T("admin.gallery.errSavePrefix", {
            reason: err && err.message ? err.message : T("admin.auth.networkError")
          })
        );
        toast(T("admin.gallery.errSaveToast"));
      })
      .then(function () {
        state.saving = false;
        editSubmit.disabled = false;
        editSubmit.textContent = T("common.actions.save");
      });
  }

  /* ---------------- 上下架 / 删除 ---------------- */
  function toggleItem(item) {
    if (!item) return;
    var next = !item.displayed;
    request("PATCH", API + "/" + encodeURIComponent(item.id), { displayed: next })
      .then(function (res) {
        return readJson(res).then(function (body) {
          return { status: res.status, ok: res.ok, body: body };
        });
      })
      .then(function (result) {
        if (result.status === 401) { authFailed(); return; }
        if (result.status === 503) { adminMissing(); return; }
        if (!result.ok) throw new Error("HTTP " + result.status);
        item.displayed = result.body && result.body.item ? !!result.body.item.displayed : next;
        renderAll();
        toast(item.displayed ? T("admin.gallery.toastOnline") : T("admin.gallery.toastOffline"));
      })
      .catch(function () { toast(T("admin.gallery.toastOpFail")); });
  }

  function askDelete(item) {
    if (!item) return;
    state.pendingDelete = item;
    delDlgText.textContent = T("admin.gallery.delConfirmText", { no: item.no, name: item.name });
    if (typeof delDlg.showModal === "function") delDlg.showModal();
  }
  function confirmDelete() {
    var item = state.pendingDelete;
    state.pendingDelete = null;
    if (typeof delDlg.close === "function") delDlg.close();
    if (!item) return;
    request("DELETE", API + "/" + encodeURIComponent(item.id))
      .then(function (res) {
        return readJson(res).then(function (body) {
          return { status: res.status, ok: res.ok, body: body };
        });
      })
      .then(function (result) {
        if (result.status === 401) { authFailed(); return; }
        if (result.status === 503) { adminMissing(); return; }
        if (!result.ok && result.status !== 404) throw new Error("HTTP " + result.status);
        toast(T("admin.gallery.toastDeleted", { no: item.no }));
        if (state.selectedId === item.id) state.selectedId = null;
        if (state.items.length === 1 && state.page > 1) state.page -= 1;
        loadData();
      })
      .catch(function () { toast(T("admin.gallery.errDeleteToast")); });
  }

  /* ---------------- 事件绑定 ---------------- */
  grid.addEventListener("click", function (event) {
    var act = event.target.closest(".g-act");
    if (act) {
      var card = act.closest(".g-card");
      var item = card ? findItem(card.getAttribute("data-id")) : null;
      var type = act.getAttribute("data-act");
      if (type === "edit") openEditor(item);
      else if (type === "toggle") toggleItem(item);
      else if (type === "del") askDelete(item);
      return;
    }
    var target = event.target.closest(".g-card");
    if (target) selectItem(target.getAttribute("data-id"), false);
  });
  grid.addEventListener("keydown", function (event) {
    if (event.key !== "Enter" && event.key !== " ") return;
    var card = event.target.closest(".g-card");
    if (!card || event.target.closest(".g-act")) return;
    event.preventDefault();
    selectItem(card.getAttribute("data-id"), false);
  });

  catBtns.addEventListener("click", function (event) {
    var btn = event.target.closest(".chip");
    if (!btn) return;
    state.filter = btn.getAttribute("data-cat");
    renderCats();
    renderGrid();
  });

  sortSelect.addEventListener("change", function () {
    state.sort = sortSelect.value;
    renderGrid();
  });

  clearFilters.addEventListener("click", function () {
    state.filter = ALL_CAT;
    state.sort = "slot";
    sortSelect.value = "slot";
    renderCats();
    renderGrid();
  });

  pgPrev.addEventListener("click", function () {
    if (state.loading || state.page <= 1) return;
    state.page -= 1;
    loadData();
  });
  pgNext.addEventListener("click", function () {
    if (state.loading || state.page >= state.pages) return;
    state.page += 1;
    loadData();
  });

  slotMap.addEventListener("click", function (event) {
    var btn = event.target.closest(".slot");
    if (!btn) return;
    var slot = parseInt(btn.getAttribute("data-slot"), 10);
    var found = null;
    for (var i = 0; i < state.items.length; i++) {
      if (state.items[i].position === slot) { found = state.items[i]; break; }
    }
    if (found) selectItem(found.id, true);
    else toast(T("admin.gallery.toastSlotEmpty", { slot: slot }));
  });

  recentList.addEventListener("click", function (event) {
    var row = event.target.closest(".recent-row");
    if (row) selectItem(row.getAttribute("data-id"), true);
  });

  $("btnAdd").addEventListener("click", function () { openEditor(null); });
  btnEditSel.addEventListener("click", function () { openEditor(findItem(state.selectedId)); });
  btnToggleSel.addEventListener("click", function () { toggleItem(findItem(state.selectedId)); });
  btnDelSel.addEventListener("click", function () { askDelete(findItem(state.selectedId)); });

  retryBtn.addEventListener("click", function () { loadData(); });

  editForm.addEventListener("submit", submitEditor);
  editCancel.addEventListener("click", closeEditor);
  $("fMedia").addEventListener("input", updatePreview);
  $("fMediaPick").addEventListener("click", openMediaPicker);
  editDlg.addEventListener("close", function () { state.editing = null; });

  delCancel.addEventListener("click", function () {
    state.pendingDelete = null;
    if (typeof delDlg.close === "function") delDlg.close();
  });
  delOk.addEventListener("click", confirmDelete);

  /* ---------------- 初始化 ---------------- */
  sortSelect.value = state.sort;
  initCatCombo();
  renderCatOptions();
  renderSlots();
  paintHeader();
  renderRecent();
  loadData();
})();
