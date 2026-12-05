(function () {
  "use strict";

  /* ==========================================================================
     后台 · 文章台账：真实接口数据
     - GET    /api/v1/admin/posts?limit=20&offset=N   服务端分页（URL 用 ?page=N）
     - POST   /api/v1/admin/posts                     新建
     - PATCH  /api/v1/admin/posts/:id                 编辑 / 发布 / 转草稿
     - DELETE /api/v1/admin/posts/:id                 删除
     令牌存在 localStorage['myon-admin-token']，请求时放 x-admin-token。
     列表用接口分页；筛选与搜索只作用于当前页（页面上有说明）。
     ========================================================================== */

  function T(key, params) {
    return window.MyonI18n ? window.MyonI18n.t(key, params) : key;
  }

  var TOKEN_KEY = "myon-admin-token";
  var PAGE_SIZE = 20;
  var STATUS_LABEL = {
    published: T("admin.articles.status.published"),
    draft: T("admin.articles.status.draft"),
    archived: T("admin.articles.status.archived")
  };
  var FIELD_IDS = {
    title: "fTitle",
    slug: "fSlug",
    category: "fCategory",
    status: "fStatus",
    excerpt: "fExcerpt",
    bodyMd: "fBody"
  };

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
  function fmtNumber(n) {
    return Number(n || 0).toLocaleString("en-US");
  }
  function fmtUpdated(value) {
    if (!value) return "—";
    var d = new Date(value);
    if (isNaN(d.getTime())) return String(value).slice(0, 16).replace("T", " ");
    return pad2(d.getMonth() + 1) + "." + pad2(d.getDate()) + " " + pad2(d.getHours()) + ":" + pad2(d.getMinutes());
  }
  function charCount(markdown) {
    return String(markdown || "").replace(/\s/g, "").length;
  }
  function readingMinutes(post) {
    var minutes = post && post.readingMinutes;
    if (typeof minutes === "number" && minutes > 0) return minutes;
    return Math.max(1, Math.ceil(charCount(post && post.bodyMd) / 400));
  }
  function statusLabel(status) {
    return STATUS_LABEL[status] || status || "—";
  }
  function isPublished(post) {
    return post && post.status === "published";
  }

  /* ---------------- 页面元素 ---------------- */
  var pageEl = document.querySelector(".page[data-api]");
  var API_URL = pageEl ? pageEl.getAttribute("data-api") || "" : "";
  var STATS_URL = pageEl ? pageEl.getAttribute("data-api-stats") || "" : "";

  // 正文编辑器的图片按钮复用共享媒体选择器（只把服务端渲染的地址透传给共享组件）。
  // 尺寸档位来自 @myon/shared 的 mediaImageSizes（页面用 data-image-sizes 渲染成 JSON）。
  var IMAGE_SIZES = (function () {
    var raw = pageEl ? pageEl.getAttribute("data-image-sizes") : "";
    var image = window.MyonImage;
    if (image && typeof image.parseSizes === "function") return image.parseSizes(raw);
    try {
      var parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch (error) {
      return [];
    }
  })();

  var MEDIA_CONFIG = {
    api: pageEl ? pageEl.getAttribute("data-api-media") || "" : "",
    gifApi: pageEl ? pageEl.getAttribute("data-gif-api") || "" : "",
    base: pageEl ? pageEl.getAttribute("data-media-base") || "" : "",
    // 文章正文图片默认归入「文章」分类（D1 预置分类 id）
    categoryId: "cat_posts",
    sizes: IMAGE_SIZES,
    // 文章正文的默认档位：与 @myon/shared 的 defaultMediaImageSize 一致。
    defaultSize: "720"
  };

  var rowsEl = $("rows");
  var tblWrap = $("tblWrap");
  var listState = $("listState");
  var emptyEl = $("empty");
  var emptyText = $("emptyText");
  var emptyBtn = $("emptyBtn");
  var pager = $("pager");
  var pgNow = $("pgNow");
  var pgCount = $("pgCount");
  var pgTotal = $("pgTotal");
  var pgNums = $("pgNums");
  var pgPrev = $("pgPrev");
  var pgNext = $("pgNext");

  var sumAll = $("sumAll");
  var sumUpdated = $("sumUpdated");
  var fbCount = $("fbCount");

  var qInput = $("q");
  var catSel = $("catSel");
  var sortSel = $("sortSel");
  var clearFilters = $("clearFilters");
  var tabs = Array.prototype.slice.call(document.querySelectorAll(".filterbar .chip"));

  var banner = $("listBanner");
  var bannerK = $("bannerK");
  var bannerTitle = $("bannerTitle");
  var bannerText = $("bannerText");
  var bannerIssues = $("bannerIssues");
  var bannerTokenBtn = $("bannerToken");
  var bannerRetry = $("bannerRetry");
  var NOTICE_TONES = ["notice--info", "notice--warn", "notice--ok", "notice--error"];

  var toastEl = $("toast");
  var btnNew = $("btnNew");
  var btnImport = $("btnImport");
  var btnExport = $("btnExport");
  var mdInput = $("mdInput");

  var postDlg = $("postDlg");
  var postForm = $("postForm");
  var postDlgNo = $("postDlgNo");
  var postDlgTitle = $("postDlgTitle");
  var postDlgState = $("postDlgState");
  var formBanner = $("formBanner");
  var formBannerK = $("formBannerK");
  var formBannerTitle = $("formBannerTitle");
  var formBannerText = $("formBannerText");
  var formIssues = $("formIssues");
  var fTitle = $("fTitle");
  var fSlug = $("fSlug");
  var fCategory = $("fCategory");
  var categoryCombo = $("categoryCombo");
  var fCategoryToggle = $("fCategoryToggle");
  var fStatus = $("fStatus");
  var fExcerpt = $("fExcerpt");
  var fBody = $("fBody");
  var postMeta = $("postMeta");
  var formSave = $("formSave");
  var formCancel = $("formCancel");
  var catList = $("catList");

  var delDlg = $("delDlg");
  var delTarget = $("delTarget");
  var delOk = $("delOk");
  var delCancel = $("delCancel");

  /* ---------------- 状态 ---------------- */
  var state = {
    posts: [], // 当前页的文章
    total: 0,
    page: 1,
    loading: false,
    saving: false,
    editing: null,
    deleting: null,
    status: "all",
    category: "all",
    q: "",
    sort: "update"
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

  function hideBanner() {
    banner.hidden = true;
    bannerTokenBtn.hidden = true;
    bannerRetry.hidden = true;
    bannerRetry.onclick = null;
    bannerIssues.hidden = true;
  }

  function setNoticeTone(tone) {
    each(NOTICE_TONES, function (name) { banner.classList.remove(name); });
    banner.classList.add("notice--" + tone);
  }

  function showBanner(tone, title, text, issues) {
    banner.hidden = false;
    setNoticeTone(tone);
    bannerK.textContent = tone === "error" ? "ERR" : tone === "warn" ? "WARN" : "INFO";
    bannerTitle.textContent = title;
    bannerText.textContent = text || "";
    bannerText.hidden = !text;
    fillIssueList(bannerIssues, issues || []);
    bannerTokenBtn.hidden = true;
    bannerRetry.hidden = true;
    bannerRetry.onclick = null;
  }

  /** 需要令牌时，把用户引到顶栏的管理令牌弹窗。 */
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
  function apiError(status, data, message) {
    var err = new Error(message || "request_failed");
    err.status = status || 0;
    err.data = data || null;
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
    if (!API_URL) return Promise.reject(apiError(0, null, "missing_api_url"));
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

  function readPageParam() {
    try {
      var raw = new URLSearchParams(location.search).get("page");
      var page = parseInt(raw || "1", 10);
      return isNaN(page) || page < 1 ? 1 : page;
    } catch (e) {
      return 1;
    }
  }

  function writePageParam(page) {
    try {
      var url = new URL(location.href);
      if (page <= 1) url.searchParams.delete("page");
      else url.searchParams.set("page", String(page));
      history.replaceState(null, "", url.pathname + url.search + url.hash);
    } catch (e) {}
  }

  function totalPages() {
    return Math.max(1, Math.ceil(state.total / PAGE_SIZE));
  }

  /* ---------------- 加载与状态 ---------------- */
  function setLoading(on, text) {
    state.loading = on;
    listState.hidden = !on;
    if (text) listState.textContent = text;
    if (on) {
      tblWrap.hidden = true;
      emptyEl.hidden = true;
      pager.hidden = true;
      pgNums.replaceChildren();
    }
  }

  function setEmpty(text, actionLabel, fn) {
    emptyText.textContent = text;
    emptyBtn.textContent = actionLabel || T("common.actions.clearFilter");
    emptyBtn.hidden = !actionLabel;
    emptyAction = fn || null;
    emptyEl.hidden = false;
    tblWrap.hidden = true;
    pager.hidden = true;
    listState.hidden = true;
  }

  function hideEmpty() {
    emptyEl.hidden = true;
  }

  function resetCounts() {
    sumAll.textContent = "—";
    sumUpdated.textContent = "—";
    fbCount.textContent = T("admin.articles.shownDefault");
  }

  function handleNoToken() {
    state.loading = false;
    setLoading(false);
    resetCounts();
    showBanner("info", T("admin.auth.notConnectedTitle"), T("admin.auth.notConnectedText"));
    bannerToken();
    setEmpty(T("admin.auth.notConnectedEmpty"), T("admin.layout.tokenLabel"), openToken);
  }

  function handleLoadError(err) {
    state.loading = false;
    setLoading(false);
    resetCounts();
    var status = err && err.status;
    if (status === 401) {
      showBanner("error", T("admin.auth.invalidTitle"), T("admin.auth.invalidText"));
      bannerToken();
      setEmpty(T("admin.auth.invalidEmpty"), T("admin.layout.tokenLabel"), openToken);
      return;
    }
    if (status === 503) {
      showBanner("warn", T("admin.auth.readOnlyTitle"), T("admin.auth.readOnlyText"));
      setEmpty(T("admin.auth.readOnlyEmpty"), T("common.actions.retry"), function () {
        loadPage(state.page);
      });
      return;
    }
    showBanner(
      "error",
      status
        ? T("admin.articles.loadFailHttp", { status: status })
        : T("admin.articles.loadFail"),
      T("admin.auth.networkError")
    );
    bannerRetryButton(T("common.actions.retry"), function () {
      loadPage(state.page);
    });
    setEmpty(T("admin.articles.loadFailEmpty"), T("common.actions.retry"), function () {
      loadPage(state.page);
    });
  }

  function loadPage(page) {
    hideBanner();
    if (!API_URL) {
      handleLoadError(apiError(0, null, T("admin.auth.missingApiUrl")));
      return;
    }
    var token = (readStore(TOKEN_KEY) || "").trim();
    if (!token && !isAccessAuth()) {
      handleNoToken();
      return;
    }
    var target = Math.max(1, parseInt(page, 10) || 1);
    var offset = (target - 1) * PAGE_SIZE;
    setLoading(
      true,
      target > 1
        ? T("admin.articles.loadingPage", { page: target })
        : T("admin.articles.loading")
    );
    apiRequest("?limit=" + PAGE_SIZE + "&offset=" + offset)
      .then(function (result) {
        var status = result.res.status;
        if (status === 401) throw apiError(401, result.data);
        if (status === 503) throw apiError(503, result.data);
        if (!result.res.ok) throw apiError(status, result.data);
        var data = result.data || {};
        if (!Array.isArray(data.items)) throw apiError(0, data, T("admin.auth.missingItems"));
        state.posts = data.items;
        state.total = typeof data.total === "number" ? data.total : data.items.length;
        state.page = target;
        if (state.posts.length === 0 && state.total > 0 && target > 1) {
          loadPage(totalPages());
          return;
        }
        writePageParam(target);
        setLoading(false);
        renderAll();
      })
      .catch(function (err) {
        handleLoadError(err);
      });
  }

  /* ---------------- 渲染 ---------------- */
  function renderCounts() {
    var latest = "";
    each(state.posts, function (post) {
      if (post.updatedAt && post.updatedAt > latest) latest = post.updatedAt;
    });
    sumAll.textContent = String(state.total);
    sumUpdated.textContent = latest ? fmtUpdated(latest) : "—";
  }

  function renderCategoryOptions() {
    var seen = {};
    var cats = [];
    each(state.posts, function (post) {
      var cat = post.category || "";
      if (!cat || seen[cat]) return;
      seen[cat] = true;
      cats.push(cat);
    });
    cats.sort(function (a, b) {
      return a.localeCompare(b, "zh-Hans-CN");
    });
    var keep = state.category;
    catSel.replaceChildren();
    catSel.appendChild(new Option(T("admin.articles.allCategories"), "all"));
    each(cats, function (cat) {
      catSel.appendChild(new Option(cat, cat));
    });
    catSel.value = keep !== "all" && seen[keep] ? keep : "all";
    state.category = catSel.value;

    catOptionValues = mergeCategoryOptions(cats, statsCategoryValues);
    if (categoryCombo) categoryCombo.refresh();
  }

  /* ---------------- 分类组合框（共享 MyonCombo） ----------------
     候选 = 当前页文章分类 + /api/v1/stats 的全站文章分类；
     输入过滤、键盘选择、新建分类都由 public/js/combo.js 统一处理。 */
  var catOptionValues = [];
  var statsCategoryValues = [];
  var categoryCombo = null;

  function mergeCategoryOptions(base, extra) {
    var seen = {};
    var out = [];
    (base || []).concat(extra || []).forEach(function (name) {
      var value = String(name == null ? "" : name).trim();
      if (!value || seen[value]) return;
      seen[value] = true;
      out.push(value);
    });
    out.sort(function (a, b) {
      return a.localeCompare(b, "zh-Hans-CN");
    });
    return out;
  }

  function initCategoryCombo() {
    if (!window.MyonCombo || !fCategory || !catList) return;
    categoryCombo = window.MyonCombo.attach({
      input: fCategory,
      list: catList,
      toggle: fCategoryToggle,
      getOptions: function () {
        return catOptionValues;
      }
    });
  }

  function loadCategoryStats() {
    if (!STATS_URL) return;
    fetch(STATS_URL, {
      headers: { accept: "application/json" },
      cache: "no-store"
    })
      .then(function (res) {
        return res.ok ? res.json() : null;
      })
      .then(function (body) {
        var entries = body && body.categories && body.categories.posts;
        if (!Array.isArray(entries)) return;
        statsCategoryValues = entries
          .map(function (entry) {
            return entry && entry.name ? String(entry.name) : "";
          })
          .filter(Boolean);
        catOptionValues = mergeCategoryOptions(
          catOptionValues,
          statsCategoryValues
        );
        if (categoryCombo) categoryCombo.refresh();
      })
      .catch(function () {});
  }

  function filteredPosts() {
    var keyword = state.q.trim().toLowerCase();
    var list = state.posts.filter(function (post) {
      if (state.status !== "all" && post.status !== state.status) return false;
      if (state.category !== "all" && post.category !== state.category) return false;
      if (keyword) {
        var hay = (String(post.title || "") + " " + String(post.slug || "")).toLowerCase();
        if (hay.indexOf(keyword) < 0) return false;
      }
      return true;
    });
    list.sort(function (a, b) {
      if (state.sort === "title") {
        return String(a.title || "").localeCompare(String(b.title || ""), "zh-Hans-CN");
      }
      return String(b.updatedAt || "").localeCompare(String(a.updatedAt || ""));
    });
    return list;
  }

  function buildRow(post) {
    var tr = document.createElement("tr");
    tr.setAttribute("data-id", post.id);

    var tdTitle = el("td", "c-t");
    if (isPublished(post)) {
      var link = el("a", null, post.title || T("admin.articles.untitled"));
      link.href = "/articles/" + encodeURIComponent(post.slug || "");
      link.target = "_blank";
      link.rel = "noopener";
      tdTitle.appendChild(link);
    } else {
      var span = el("span", "tlink", post.title || T("admin.articles.untitled"));
      span.title = T("admin.articles.privateHint", { status: statusLabel(post.status) });
      tdTitle.appendChild(span);
    }

    var tdSlug = el("td", "c-slug", post.slug || "");
    tdSlug.title = post.slug || "";

    var tdCat = el("td", "c-cat");
    tdCat.appendChild(el("span", "tag tag--dark", post.category || T("admin.articles.uncategorized")));

    var tdStatus = el("td");
    var st = el("span", "st");
    var sq = el("i", "sq" + (post.status === "draft" ? " sq--hollow" : post.status === "archived" ? " sq--arch" : ""));
    sq.setAttribute("aria-hidden", "true");
    st.appendChild(sq);
    st.appendChild(document.createTextNode(statusLabel(post.status)));
    tdStatus.appendChild(st);

    var tdTime = el("td", "c-time", fmtUpdated(post.updatedAt));
    tdTime.title = post.updatedAt || "";

    var tdRead = el("td", "c-read");
    var wordsFormatted = fmtNumber(charCount(post.bodyMd));
    var mins = readingMinutes(post);
    tdRead.title = T("admin.articles.readMeta", { words: wordsFormatted, minutes: mins });
    tdRead.appendChild(el("b", null, wordsFormatted));
    tdRead.appendChild(document.createTextNode(T("admin.articles.wordSep")));
    tdRead.appendChild(el("span", null, T("admin.articles.readingMinutes", { minutes: mins })));

    var tdOps = el("td", "c-ops");
    var ops = el("div", "row-ops");
    var editBtn = el(
      "button",
      "op",
      post.status === "draft" ? T("admin.articles.opContinue") : T("common.actions.edit")
    );
    editBtn.type = "button";
    editBtn.setAttribute("data-op", "edit");
    editBtn.setAttribute("data-id", post.id);
    var toggleBtn = el(
      "button",
      "op",
      post.status === "published" ? T("admin.articles.opUnpublish") : T("admin.articles.opPublish")
    );
    toggleBtn.type = "button";
    toggleBtn.setAttribute("data-op", "toggle");
    toggleBtn.setAttribute("data-id", post.id);
    var delBtn = el("button", "op op--danger", T("common.actions.delete"));
    delBtn.type = "button";
    delBtn.setAttribute("data-op", "del");
    delBtn.setAttribute("data-id", post.id);
    ops.appendChild(editBtn);
    ops.appendChild(toggleBtn);
    ops.appendChild(delBtn);
    tdOps.appendChild(ops);

    tr.appendChild(tdTitle);
    tr.appendChild(tdSlug);
    tr.appendChild(tdCat);
    tr.appendChild(tdStatus);
    tr.appendChild(tdTime);
    tr.appendChild(tdRead);
    tr.appendChild(tdOps);
    return tr;
  }

  function renderRows(list) {
    rowsEl.replaceChildren();
    var frag = document.createDocumentFragment();
    each(list, function (post) {
      frag.appendChild(buildRow(post));
    });
    rowsEl.appendChild(frag);
  }

  function pageNumbers(current, total) {
    var out = [];
    for (var i = 1; i <= total; i++) {
      if (total <= 8 || i === 1 || i === total || Math.abs(i - current) <= 1) {
        out.push(i);
      } else if (out[out.length - 1] !== "…") {
        out.push("…");
      }
    }
    return out;
  }

  function renderPager() {
    var pages = totalPages();
    pgNow.textContent = String(state.page);
    pgCount.textContent = String(pages);
    pgTotal.textContent = String(state.total);
    pgNums.replaceChildren();
    each(pageNumbers(state.page, pages), function (num) {
      if (num === "…") {
        pgNums.appendChild(el("span", "pager-gap", "…"));
        return;
      }
      var btn = el("button", "pager-btn" + (num === state.page ? " is-on" : ""), String(num));
      btn.type = "button";
      btn.setAttribute("data-page", String(num));
      btn.setAttribute("aria-label", T("admin.articles.pageAria", { page: num }));
      if (num === state.page) btn.setAttribute("aria-current", "page");
      btn.addEventListener("click", function () {
        if (num !== state.page) loadPage(num);
      });
      pgNums.appendChild(btn);
    });
    pgPrev.disabled = state.page <= 1;
    pgNext.disabled = state.page >= pages;
  }

  function renderList() {
    var list = filteredPosts();
    renderRows(list);
    renderPager();
    fbCount.textContent = T("admin.articles.shownPage", { count: list.length });

    if (list.length === 0) {
      if (state.total === 0) {
        setEmpty(T("admin.articles.emptyNoPosts"), T("admin.articles.actNew"), function () {
          openForm(null, {});
        });
      } else {
        setEmpty(T("admin.articles.emptyFiltered"), T("common.actions.clearFilter"), resetFilters);
      }
      return;
    }
    hideEmpty();
    tblWrap.hidden = false;
    pager.hidden = state.total === 0;
  }

  function renderAll() {
    renderCounts();
    renderCategoryOptions();
    renderList();
  }

  /* ---------------- 筛选 ---------------- */
  function applyStatusTab() {
    each(tabs, function (tab) {
      var on = tab.getAttribute("data-status") === state.status;
      tab.classList.toggle("is-on", on);
      tab.setAttribute("aria-pressed", on ? "true" : "false");
    });
  }

  function resetFilters() {
    state.status = "all";
    state.category = "all";
    state.q = "";
    state.sort = "update";
    qInput.value = "";
    catSel.value = "all";
    sortSel.value = "update";
    applyStatusTab();
    renderList();
  }

  each(tabs, function (tab) {
    tab.addEventListener("click", function () {
      state.status = tab.getAttribute("data-status") || "all";
      applyStatusTab();
      renderList();
    });
  });
  qInput.addEventListener("input", function () {
    state.q = qInput.value;
    renderList();
  });
  catSel.addEventListener("change", function () {
    state.category = catSel.value;
    renderList();
  });
  sortSel.addEventListener("change", function () {
    state.sort = sortSel.value;
    renderList();
  });
  clearFilters.addEventListener("click", resetFilters);
  emptyBtn.addEventListener("click", function () {
    if (emptyAction) emptyAction();
  });

  /* ---------------- 行内操作 ---------------- */
  rowsEl.addEventListener("click", function (e) {
    var btn = e.target.closest("[data-op]");
    if (!btn) return;
    var id = btn.getAttribute("data-id");
    var post = null;
    each(state.posts, function (p) {
      if (p.id === id) post = p;
    });
    if (!post) return;
    var op = btn.getAttribute("data-op");
    if (op === "edit") {
      openForm(post, null);
    } else if (op === "toggle") {
      toggleStatus(post, btn);
    } else if (op === "del") {
      openDelete(post);
    }
  });

  function toggleStatus(post, btn) {
    var next = post.status === "published" ? "draft" : "published";
    var label = btn.textContent;
    btn.disabled = true;
    btn.textContent = "…";
    apiRequest("/" + encodeURIComponent(post.id), { method: "PATCH", body: { status: next } })
      .then(function (result) {
        if (result.res.ok && result.data && result.data.item) {
          replacePost(result.data.item);
          renderAll();
          toast(
            T(next === "published" ? "admin.articles.toastPublished" : "admin.articles.toastDrafted", {
              title: post.title
            })
          );
          return;
        }
        if (result.res.status === 401) {
          showBanner(
            "error",
            T("admin.articles.toggleAuthFailTitle"),
            T("admin.auth.invalidText")
          );
          bannerToken();
          toast(T("admin.articles.toggleAuthFailToast"));
          return;
        }
        if (result.res.status === 404) {
          toast(T("admin.articles.toastToggleNotFound"));
          loadPage(state.page);
          return;
        }
        toast(T("admin.articles.toastToggleFail", { reason: "HTTP " + result.res.status }));
      })
      .catch(function () {
        toast(T("admin.articles.toastToggleFail", { reason: T("admin.auth.checkService") }));
      })
      .then(function () {
        btn.disabled = false;
        btn.textContent = label;
      });
  }

  function replacePost(item) {
    if (!item || !item.id) return;
    for (var i = 0; i < state.posts.length; i++) {
      if (state.posts[i].id === item.id) {
        state.posts[i] = item;
        return;
      }
    }
  }

  /* ---------------- 新建 / 编辑表单 ---------------- */
  function setFormBusy(on) {
    formSave.disabled = on;
    formCancel.disabled = on;
    if (on) {
      formSave.textContent = state.editing
        ? T("common.actions.saving")
        : T("admin.articles.btnCreating");
    } else {
      formSave.textContent = state.editing
        ? T("admin.articles.btnSaveEdit")
        : T("admin.articles.btnCreate");
    }
  }

  function hideFormBanner() {
    formBanner.hidden = true;
    formIssues.hidden = true;
  }

  function showFormBanner(tone, title, text, issues) {
    formBanner.hidden = false;
    formBanner.setAttribute("data-tone", tone === "warn" ? "warn" : "error");
    formBannerK.textContent = tone === "warn" ? "WARN" : "ERR";
    formBannerTitle.textContent = title;
    formBannerText.textContent = text || "";
    formBannerText.hidden = !text;
    fillIssueList(formIssues, issues || []);
  }

  function clearFieldMarks() {
    each(document.querySelectorAll(".post-fields .pf.is-invalid"), function (pf) {
      pf.classList.remove("is-invalid");
    });
  }

  function markFields(paths) {
    clearFieldMarks();
    each(paths || [], function (path) {
      var id = FIELD_IDS[path];
      if (!id) return;
      var field = $(id);
      var pf = field && field.closest(".pf");
      if (pf) pf.classList.add("is-invalid");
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
    fTitle.focus();
  }

  /* ---------------- Markdown 编辑器（共享组件） ----------------
     /js/markdown-editor.js 负责工具栏、预览渲染与图片选择；
     本页只负责把 textarea / 预览容器和媒体配置交给它，不自己造工具栏。
     共享脚本还没就绪时静默跳过，表单逻辑仍可正常保存。 */
  var mdEditor = null;

  function mountMarkdownEditor() {
    if (!window.MyonMarkdownEditor || typeof window.MyonMarkdownEditor.mount !== "function") return;
    mdEditor = window.MyonMarkdownEditor.mount({
      textarea: "#fBody",
      preview: "#fPreview",
      mode: "article",
      media: MEDIA_CONFIG
    });
  }

  /** 编辑器就绪时刷新预览。 */
  function renderPreview() {
    if (mdEditor && typeof mdEditor.render === "function") mdEditor.render();
  }

  function openForm(post, prefill) {
    state.editing = post || null;
    if (categoryCombo) categoryCombo.close();
    hideFormBanner();
    clearFieldMarks();
    postForm.reset();

    if (post) {
      fTitle.value = post.title || "";
      fSlug.value = post.slug || "";
      fCategory.value = post.category || "";
      fStatus.value = post.status || "draft";
      fExcerpt.value = post.excerpt || "";
      fBody.value = post.bodyMd || "";
      postDlgNo.textContent = "EDIT";
      postDlgTitle.textContent = T("admin.articles.dlgEditTitle");
      postDlgState.textContent = T("admin.articles.dlgUpdatedAt", {
        time: fmtUpdated(post.updatedAt || post.createdAt)
      });
      postMeta.textContent = T("admin.articles.dlgMetaId", { id: post.id });
    } else {
      var data = prefill || {};
      fTitle.value = data.title || "";
      fSlug.value = data.slug || "";
      fCategory.value = data.category || "";
      fStatus.value = data.status || "draft";
      fExcerpt.value = data.excerpt || "";
      fBody.value = data.bodyMd || "";
      postDlgNo.textContent = "NEW";
      postDlgTitle.textContent = T("admin.articles.dlgNewTitle");
      postDlgState.textContent = T("admin.articles.dlgUnsaved");
      postMeta.textContent = T("admin.articles.dlgMetaDefault");
    }
    setFormBusy(false);
    renderPreview();
    if (typeof postDlg.showModal === "function") postDlg.showModal();
    fTitle.focus();
  }

  function closeForm() {
    if (state.saving) return;
    if (categoryCombo) categoryCombo.close();
    if (typeof postDlg.close === "function") postDlg.close();
    state.editing = null;
  }

  function collectForm() {
    return {
      title: fTitle.value.trim(),
      slug: fSlug.value.trim(),
      category: fCategory.value.trim(),
      status: fStatus.value,
      excerpt: fExcerpt.value.trim(),
      bodyMd: fBody.value
    };
  }

  function validateForm(data) {
    var issues = [];
    if (!data.title) issues.push({ path: "title", message: T("admin.articles.errTitleRequired") });
    else if (data.title.length > 200) issues.push({ path: "title", message: T("admin.articles.validation.titleMax") });
    if (!data.slug) issues.push({ path: "slug", message: T("admin.articles.errSlugRequired") });
    else if (!/^[a-z0-9-]+$/.test(data.slug)) issues.push({ path: "slug", message: T("admin.articles.validation.slugFormat") });
    else if (data.slug.length > 120) issues.push({ path: "slug", message: T("admin.articles.validation.slugMax") });
    if (!data.category) issues.push({ path: "category", message: T("admin.articles.errCategoryRequired") });
    else if (data.category.length > 40) issues.push({ path: "category", message: T("admin.articles.validation.categoryMax") });
    if (data.excerpt.length > 400) issues.push({ path: "excerpt", message: T("admin.articles.validation.excerptMax") });
    if (data.bodyMd.length > 200000) issues.push({ path: "bodyMd", message: T("admin.articles.validation.bodyMax") });
    return issues;
  }

  function submitForm(e) {
    e.preventDefault();
    if (state.saving) return;
    var data = collectForm();
    var issues = validateForm(data);
    clearFieldMarks();
    if (issues.length) {
      showFormBanner("error", T("admin.articles.formInvalidTitle"), T("admin.auth.fixIssues"), issues);
      markFields(issues.map(function (issue) { return issue.path; }));
      focusFirstIssue(issues);
      return;
    }

    var editing = state.editing;
    var path = editing ? "/" + encodeURIComponent(editing.id) : "";
    state.saving = true;
    setFormBusy(true);
    hideFormBanner();

    apiRequest(path, { method: editing ? "PATCH" : "POST", body: data })
      .then(function (result) {
        if (result.res.ok && result.data && result.data.item) {
          var item = result.data.item;
          state.saving = false;
          setFormBusy(false);
          if (typeof postDlg.close === "function") postDlg.close();
          state.editing = null;
          toast(
            T(editing ? "admin.articles.toastSaved" : "admin.articles.toastCreated", {
              title: item.title
            })
          );
          loadPage(1);
          return;
        }
        if (result.res.status === 409) {
          showFormBanner(
            "error",
            T("admin.articles.errSlugTakenTitle"),
            T("admin.articles.errSlugTakenText", { slug: data.slug }),
            [{ path: "slug", message: "slug_taken" }]
          );
          markFields(["slug"]);
          fSlug.focus();
          return;
        }
        if (result.res.status === 400) {
          var serverIssues = (result.data && result.data.issues) || [];
          showFormBanner("error", T("admin.articles.errSaveInvalid"), T("admin.auth.fixFields"), serverIssues);
          markFields(serverIssues.map(function (issue) { return issue.path; }));
          focusFirstIssue(serverIssues);
          return;
        }
        if (result.res.status === 401) {
          showFormBanner("error", T("admin.articles.errSaveAuth"), T("admin.auth.invalidText"));
          return;
        }
        if (result.res.status === 503) {
          showFormBanner("warn", T("admin.articles.errSaveReadOnly"), T("admin.auth.readOnlyText"));
          return;
        }
        showFormBanner(
          "error",
          T("admin.articles.errSaveHttp", { status: result.res.status }),
          T("admin.auth.networkError")
        );
      })
      .catch(function () {
        showFormBanner("error", T("admin.articles.errSaveNetwork"), T("admin.auth.checkNetwork"));
      })
      .then(function () {
        state.saving = false;
        setFormBusy(false);
      });
  }

  /* ---------------- 删除 ---------------- */
  function openDelete(post) {
    state.deleting = post;
    delTarget.textContent =
      "《" + (post.title || T("admin.articles.untitledShort")) +
      "》 · slug: " + (post.slug || "—") +
      " · " + statusLabel(post.status);
    delOk.disabled = false;
    delOk.textContent = T("common.actions.delete");
    if (typeof delDlg.showModal === "function") delDlg.showModal();
  }

  function closeDelete() {
    if (typeof delDlg.close === "function") delDlg.close();
    state.deleting = null;
  }

  function confirmDelete() {
    var post = state.deleting;
    if (!post) return;
    delOk.disabled = true;
    delOk.textContent = T("admin.articles.delBusy");
    apiRequest("/" + encodeURIComponent(post.id), { method: "DELETE" })
      .then(function (result) {
        if (result.res.ok) {
          closeDelete();
          toast(T("admin.articles.toastDeleted", { title: post.title }));
          loadPage(state.page);
          return;
        }
        if (result.res.status === 404) {
          closeDelete();
          toast(T("admin.articles.toastToggleNotFound"));
          loadPage(state.page);
          return;
        }
        if (result.res.status === 401) {
          closeDelete();
          showBanner(
            "error",
            T("admin.articles.delAuthFailTitle"),
            T("admin.auth.invalidText")
          );
          bannerToken();
          toast(T("admin.articles.delAuthFailToast"));
          return;
        }
        delOk.disabled = false;
        delOk.textContent = T("common.actions.delete");
        toast(T("admin.articles.toastDeleteFail", { reason: "HTTP " + result.res.status }));
      })
      .catch(function () {
        delOk.disabled = false;
        delOk.textContent = T("common.actions.delete");
        toast(T("admin.articles.toastDeleteFail", { reason: T("admin.auth.checkService") }));
      });
  }

  /* ---------------- 导入 / 导出 ---------------- */
  function slugify(value) {
    return String(value || "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 120);
  }

  function stripMarkdown(markdown) {
    return String(markdown || "")
      .replace(/^#{1,6}\s+/gm, "")
      .replace(/[*_`>[\]]/g, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  function handleImportFiles(files) {
    if (!files || !files.length) return;
    var file = files[0];
    var reader = new FileReader();
    reader.onload = function () {
      var text = String(reader.result || "");
      var name = file.name.replace(/\.(md|markdown)$/i, "");
      var title = name.replace(/[-_]+/g, " ").trim() || T("admin.articles.importedTitle");
      openForm(null, {
        title: title,
        slug: slugify(name) || "imported-post",
        status: "draft",
        excerpt: stripMarkdown(text).slice(0, 120),
        bodyMd: text
      });
      toast(T("admin.articles.toastImported", { name: file.name }));
    };
    reader.onerror = function () {
      toast(T("admin.articles.toastImportFail"));
    };
    reader.readAsText(file);
    mdInput.value = "";
  }

  function exportPosts() {
    if (!state.posts.length) {
      toast(T("admin.articles.toastExportEmpty"));
      return;
    }
    var data = state.posts.map(function (post) {
      return {
        id: post.id,
        slug: post.slug,
        title: post.title,
        excerpt: post.excerpt,
        status: post.status,
        category: post.category,
        readingMinutes: post.readingMinutes,
        updatedAt: post.updatedAt,
        publishedAt: post.publishedAt
      };
    });
    var blob = new Blob(
      [JSON.stringify({ exportedAt: new Date().toISOString(), page: state.page, total: state.total, items: data }, null, 2)],
      { type: "application/json" }
    );
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = "myon-articles.json";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () {
      URL.revokeObjectURL(url);
    }, 1200);
    toast(T("admin.articles.toastExported", { count: data.length }));
  }

  /* ---------------- 事件绑定 ---------------- */
  btnNew.addEventListener("click", function () {
    openForm(null, {});
  });
  btnImport.addEventListener("click", function () {
    mdInput.click();
  });
  mdInput.addEventListener("change", function () {
    handleImportFiles(mdInput.files);
  });
  btnExport.addEventListener("click", exportPosts);

  postForm.addEventListener("submit", submitForm);
  formCancel.addEventListener("click", closeForm);
  postDlg.addEventListener("close", function () {
    if (!state.saving) state.editing = null;
  });

  delCancel.addEventListener("click", closeDelete);
  delOk.addEventListener("click", confirmDelete);

  pgPrev.addEventListener("click", function () {
    if (state.page > 1) loadPage(state.page - 1);
  });
  pgNext.addEventListener("click", function () {
    if (state.page < totalPages()) loadPage(state.page + 1);
  });

  /* ---------------- 初始化 ---------------- */
  initCategoryCombo();
  loadCategoryStats();
  mountMarkdownEditor();
  resetCounts();
  applyStatusTab();
  loadPage(readPageParam());
})();
