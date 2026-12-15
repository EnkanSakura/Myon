(function () {
  "use strict";

  /* ==========================================================================
     后台追番：三子页管理（?tab=records|featured|ranking）
     - 作品记录：只读列表（由 Bangumi 同步维护），行内只展示推荐/排行只读徽章。
     - 推荐条目：五类各最多 6 条 + 总览从各类已推荐中选 6 条（PUT /admin/bangumi/featured）。
     - 作品排行：全站共用档位自定义 + 五类分榜（PUT /admin/bangumi/ranking）。
     ========================================================================== */

  function T(key, params) {
    return window.MyonI18n ? window.MyonI18n.t(key, params) : key;
  }

  var SUBJECT_TYPES = ["anime", "book", "music", "game", "real"];
  var DEFAULT_TIERS = [
    { id: "tier_hang", name: T("common.bangumi.defaultTiers.tier_hang") },
    { id: "tier_top", name: T("common.bangumi.defaultTiers.tier_top") },
    { id: "tier_upper", name: T("common.bangumi.defaultTiers.tier_upper") },
    { id: "tier_npc", name: T("common.bangumi.defaultTiers.tier_npc") },
    { id: "tier_la", name: T("common.bangumi.defaultTiers.tier_la") }
  ];

  var STATUS = {
    wish: T("common.bangumi.status.wish"),
    collect: T("common.bangumi.status.collect"),
    do: T("common.bangumi.status.do"),
    on_hold: T("common.bangumi.status.on_hold"),
    dropped: T("common.bangumi.status.dropped")
  };
  var SUBJECT_TYPE = {
    anime: T("common.bangumi.types.anime"),
    book: T("common.bangumi.types.book"),
    music: T("common.bangumi.types.music"),
    game: T("common.bangumi.types.game"),
    real: T("common.bangumi.types.real")
  };

  var page = document.querySelector(".page[data-api]");
  if (!page) return;
  var apiBase = page.getAttribute("data-api") || "";
  var featuredApi = page.getAttribute("data-featured-api") || "";
  var featuredSaveApi = page.getAttribute("data-featured-save-api") || "";
  var rankingApi = page.getAttribute("data-ranking-api") || "";
  var rankingSaveApi = page.getAttribute("data-ranking-save-api") || "";
  var categoriesApi = page.getAttribute("data-categories-api") || "";
  var categoriesSaveApi = page.getAttribute("data-categories-save-api") || "";
  var coverBase = apiBase.replace(/\/bangumi$/, "/bangumi/cover");
  var coverWidth = (page.getAttribute("data-cover-width") || "240").trim();
  var featuredMax = Number(page.getAttribute("data-featured-max")) || 6;
  var tierMin = Number(page.getAttribute("data-tier-min")) || 1;
  var tierMax = Number(page.getAttribute("data-tier-max")) || 10;
  var syncApi = page.getAttribute("data-sync-api") || "";

  var listEl = document.getElementById("watchList");
  var syncBtn = document.getElementById("syncMain");
  var syncLabel = document.getElementById("syncMainLabel");
  var exportBtn = document.getElementById("exportBtn");
  var recordTypeChipsEl = document.getElementById("recordTypeChips");
  var recordSearch = document.getElementById("recordSearch");
  var catEditToggle = document.getElementById("catEditToggle");
  var catEditorEl = document.getElementById("catEditor");
  var catEditorListEl = document.getElementById("catEditorList");
  var catEditCancel = document.getElementById("catEditCancel");
  var catEditSave = document.getElementById("catEditSave");

  var subtabs = document.querySelectorAll(".bg-subtab[data-tab]");
  var panes = document.querySelectorAll(".bg-pane[data-pane]");

  // 推荐条目控件
  var featScopesEl = document.getElementById("featScopes");
  var featOverviewHint = document.getElementById("featOverviewHint");
  var featSelectedHeading = document.getElementById("featSelectedHeading");
  var featSelectedList = document.getElementById("featSelectedList");
  var featCandidateList = document.getElementById("featCandidateList");
  var featSearch = document.getElementById("featSearch");
  var featClearScopeBtn = document.getElementById("featClearScopeBtn");
  var featSaveBtn = document.getElementById("featSaveBtn");
  var featStateEl = document.getElementById("featState");

  // 作品排行控件
  var paneRankingEl = document.getElementById("paneRanking");
  var rankPreviewBtn = document.getElementById("rankPreviewBtn");
  var rankTierAddBtn = document.getElementById("rankTierAddBtn");
  var rankCatTabsEl = document.getElementById("rankCatTabs");
  var rankBoardSummary = document.getElementById("rankBoardSummary");
  var rankBoard = document.getElementById("rankBoard");
  var rankPoolDock = document.getElementById("rankPoolDock");
  var rankPoolResizer = document.getElementById("rankPoolResizer");
  var rankPoolWrap = document.getElementById("rankPoolWrap");
  var rankPoolHeading = document.getElementById("rankPoolHeading");
  var rankPool = document.getElementById("rankPool");
  var rankStatusFilters = document.getElementById("rankStatusFilters");
  var rankScoreFilter = document.getElementById("rankScoreFilter");
  var rankSearch = document.getElementById("rankSearch");
  var rankPoolCollapseBtn = document.getElementById("rankPoolCollapseBtn");
  var rankSaveBtn = document.getElementById("rankSaveBtn");
  var rankStateEl = document.getElementById("rankState");
  var rankPickPopover = document.getElementById("rankPickPopover");
  var rankPickHint = document.getElementById("rankPickHint");
  var rankPickLeft = document.getElementById("rankPickLeft");
  var rankPickRight = document.getElementById("rankPickRight");
  var rankPickRemove = document.getElementById("rankPickRemove");
  var rankPickCancel = document.getElementById("rankPickCancel");
  var rankDropCaret = document.getElementById("rankDropCaret");

  function emptyByTypeArrays() {
    return { anime: [], book: [], music: [], game: [], real: [] };
  }
  function emptyRankingByType() {
    return {
      anime: { tiers: {}, boundaries: {} },
      book: { tiers: {}, boundaries: {} },
      music: { tiers: {}, boundaries: {} },
      game: { tiers: {}, boundaries: {} },
      real: { tiers: {}, boundaries: {} }
    };
  }
  function boundaryKey(upperId, lowerId) {
    return upperId + "::" + lowerId;
  }

  /** 与 @myon/shared 的 bangumiRankCardScatter 保持一致：确定性小幅随机位置与角度偏移。 */
  function cardScatter(showId) {
    var str = String(showId || "");
    var hash = 2166136261;
    for (var i = 0; i < str.length; i += 1) {
      hash ^= str.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    var u1 = ((hash >>> 0) % 1000) / 999;
    var h2 = Math.imul(hash ^ 0x9e3779b9, 2246822519);
    var u2 = ((h2 >>> 0) % 1000) / 999;
    var h3 = Math.imul(h2 ^ 0x85ebca6b, 3266489917);
    var u3 = ((h3 >>> 0) % 1000) / 999;
    return {
      tx: Math.round((u1 * 2 - 1) * 30) / 10,
      ty: Math.round((u2 * 2 - 1) * 40) / 10,
      rot: Math.round((u3 * 2 - 1) * 32) / 10
    };
  }

  function defaultCategories() {
    return SUBJECT_TYPES.map(function (type) {
      return { type: type, visible: true };
    });
  }

  function normalizeCategories(raw) {
    if (!Array.isArray(raw)) return defaultCategories();
    var seen = {};
    var out = [];
    raw.forEach(function (entry) {
      if (!entry || typeof entry !== "object") return;
      var type = entry.type;
      if (SUBJECT_TYPES.indexOf(type) === -1 || seen[type]) return;
      seen[type] = true;
      out.push({ type: type, visible: entry.visible !== false });
    });
    SUBJECT_TYPES.forEach(function (type) {
      if (!seen[type]) out.push({ type: type, visible: true });
    });
    if (!out.some(function (entry) { return entry.visible; }) && out.length > 0) {
      out[0].visible = true;
    }
    return out;
  }

  function readInitialRankCat() {
    var firstChip = rankCatTabsEl
      ? rankCatTabsEl.querySelector(".bg-scope-chip[data-rank-cat]")
      : null;
    var cat = firstChip ? firstChip.getAttribute("data-rank-cat") : "";
    return SUBJECT_TYPES.indexOf(cat) !== -1 ? cat : "anime";
  }

  var state = {
    tab: "records",
    items: [],
    itemById: {},
    typeFilter: "all",
    recordQuery: "",
    categories: defaultCategories(),
    catEditing: false,
    catDraft: [],
    catSaving: false,
    loading: false,
    syncing: false,
    // 推荐条目草稿态
    featuredScope: "overview",
    featuredQuery: "",
    featuredDirty: false,
    featuredSaving: false,
    featured: {
      overview: [],
      byType: emptyByTypeArrays()
    },
    // 作品排行草稿态（未手动切换前始终跟随当前可见类别的第一项）
    rankCat: readInitialRankCat(),
    rankCatUserPicked: false,
    rankQuery: "",
    rankStatusFilter: "all",
    rankScoreFilter: "all",
    rankPreview: false,
    rankPoolCollapsed: false,
    rankSelectedShowId: null,
    rankEditingTierId: null,
    rankingDirty: false,
    rankingSaving: false,
    ranking: {
      tiers: DEFAULT_TIERS.map(function (tier) { return { id: tier.id, name: tier.name }; }),
      byType: emptyRankingByType()
    }
  };

  function $(id) { return document.getElementById(id); }
  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function setText(id, text) {
    var node = $(id);
    if (node) node.textContent = text;
  }
  function pad2(n) { return String(n).padStart(2, "0"); }
  function typeLabel(type) { return SUBJECT_TYPE[type] || type; }
  function statusLabel(status) { return STATUS[status] || status; }

  function originalTitleOf(item) {
    var orig = item && typeof item.originalTitle === "string" ? item.originalTitle.trim() : "";
    return orig || (item && item.title) || "";
  }

  function matchesSearch(item, rawQuery) {
    var query = String(rawQuery || "").trim().toLowerCase();
    if (!query) return true;
    if (String(item.title || "").toLowerCase().indexOf(query) !== -1) return true;
    if (String(item.originalTitle || "").toLowerCase().indexOf(query) !== -1) return true;
    if (String(item.nameCn || "").toLowerCase().indexOf(query) !== -1) return true;
    if (String(item.author || "").toLowerCase().indexOf(query) !== -1) return true;
    if (Array.isArray(item.aliases)) {
      for (var i = 0; i < item.aliases.length; i += 1) {
        if (String(item.aliases[i] || "").toLowerCase().indexOf(query) !== -1) return true;
      }
    }
    return false;
  }

  function getVisibleTypes() {
    var list = state.categories
      .filter(function (entry) { return entry.visible; })
      .map(function (entry) { return entry.type; });
    return list.length > 0 ? list : SUBJECT_TYPES.slice();
  }

  function isTypeVisible(type) {
    return getVisibleTypes().indexOf(type) !== -1;
  }

  function formatDate(value) {
    if (!value) return "—";
    return String(value).slice(0, 10).replace(/-/g, ".");
  }
  function formatDateTime(value) {
    if (!value) return "—";
    var date = formatDate(value);
    var time = String(value).slice(11, 16);
    return time ? date + " " + time : date;
  }
  function scoreText(score) {
    return typeof score === "number" && isFinite(score)
      ? T("common.bangumi.myScore", { score: Number(score).toFixed(0) })
      : T("common.bangumi.unrated");
  }

  var AIR_FORMAT = new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  });
  function nextAirText(value) {
    if (!value) return T("admin.bangumi.tbd");
    var date = new Date(value);
    if (Number.isNaN(date.getTime())) return T("admin.bangumi.tbd");
    var parts = {};
    Array.prototype.forEach.call(AIR_FORMAT.formatToParts(date), function (part) {
      if (part.type !== "literal") parts[part.type] = part.value;
    });
    var timeKnown = !(parts.hour === "00" && parts.minute === "00");
    return (parts.month || "--") + "." + (parts.day || "--") + " " +
      (parts.weekday || "") + (timeKnown ? " " + (parts.hour || "--") + ":" + (parts.minute || "--") : "");
  }

  function mediaUrl(key) {
    if (!key) return "";
    if (/^(https?:)?\/\//.test(key) || key.charAt(0) === "/") return key;
    return "/media/" + key.replace(/^\/+/, "");
  }

  function coverUrl(item) {
    var source = String(item.coverSource || "").trim();
    if (source) {
      return coverBase + "?src=" + encodeURIComponent(source) +
        (coverWidth ? "&w=" + encodeURIComponent(coverWidth) : "");
    }
    return mediaUrl(item.coverKey);
  }

  function createThumb(item) {
    var frame = el("span", "bg-thumb");
    var src = coverUrl(item);
    if (src) {
      var img = document.createElement("img");
      img.src = src;
      img.alt = T("admin.bangumi.coverAlt", { title: item.title });
      img.width = 40;
      img.height = 54;
      img.loading = "lazy";
      img.decoding = "async";
      img.addEventListener("error", function () {
        img.remove();
        frame.classList.add("is-missing");
      }, { once: true });
      frame.appendChild(img);
    } else {
      frame.classList.add("is-missing");
    }
    return frame;
  }

  function tierTone(index, total) {
    if (total <= 1 || index === 0) return "0";
    if (index === total - 1) return "4";
    var ratio = index / (total - 1);
    if (ratio <= 0.34) return "1";
    if (ratio <= 0.67) return "2";
    return "3";
  }

  function progressOf(item) {
    var total = Math.max(0, item.totalEps || 0);
    var watchedRaw = Math.max(0, item.watchedEps || 0);
    var watched = total > 0 ? Math.min(watchedRaw, total) : watchedRaw;
    var pct = total > 0 ? Math.min(100, Math.round((watched / total) * 100)) : 0;
    var text = "";
    if (item.subjectType === "book") {
      text = total > 0
        ? T("common.bangumi.progress.bookWithTotal", { watched: watched, total: total })
        : T("common.bangumi.progress.bookOnly", { watched: watched });
    } else if (item.subjectType === "music") {
      text = total > 0
        ? T("common.bangumi.progress.musicWithTotal", { watched: watched, total: total })
        : T("common.bangumi.progress.musicOnly", { watched: watched });
    } else if (item.subjectType === "game") {
      text = total > 0
        ? T("common.bangumi.progress.gamePercent", { percent: pct })
        : T("common.bangumi.progress.gamePending");
    } else {
      text = total > 0
        ? T("admin.bangumi.progress.epWithTotal", { watched: pad2(watched), total: total })
        : T("common.bangumi.progress.epOnly", { watched: watched });
    }
    return { pct: pct, text: text };
  }

  function toast(text) {
    if (window.MyonAdminToken) window.MyonAdminToken.toast(text, 2600);
  }

  function readJson(response) {
    return response.json().catch(function () { return {}; });
  }

  /* ==========================================================================
     三子页切换（与 URL ?tab= 同步）
     ========================================================================== */

  function readTabFromUrl() {
    try {
      var params = new URLSearchParams(location.search);
      var tab = params.get("tab");
      if (tab === "featured" || tab === "ranking" || tab === "records") return tab;
    } catch (e) {}
    return "records";
  }

  function switchTab(tab, updateUrl) {
    state.tab = tab;
    Array.prototype.forEach.call(subtabs, function (btn) {
      var on = btn.getAttribute("data-tab") === tab;
      btn.classList.toggle("is-on", on);
      btn.setAttribute("aria-selected", on ? "true" : "false");
    });
    Array.prototype.forEach.call(panes, function (pane) {
      pane.hidden = pane.getAttribute("data-pane") !== tab;
    });
    if (updateUrl) {
      try {
        var url = new URL(location.href);
        if (tab === "records") url.searchParams.delete("tab");
        else url.searchParams.set("tab", tab);
        history.replaceState(null, "", url.pathname + url.search + url.hash);
      } catch (e) {}
    }
    if (tab !== "ranking") {
      state.rankSelectedShowId = null;
      renderRankPopover();
    }
    if (tab === "featured") renderFeaturedPane();
    else if (tab === "ranking") renderRankingPane();
  }

  function updateTabCounts() {
    var visibleTypes = getVisibleTypes();
    var visibleCount = state.items.filter(function (item) {
      return isTypeVisible(item.subjectType || "anime");
    }).length;
    setText("tabCountRecords", String(visibleCount));
    var featTotal = state.featured.overview.filter(function (id) {
      var item = state.itemById[id];
      return item && isTypeVisible(item.subjectType || "anime");
    }).length;
    if (featTotal === 0) {
      visibleTypes.forEach(function (type) {
        featTotal += (state.featured.byType[type] || []).length;
      });
    }
    setText("tabCountFeatured", String(featTotal));
    var rankTotal = 0;
    visibleTypes.forEach(function (type) {
      rankTotal += rankCategoryCount(type);
    });
    setText("tabCountRanking", String(rankTotal));
  }

  /* ==========================================================================
     作品类别排序与可见性（前后台同步，编辑态可查看全部类别并保存）
     ========================================================================== */

  function renderCategoryNavs() {
    var visibleTypes = getVisibleTypes();
    if (state.typeFilter !== "all" && visibleTypes.indexOf(state.typeFilter) === -1) {
      state.typeFilter = "all";
    }
    if (state.featuredScope !== "overview" && visibleTypes.indexOf(state.featuredScope) === -1) {
      state.featuredScope = "overview";
    }
    if (!state.rankCatUserPicked || visibleTypes.indexOf(state.rankCat) === -1) {
      state.rankCat = visibleTypes[0] || "anime";
      state.rankSelectedShowId = null;
    }

    if (recordTypeChipsEl) {
      recordTypeChipsEl.replaceChildren();
      var allChip = el("button", "chip" + (state.typeFilter === "all" ? " is-on" : ""), T("common.actions.all"));
      allChip.type = "button";
      allChip.setAttribute("data-type", "all");
      allChip.setAttribute("aria-pressed", state.typeFilter === "all" ? "true" : "false");
      recordTypeChipsEl.appendChild(allChip);

      visibleTypes.forEach(function (type) {
        var on = state.typeFilter === type;
        var chip = el("button", "chip" + (on ? " is-on" : ""), typeLabel(type));
        chip.type = "button";
        chip.setAttribute("data-type", type);
        chip.setAttribute("aria-pressed", on ? "true" : "false");
        recordTypeChipsEl.appendChild(chip);
      });
    }

    if (featScopesEl) {
      featScopesEl.replaceChildren();
      var ovOn = state.featuredScope === "overview";
      var ovChip = el("button", "bg-scope-chip" + (ovOn ? " is-on" : ""));
      ovChip.type = "button";
      ovChip.setAttribute("data-scope", "overview");
      ovChip.setAttribute("aria-pressed", ovOn ? "true" : "false");
      ovChip.appendChild(el("span", "", T("common.bangumi.overview")));
      var ovBadge = el("b", "", "0/" + featuredMax);
      ovBadge.setAttribute("data-scope-count", "overview");
      ovChip.appendChild(ovBadge);
      featScopesEl.appendChild(ovChip);

      visibleTypes.forEach(function (type) {
        var on = state.featuredScope === type;
        var chip = el("button", "bg-scope-chip" + (on ? " is-on" : ""));
        chip.type = "button";
        chip.setAttribute("data-scope", type);
        chip.setAttribute("aria-pressed", on ? "true" : "false");
        chip.appendChild(el("span", "", typeLabel(type)));
        var badge = el("b", "", "0/" + featuredMax);
        badge.setAttribute("data-scope-count", type);
        chip.appendChild(badge);
        featScopesEl.appendChild(chip);
      });
    }

    if (rankCatTabsEl) {
      rankCatTabsEl.replaceChildren();
      visibleTypes.forEach(function (type) {
        var on = state.rankCat === type;
        var chip = el("button", "bg-scope-chip" + (on ? " is-on" : ""));
        chip.type = "button";
        chip.setAttribute("data-rank-cat", type);
        chip.setAttribute("aria-pressed", on ? "true" : "false");
        chip.appendChild(el("span", "", typeLabel(type)));
        var badge = el("b", "", "0");
        badge.setAttribute("data-rank-cat-count", type);
        chip.appendChild(badge);
        rankCatTabsEl.appendChild(chip);
      });
    }
  }

  function renderCatEditor() {
    if (!catEditorEl || !catEditorListEl) return;
    catEditorEl.hidden = !state.catEditing;
    if (catEditToggle) {
      catEditToggle.setAttribute("aria-expanded", state.catEditing ? "true" : "false");
    }
    if (!state.catEditing) return;

    var visibleCount = state.catDraft.filter(function (entry) { return entry.visible; }).length;
    catEditorListEl.replaceChildren();

    state.catDraft.forEach(function (entry, index) {
      var item = el("div", "bg-cat-item" + (entry.visible ? "" : " is-hidden"));
      item.setAttribute("data-cat-type", entry.type);
      item.appendChild(el("span", "bg-cat-no", pad2(index + 1)));
      item.appendChild(el("span", "bg-cat-name", typeLabel(entry.type)));
      item.appendChild(
        el(
          "span",
          "bg-cat-tag" + (entry.visible ? " is-on" : ""),
          entry.visible ? T("admin.bangumi.catVisible") : T("admin.bangumi.catHidden")
        )
      );

      var ops = el("div", "bg-cat-item-ops");
      var leftBtn = el("button", "bg-cat-move", "←");
      leftBtn.type = "button";
      leftBtn.disabled = index === 0 || state.catSaving;
      leftBtn.setAttribute("aria-label", typeLabel(entry.type) + " " + T("admin.bangumi.catMoveLeft"));
      leftBtn.addEventListener("click", function () {
        if (index <= 0) return;
        var tmp = state.catDraft[index - 1];
        state.catDraft[index - 1] = state.catDraft[index];
        state.catDraft[index] = tmp;
        renderCatEditor();
      });
      ops.appendChild(leftBtn);

      var rightBtn = el("button", "bg-cat-move", "→");
      rightBtn.type = "button";
      rightBtn.disabled = index === state.catDraft.length - 1 || state.catSaving;
      rightBtn.setAttribute("aria-label", typeLabel(entry.type) + " " + T("admin.bangumi.catMoveRight"));
      rightBtn.addEventListener("click", function () {
        if (index >= state.catDraft.length - 1) return;
        var tmp = state.catDraft[index + 1];
        state.catDraft[index + 1] = state.catDraft[index];
        state.catDraft[index] = tmp;
        renderCatEditor();
      });
      ops.appendChild(rightBtn);

      var sw = el("button", "switch");
      sw.type = "button";
      sw.setAttribute("role", "switch");
      sw.setAttribute("aria-checked", entry.visible ? "true" : "false");
      sw.setAttribute("data-on", entry.visible ? "true" : "false");
      sw.setAttribute("aria-label", typeLabel(entry.type) + " " + (entry.visible ? T("admin.bangumi.catVisible") : T("admin.bangumi.catHidden")));
      sw.disabled = state.catSaving;
      var track = el("span", "track");
      track.appendChild(el("span", "knob"));
      sw.appendChild(track);
      sw.addEventListener("click", function () {
        if (entry.visible && visibleCount <= 1) {
          toast(T("admin.bangumi.catMinVisible"));
          return;
        }
        entry.visible = !entry.visible;
        renderCatEditor();
      });
      ops.appendChild(sw);

      item.appendChild(ops);
      catEditorListEl.appendChild(item);
    });

    if (catEditSave) {
      catEditSave.disabled = state.catSaving;
      catEditSave.textContent = state.catSaving ? T("common.actions.saving") : T("common.actions.save");
    }
    if (catEditCancel) catEditCancel.disabled = state.catSaving;
  }

  function openCatEditor() {
    state.catDraft = state.categories.map(function (entry) {
      return { type: entry.type, visible: entry.visible };
    });
    state.catEditing = true;
    renderCatEditor();
  }

  function closeCatEditor() {
    state.catEditing = false;
    renderCatEditor();
  }

  function saveCategories() {
    if (state.catSaving || !categoriesSaveApi) return;
    var auth = window.MyonAdminToken;
    var token = auth ? auth.read() : "";
    if (!token && !(auth && auth.isAccessMode())) {
      toast(T("admin.bangumi.saveNeedToken"));
      return;
    }
    if (!state.catDraft.some(function (entry) { return entry.visible; })) {
      toast(T("admin.bangumi.catMinVisible"));
      return;
    }
    state.catSaving = true;
    renderCatEditor();

    var headers = { accept: "application/json", "content-type": "application/json" };
    if (token) headers["x-admin-token"] = token;

    fetch(categoriesSaveApi, {
      method: "PUT",
      headers: headers,
      credentials: "same-origin",
      body: JSON.stringify({ categories: state.catDraft })
    })
      .then(function (response) {
        return readJson(response).then(function (body) { return { response: response, body: body }; });
      })
      .then(function (result) {
        if (result.response.status === 401) {
          toast(T("admin.bangumi.syncAuthFail"));
          return;
        }
        if (result.response.status === 503) {
          toast(T("admin.bangumi.syncReadOnly"));
          return;
        }
        if (!result.response.ok) {
          toast(result.body.message || T("admin.bangumi.saveFailed"));
          return;
        }
        state.categories = normalizeCategories(result.body && result.body.categories);
        state.catEditing = false;
        renderCategoryNavs();
        renderMetrics();
        renderList();
        updateTabCounts();
        if (state.tab === "featured") renderFeaturedPane();
        else if (state.tab === "ranking") renderRankingPane();
        renderCatEditor();
        toast(T("admin.bangumi.catSaved"));
      })
      .catch(function (error) {
        console.error("[admin-bangumi] 保存类别配置失败", error);
        toast(T("admin.bangumi.saveFailed"));
      })
      .finally(function () {
        state.catSaving = false;
        renderCatEditor();
      });
  }

  /* ==========================================================================
     数据加载：并发读追番全表 + 推荐条目 + 作品排行
     ========================================================================== */

  function applyFeaturedPayload(payload) {
    var byType = emptyByTypeArrays();
    var rawByType = (payload && payload.byType) || {};
    SUBJECT_TYPES.forEach(function (type) {
      var list = Array.isArray(rawByType[type]) ? rawByType[type] : [];
      byType[type] = list.map(function (show) { return show.id; }).slice(0, featuredMax);
    });
    var rawOverview = Array.isArray(payload && payload.overview) ? payload.overview : [];
    state.featured = {
      overview: rawOverview.map(function (show) { return show.id; }).slice(0, featuredMax),
      byType: byType
    };
    state.featuredDirty = false;
  }

  function applyRankingPayload(payload) {
    var rawTiers = Array.isArray(payload && payload.tiers) && payload.tiers.length > 0
      ? payload.tiers
      : DEFAULT_TIERS;
    var tiers = rawTiers.map(function (tier) {
      return { id: String(tier.id), name: String(tier.name) };
    });
    var tierIndexById = {};
    tiers.forEach(function (tier, idx) { tierIndexById[tier.id] = idx; });

    var byType = emptyRankingByType();
    var rawByType = (payload && payload.byType) || {};
    SUBJECT_TYPES.forEach(function (type) {
      var tierMap = {};
      var boundaryMap = {};
      tiers.forEach(function (tier) { tierMap[tier.id] = []; });
      var groups = Array.isArray(rawByType[type]) ? rawByType[type] : [];
      groups.forEach(function (group) {
        if (!group || !group.tier || tierIndexById[group.tier.id] === undefined) return;
        var tierIdx = tierIndexById[group.tier.id];
        var items = Array.isArray(group.items) ? group.items : [];
        tierMap[group.tier.id] = items.map(function (show) { return show.id; });
        if (tierIdx < tiers.length - 1) {
          var bItems = Array.isArray(group.boundaryItems) ? group.boundaryItems : [];
          if (bItems.length > 0) {
            var bKey = boundaryKey(group.tier.id, tiers[tierIdx + 1].id);
            boundaryMap[bKey] = bItems.map(function (show) { return show.id; });
          }
        }
      });
      byType[type] = { tiers: tierMap, boundaries: boundaryMap };
    });
    state.ranking = { tiers: tiers, byType: byType };
    state.rankingDirty = false;
  }

  function loadAllShows() {
    var all = [];
    function next(offset) {
      return fetch(apiBase + "?limit=100&offset=" + offset, {
        headers: { accept: "application/json" },
        cache: "no-store"
      }).then(function (response) {
        return readJson(response).then(function (body) {
          if (!response.ok) throw new Error(T("admin.bangumi.loadFailTitle"));
          var items = Array.isArray(body.items) ? body.items : [];
          all = all.concat(items);
          var total = Number(body.total) || all.length;
          if (items.length > 0 && all.length < total && all.length < 1000) {
            return next(all.length);
          }
          return all;
        });
      });
    }
    return next(0);
  }

  function fetchOptionalJson(url) {
    if (!url) return Promise.resolve(null);
    return fetch(url, {
      headers: { accept: "application/json" },
      cache: "no-store"
    })
      .then(function (res) { return res.ok ? readJson(res) : null; })
      .catch(function () { return null; });
  }

  function loadItems() {
    if (state.loading) return;
    state.loading = true;
    if (listEl) listEl.setAttribute("aria-busy", "true");

    return Promise.all([
      loadAllShows(),
      fetchOptionalJson(featuredApi),
      fetchOptionalJson(rankingApi),
      fetchOptionalJson(categoriesApi)
    ])
      .then(function (results) {
        var items = results[0];
        state.items = items.sort(function (a, b) {
          return String(b.updatedAt || "").localeCompare(String(a.updatedAt || ""));
        });
        state.itemById = {};
        state.items.forEach(function (item) { state.itemById[item.id] = item; });
        if (results[1]) applyFeaturedPayload(results[1]);
        if (results[2]) applyRankingPayload(results[2]);
        if (results[3] && Array.isArray(results[3].categories)) {
          state.categories = normalizeCategories(results[3].categories);
        }
        renderCategoryNavs();
        renderAll();
      })
      .catch(function (error) {
        console.error("[admin-bangumi] 读取失败", error);
        if (listEl) {
          listEl.replaceChildren();
          var empty = el("div", "empty");
          var content = el("div", "empty-c");
          content.appendChild(el("p", "empty-t", T("admin.bangumi.loadFailTitle")));
          content.appendChild(el("p", "empty-d", T("admin.bangumi.loadFailText")));
          empty.appendChild(content);
          listEl.appendChild(empty);
        }
        toast(T("admin.bangumi.loadFailToast"));
      })
      .finally(function () {
        state.loading = false;
        if (listEl) listEl.setAttribute("aria-busy", "false");
      });
  }

  /* ==========================================================================
     子页 1：作品记录（只读行复用 + 推荐/排行只读徽章）
     ========================================================================== */

  var rowEntries = [];
  var emptyNode = null;

  function computeBadgeMaps() {
    var featuredMap = {};
    var overviewSet = {};
    state.featured.overview.forEach(function (id) { overviewSet[id] = true; });
    SUBJECT_TYPES.forEach(function (type) {
      (state.featured.byType[type] || []).forEach(function (id) {
        featuredMap[id] = overviewSet[id] ? "overview" : "category";
      });
    });

    var tierNameById = {};
    state.ranking.tiers.forEach(function (tier) { tierNameById[tier.id] = tier.name; });
    var rankMap = {};
    SUBJECT_TYPES.forEach(function (type) {
      var catData = state.ranking.byType[type] || { tiers: {}, boundaries: {} };
      var tiers = state.ranking.tiers;
      tiers.forEach(function (tier, idx) {
        var name = tierNameById[tier.id];
        if (name) {
          ((catData.tiers && catData.tiers[tier.id]) || []).forEach(function (showId) {
            rankMap[showId] = name;
          });
        }
        if (idx < tiers.length - 1) {
          var nextTier = tiers[idx + 1];
          var bKey = boundaryKey(tier.id, nextTier.id);
          ((catData.boundaries && catData.boundaries[bKey]) || []).forEach(function (showId) {
            rankMap[showId] = tier.name + "/" + nextTier.name;
          });
        }
      });
    });

    return { featuredMap: featuredMap, rankMap: rankMap };
  }

  function paintRowBadges(entry, badges) {
    entry.badgeWrap.replaceChildren();
    var featKind = badges.featuredMap[entry.id];
    if (featKind) {
      entry.badgeWrap.appendChild(
        el(
          "span",
          "w-badge w-badge--feat",
          featKind === "overview" ? T("admin.bangumi.badgeOverview") : T("admin.bangumi.badgeFeatured")
        )
      );
    }
    var tierName = badges.rankMap[entry.id];
    if (tierName) {
      entry.badgeWrap.appendChild(el("span", "w-badge w-badge--rank", tierName));
    }
  }

  function refreshRecordBadges() {
    var badges = computeBadgeMaps();
    rowEntries.forEach(function (entry) { paintRowBadges(entry, badges); });
  }

  function renderRow(item, index) {
    var progress = progressOf(item);
    var row = el("article", "wrow");
    row.setAttribute("data-id", item.id);
    row.setAttribute("data-status", item.status);
    row.setAttribute("data-type", typeLabel(item.subjectType));

    var frame = el("span", "mini-frame");
    frame.setAttribute("data-missing-label", T("common.media.noCover"));
    var cover = coverUrl(item);
    var img = null;
    if (cover) {
      img = document.createElement("img");
      img.src = cover;
      img.alt = T("admin.bangumi.coverAlt", { title: item.title });
      img.width = 56;
      img.height = 75;
      img.loading = index < 8 ? "eager" : "lazy";
      img.decoding = "async";
      if (index < 4) img.fetchPriority = "high";
      img.addEventListener("error", function () {
        img.remove();
        frame.classList.add("is-missing");
      }, { once: true });
      frame.appendChild(img);
    } else {
      frame.appendChild(el("span", "mini-empty", T("common.media.noCover")));
    }
    row.appendChild(frame);

    var main = el("div", "w-main");
    var top = el("div", "w-top");
    top.appendChild(el("span", "w-title", item.title));
    var chip = el("span", "w-state");
    chip.appendChild(el("i", "sq"));
    chip.appendChild(el("span", "w-st", statusLabel(item.status)));
    top.appendChild(chip);
    var badgeWrap = el("span", "w-badges");
    badgeWrap.style.display = "inline-flex";
    badgeWrap.style.gap = "6px";
    badgeWrap.style.flexWrap = "wrap";
    top.appendChild(badgeWrap);
    if (item.bangumiId) top.appendChild(el("span", "w-bgm", "BGM #" + item.bangumiId));
    main.appendChild(top);

    main.appendChild(el("div", "w-meta w-orig", originalTitleOf(item)));

    var meta = el("div", "w-meta");
    meta.appendChild(el("span", "w-meta-k", T("admin.bangumi.metaType")));
    meta.appendChild(el("span", "w-meta-v", typeLabel(item.subjectType)));
    meta.appendChild(el("span", "msep", "·"));
    meta.appendChild(el("span", "w-meta-v", scoreText(item.score)));
    meta.appendChild(el("span", "msep", "·"));
    meta.appendChild(el("span", "w-meta-k", T("admin.bangumi.metaNextAir")));
    meta.appendChild(el("span", "w-meta-v", nextAirText(item.nextAirAt)));
    meta.appendChild(el("span", "msep", "·"));
    meta.appendChild(el("span", "w-meta-k", T("admin.bangumi.metaUpdated")));
    meta.appendChild(el("span", "w-meta-v", formatDateTime(item.updatedAt)));
    main.appendChild(meta);

    if (item.comment) {
      main.appendChild(el("p", "w-comment-read", item.comment));
    }

    var prog = el("div", "w-prog");
    var bar = el("span", "w-bar");
    bar.setAttribute("role", "img");
    bar.setAttribute("aria-label", progress.text);
    var fill = el("i");
    fill.style.width = progress.pct + "%";
    bar.appendChild(fill);
    prog.appendChild(bar);
    prog.appendChild(el("span", "w-ep", progress.text));
    main.appendChild(prog);
    row.appendChild(main);
    return {
      id: item.id,
      type: item.subjectType || "anime",
      item: item,
      node: row,
      img: img,
      badgeWrap: badgeWrap
    };
  }

  function ensureEmptyNode() {
    if (emptyNode) return emptyNode;
    var empty = el("div", "empty");
    var content = el("div", "empty-c");
    content.appendChild(el("p", "empty-t", T("admin.bangumi.emptyTitle")));
    content.appendChild(el("p", "empty-d", T("admin.bangumi.emptyText")));
    empty.appendChild(content);
    empty.hidden = true;
    emptyNode = empty;
    return empty;
  }

  function mountRows() {
    if (!listEl) return;
    rowEntries = [];
    var badges = computeBadgeMaps();
    var fragment = document.createDocumentFragment();
    state.items.forEach(function (item, index) {
      var entry = renderRow(item, index);
      paintRowBadges(entry, badges);
      rowEntries.push(entry);
      fragment.appendChild(entry.node);
    });
    fragment.appendChild(ensureEmptyNode());
    listEl.replaceChildren(fragment);
  }

  function renderList() {
    if (!listEl) return;
    var visibleCount = 0;
    rowEntries.forEach(function (entry) {
      var visible =
        isTypeVisible(entry.type) &&
        (state.typeFilter === "all" || entry.type === state.typeFilter) &&
        matchesSearch(entry.item, state.recordQuery);
      entry.node.hidden = !visible;
      if (visible) {
        if (visibleCount < 8 && entry.img && entry.img.loading === "lazy") {
          entry.img.loading = "eager";
        }
        visibleCount += 1;
      }
    });
    if (emptyNode) emptyNode.hidden = visibleCount > 0;
    setText("fbCount", T("admin.bangumi.shownCount", { count: visibleCount }));
  }

  function renderMetrics() {
    var visibleItems = state.items.filter(function (item) {
      return isTypeVisible(item.subjectType || "anime");
    });
    var counts = { collect: 0, do: 0, wish: 0, on_hold: 0, dropped: 0 };
    visibleItems.forEach(function (item) {
      if (counts[item.status] === undefined) counts[item.status] = 0;
      counts[item.status] += 1;
    });
    setText("mWatched", String(counts.collect));
    setText("mWatching", String(counts.do));
    setText("mWish", String(counts.wish));
    setText("mWatchedNote", counts.collect > 0 ? T("admin.bangumi.noteWatched") : T("common.bangumi.none"));
    setText("mWatchingNote", counts.do > 0 ? T("admin.bangumi.noteWatching") : T("common.bangumi.none"));
    setText("mWishNote", counts.wish > 0 ? T("admin.bangumi.noteWish") : T("common.bangumi.none"));
    setText("pTotal", String(visibleItems.length));
    setText("fbCount", T("admin.bangumi.shownCount", { count: visibleItems.length }));
    var latest = visibleItems.reduce(function (result, item) {
      if (!item.updatedAt) return result;
      if (!result || item.updatedAt > result) return item.updatedAt;
      return result;
    }, "");
    setText("latestUpdated", latest ? formatDateTime(latest) : "—");
  }

  /* ==========================================================================
     子页 2：推荐条目编排（五类各最多 6 条 + 总览从各类已推荐中挑 6 条）
     ========================================================================== */

  function featuredListFor(scope) {
    if (scope === "overview") return state.featured.overview;
    return state.featured.byType[scope] || [];
  }

  function setFeaturedList(scope, list) {
    if (scope === "overview") {
      state.featured.overview = list;
    } else {
      state.featured.byType[scope] = list;
      // 保持不变式：总览推荐只能来自各类别已推荐条目。
      var allowed = {};
      SUBJECT_TYPES.forEach(function (type) {
        (state.featured.byType[type] || []).forEach(function (id) { allowed[id] = true; });
      });
      state.featured.overview = state.featured.overview.filter(function (id) {
        return !!allowed[id];
      });
    }
    state.featuredDirty = true;
    updateTabCounts();
    refreshRecordBadges();
    renderFeaturedPane();
  }

  function paintFeaturedState() {
    if (!featStateEl) return;
    if (state.featuredSaving) {
      featStateEl.textContent = T("common.actions.saving");
      featStateEl.classList.add("is-dirty");
    } else if (state.featuredDirty) {
      featStateEl.textContent = T("admin.bangumi.stateDirty");
      featStateEl.classList.add("is-dirty");
    } else {
      featStateEl.textContent = T("admin.bangumi.stateClean");
      featStateEl.classList.remove("is-dirty");
    }
    if (featSaveBtn) {
      featSaveBtn.disabled = state.featuredSaving;
      featSaveBtn.textContent = state.featuredSaving
        ? T("common.actions.saving")
        : T("common.actions.save");
    }
  }

  function renderFeaturedPane() {
    if (!featSelectedList || !featCandidateList) return;
    var scope = state.featuredScope;
    var selectedIds = featuredListFor(scope).filter(function (id) { return !!state.itemById[id]; });

    var featScopeChips = featScopesEl
      ? featScopesEl.querySelectorAll(".bg-scope-chip[data-scope]")
      : [];
    Array.prototype.forEach.call(featScopeChips, function (chip) {
      var chipScope = chip.getAttribute("data-scope") || "overview";
      var on = chipScope === scope;
      chip.classList.toggle("is-on", on);
      chip.setAttribute("aria-pressed", on ? "true" : "false");
      var badge = chip.querySelector("[data-scope-count]");
      if (badge) {
        badge.textContent = featuredListFor(chipScope).length + "/" + featuredMax;
      }
    });

    if (featOverviewHint) featOverviewHint.hidden = scope !== "overview";
    if (featSelectedHeading) {
      featSelectedHeading.textContent = T("admin.bangumi.featuredSelectedTitle", {
        count: selectedIds.length,
        max: featuredMax
      });
    }
    if (featClearScopeBtn) featClearScopeBtn.disabled = selectedIds.length === 0;
    paintFeaturedState();

    // 已选槽位
    featSelectedList.replaceChildren();
    if (selectedIds.length === 0) {
      featSelectedList.appendChild(el("p", "bg-inline-empty", T("admin.bangumi.featuredEmptySelected")));
    } else {
      selectedIds.forEach(function (id, index) {
        var item = state.itemById[id];
        if (!item) return;
        var row = el("div", "bg-slot-row");
        row.setAttribute("data-show-id", id);
        row.appendChild(el("span", "bg-slot-no", pad2(index + 1)));
        row.appendChild(createThumb(item));

        var info = el("div", "bg-item-info");
        info.appendChild(el("span", "bg-item-title", item.title));
        info.appendChild(
          el("span", "bg-item-meta", typeLabel(item.subjectType) + " · " + scoreText(item.score))
        );
        row.appendChild(info);

        var acts = el("div", "bg-row-acts");
        var upBtn = el("button", "bg-mini-btn", T("admin.bangumi.actMoveUp"));
        upBtn.type = "button";
        upBtn.disabled = index === 0;
        upBtn.addEventListener("click", function () {
          var copy = selectedIds.slice();
          var tmp = copy[index - 1];
          copy[index - 1] = copy[index];
          copy[index] = tmp;
          setFeaturedList(scope, copy);
        });
        acts.appendChild(upBtn);

        var downBtn = el("button", "bg-mini-btn", T("admin.bangumi.actMoveDown"));
        downBtn.type = "button";
        downBtn.disabled = index === selectedIds.length - 1;
        downBtn.addEventListener("click", function () {
          var copy = selectedIds.slice();
          var tmp = copy[index + 1];
          copy[index + 1] = copy[index];
          copy[index] = tmp;
          setFeaturedList(scope, copy);
        });
        acts.appendChild(downBtn);

        var rmBtn = el("button", "bg-mini-btn bg-mini-btn--danger", T("admin.bangumi.actRemove"));
        rmBtn.type = "button";
        rmBtn.addEventListener("click", function () {
          setFeaturedList(scope, selectedIds.filter(function (entryId) { return entryId !== id; }));
        });
        acts.appendChild(rmBtn);

        row.appendChild(acts);
        featSelectedList.appendChild(row);
      });
    }

    // 候选池：分类栏显示本类全部未选；总览栏只显示可见分类已选中的作品
    var selectedSet = {};
    selectedIds.forEach(function (id) { selectedSet[id] = true; });
    var visibleTypes = getVisibleTypes();
    var candidates = [];

    if (scope === "overview") {
      visibleTypes.forEach(function (type) {
        (state.featured.byType[type] || []).forEach(function (id) {
          var item = state.itemById[id];
          if (!item || selectedSet[id]) return;
          if (!matchesSearch(item, state.featuredQuery)) return;
          candidates.push(item);
        });
      });
    } else {
      state.items.forEach(function (item) {
        if ((item.subjectType || "anime") !== scope) return;
        if (selectedSet[item.id]) return;
        if (!matchesSearch(item, state.featuredQuery)) return;
        candidates.push(item);
      });
    }

    featCandidateList.replaceChildren();
    var isFull = selectedIds.length >= featuredMax;
    if (candidates.length === 0) {
      var hasCategoryPicks = SUBJECT_TYPES.some(function (type) {
        return (state.featured.byType[type] || []).length > 0;
      });
      featCandidateList.appendChild(
        el(
          "p",
          "bg-inline-empty",
          scope === "overview" && !hasCategoryPicks
            ? T("admin.bangumi.featuredEmptyOverviewCandidates")
            : T("admin.bangumi.featuredEmptyCandidates")
        )
      );
    } else {
      var frag = document.createDocumentFragment();
      candidates.forEach(function (item) {
        var row = el("div", "bg-cand-row");
        row.setAttribute("data-show-id", item.id);
        row.appendChild(createThumb(item));

        var info = el("div", "bg-item-info");
        info.appendChild(el("span", "bg-item-title", item.title));
        info.appendChild(
          el("span", "bg-item-meta", typeLabel(item.subjectType) + " · " + scoreText(item.score))
        );
        row.appendChild(info);

        var addBtn = el(
          "button",
          isFull ? "bg-mini-btn" : "bg-mini-btn bg-mini-btn--pink",
          isFull ? T("admin.bangumi.featuredFull") : T("admin.bangumi.featuredAdd")
        );
        addBtn.type = "button";
        addBtn.disabled = isFull;
        addBtn.addEventListener("click", function () {
          if (selectedIds.length >= featuredMax) return;
          setFeaturedList(scope, selectedIds.concat([item.id]));
        });
        row.appendChild(addBtn);
        frag.appendChild(row);
      });
      featCandidateList.appendChild(frag);
    }
  }

  function saveFeatured() {
    if (state.featuredSaving) return;
    var auth = window.MyonAdminToken;
    var token = auth ? auth.read() : "";
    if (!token && !(auth && auth.isAccessMode())) {
      toast(T("admin.bangumi.saveNeedToken"));
      return;
    }
    state.featuredSaving = true;
    paintFeaturedState();

    var headers = { accept: "application/json", "content-type": "application/json" };
    if (token) headers["x-admin-token"] = token;

    fetch(featuredSaveApi, {
      method: "PUT",
      headers: headers,
      credentials: "same-origin",
      body: JSON.stringify({
        overview: state.featured.overview,
        byType: state.featured.byType
      })
    })
      .then(function (response) {
        return readJson(response).then(function (body) { return { response: response, body: body }; });
      })
      .then(function (result) {
        if (result.response.status === 401) {
          toast(T("admin.bangumi.syncAuthFail"));
          return;
        }
        if (result.response.status === 503) {
          toast(T("admin.bangumi.syncReadOnly"));
          return;
        }
        if (!result.response.ok) {
          toast(result.body.message || T("admin.bangumi.saveFailed"));
          return;
        }
        applyFeaturedPayload(result.body);
        updateTabCounts();
        refreshRecordBadges();
        renderFeaturedPane();
        toast(T("admin.bangumi.saved", { name: T("common.bangumi.featured") }));
      })
      .catch(function (error) {
        console.error("[admin-bangumi] 保存推荐条目失败", error);
        toast(T("admin.bangumi.saveFailed"));
      })
      .finally(function () {
        state.featuredSaving = false;
        paintFeaturedState();
      });
  }

  /* ==========================================================================
     子页 3：作品排行（交互式横向表格 + 骑线跨档 + 底部固定作品池 + 随机小幅偏移）
     ========================================================================== */

  function getRankCatData(type) {
    if (!state.ranking.byType[type]) {
      state.ranking.byType[type] = { tiers: {}, boundaries: {} };
    }
    var data = state.ranking.byType[type];
    if (!data.tiers) data.tiers = {};
    if (!data.boundaries) data.boundaries = {};
    state.ranking.tiers.forEach(function (tier) {
      if (!Array.isArray(data.tiers[tier.id])) data.tiers[tier.id] = [];
    });
    return data;
  }

  function rankCategoryCount(type) {
    var data = getRankCatData(type);
    var tiers = state.ranking.tiers;
    var sum = 0;
    tiers.forEach(function (tier, idx) {
      sum += (data.tiers[tier.id] || []).filter(function (id) { return !!state.itemById[id]; }).length;
      if (idx < tiers.length - 1) {
        var bKey = boundaryKey(tier.id, tiers[idx + 1].id);
        sum += (data.boundaries[bKey] || []).filter(function (id) { return !!state.itemById[id]; }).length;
      }
    });
    return sum;
  }

  function locateShowInRanking(type, showId) {
    var data = getRankCatData(type);
    var tiers = state.ranking.tiers;
    for (var i = 0; i < tiers.length; i += 1) {
      var list = data.tiers[tiers[i].id] || [];
      var idx = list.indexOf(showId);
      if (idx !== -1) {
        return { kind: "tier", key: tiers[i].id, index: idx, list: list };
      }
      if (i < tiers.length - 1) {
        var bKey = boundaryKey(tiers[i].id, tiers[i + 1].id);
        var bList = data.boundaries[bKey] || [];
        var bIdx = bList.indexOf(showId);
        if (bIdx !== -1) {
          return { kind: "boundary", key: bKey, index: bIdx, list: bList };
        }
      }
    }
    return { kind: "pool", key: null, index: -1, list: null };
  }

  function removeShowFromRanking(type, showId) {
    var data = getRankCatData(type);
    Object.keys(data.tiers).forEach(function (k) {
      data.tiers[k] = (data.tiers[k] || []).filter(function (id) { return id !== showId; });
    });
    Object.keys(data.boundaries).forEach(function (k) {
      data.boundaries[k] = (data.boundaries[k] || []).filter(function (id) { return id !== showId; });
    });
  }

  function moveShowToRankTarget(type, showId, target) {
    if (!state.itemById[showId]) return false;
    var current = locateShowInRanking(type, showId);
    if (target.kind === "pool") {
      if (current.kind === "pool") return false;
      removeShowFromRanking(type, showId);
      markRankingDirty();
      return true;
    }

    var data = getRankCatData(type);
    var targetList = target.kind === "tier"
      ? (data.tiers[target.key] || (data.tiers[target.key] = []))
      : (data.boundaries[target.key] || (data.boundaries[target.key] = []));

    var insertAt = typeof target.index === "number" ? target.index : targetList.length;

    // 同一容器内拖动排序：insertAt 基于剔除当前项后的剩余列表计算
    if (current.kind === target.kind && current.key === target.key) {
      var nextIdx = Math.max(0, Math.min(targetList.length - 1, insertAt));
      if (nextIdx === current.index) return false;
      targetList.splice(current.index, 1);
      targetList.splice(nextIdx, 0, showId);
      markRankingDirty();
      return true;
    }

    removeShowFromRanking(type, showId);
    targetList = target.kind === "tier"
      ? (data.tiers[target.key] || (data.tiers[target.key] = []))
      : (data.boundaries[target.key] || (data.boundaries[target.key] = []));
    insertAt = Math.max(0, Math.min(targetList.length, insertAt));
    targetList.splice(insertAt, 0, showId);
    markRankingDirty();
    return true;
  }

  function cleanupOrphanRankBoundaries() {
    var valid = {};
    var tiers = state.ranking.tiers;
    for (var i = 0; i < tiers.length - 1; i += 1) {
      valid[boundaryKey(tiers[i].id, tiers[i + 1].id)] = true;
    }
    SUBJECT_TYPES.forEach(function (type) {
      var data = getRankCatData(type);
      Object.keys(data.boundaries).forEach(function (bKey) {
        if (!valid[bKey]) delete data.boundaries[bKey];
      });
    });
  }

  function markRankingDirty() {
    state.rankingDirty = true;
    updateTabCounts();
    refreshRecordBadges();
    renderRankingPane();
  }

  function paintRankingState() {
    if (!rankStateEl) return;
    if (state.rankingSaving) {
      rankStateEl.textContent = T("common.actions.saving");
      rankStateEl.classList.add("is-dirty");
    } else if (state.rankingDirty) {
      rankStateEl.textContent = T("admin.bangumi.stateDirty");
      rankStateEl.classList.add("is-dirty");
    } else {
      rankStateEl.textContent = T("admin.bangumi.stateClean");
      rankStateEl.classList.remove("is-dirty");
    }
    if (rankSaveBtn) {
      rankSaveBtn.disabled = state.rankingSaving;
      rankSaveBtn.textContent = state.rankingSaving
        ? T("common.actions.saving")
        : T("common.actions.save");
    }
  }

  function insertRankTierAfter(index) {
    if (state.ranking.tiers.length >= tierMax) return;
    var newId = "tier_" + Date.now().toString(36) + "_" + Math.floor(Math.random() * 1000).toString(36);
    var pos = typeof index === "number" ? index + 1 : state.ranking.tiers.length;
    state.ranking.tiers.splice(pos, 0, {
      id: newId,
      name: T("admin.bangumi.rankingTierDefaultName")
    });
    SUBJECT_TYPES.forEach(function (type) {
      var data = getRankCatData(type);
      data.tiers[newId] = [];
    });
    cleanupOrphanRankBoundaries();
    state.rankEditingTierId = newId;
    markRankingDirty();
  }

  function deleteRankTier(tierId) {
    if (state.ranking.tiers.length <= tierMin) return;
    state.ranking.tiers = state.ranking.tiers.filter(function (tier) { return tier.id !== tierId; });
    SUBJECT_TYPES.forEach(function (type) {
      var data = getRankCatData(type);
      delete data.tiers[tierId];
    });
    cleanupOrphanRankBoundaries();
    if (state.rankSelectedShowId && locateShowInRanking(state.rankCat, state.rankSelectedShowId).kind === "pool") {
      state.rankSelectedShowId = null;
    }
    markRankingDirty();
  }

  function reorderRankTier(fromIndex, toIndex) {
    if (fromIndex === toIndex) return;
    var tiers = state.ranking.tiers;
    if (fromIndex < 0 || fromIndex >= tiers.length || toIndex < 0 || toIndex > tiers.length) return;
    var moved = tiers.splice(fromIndex, 1)[0];
    var adjustedTo = fromIndex < toIndex ? toIndex - 1 : toIndex;
    tiers.splice(adjustedTo, 0, moved);
    cleanupOrphanRankBoundaries();
    markRankingDirty();
  }

  function createRankCoverEl(item) {
    var cover = el("div", "bg-rt-cover");
    cover.setAttribute("data-missing-label", T("common.media.noCover"));
    var src = coverUrl(item);
    if (src) {
      var img = document.createElement("img");
      img.src = src;
      img.alt = T("admin.bangumi.coverAlt", { title: item.title });
      img.loading = "lazy";
      img.decoding = "async";
      img.draggable = false;
      img.addEventListener("error", function () {
        img.remove();
        cover.classList.add("is-missing");
      }, { once: true });
      cover.appendChild(img);
    } else {
      cover.classList.add("is-missing");
    }
    return cover;
  }

  function createRankCard(item, opts) {
    var isBoundary = !!(opts && opts.isBoundary);
    var isPool = !!(opts && opts.isPool);
    var card = el(
      "article",
      "bg-rt-card" +
        (isBoundary ? " bg-rt-card--boundary" : "") +
        (isPool ? " bg-rt-pool-card" : "") +
        (state.rankSelectedShowId === item.id ? " is-selected" : "")
    );
    var origTitle = originalTitleOf(item);
    card.setAttribute("data-show-id", item.id);
    card.setAttribute("tabindex", state.rankPreview ? "-1" : "0");
    card.setAttribute("aria-label", isPool ? item.title : origTitle);

    if (opts && typeof opts.zIndex === "number") {
      card.style.setProperty("--card-z", String(opts.zIndex));
    }
    if (!isPool) {
      var scatter = cardScatter(item.id);
      card.style.setProperty("--tx", scatter.tx + "px");
      card.style.setProperty("--ty", scatter.ty + "px");
      card.style.setProperty("--rot", scatter.rot + "deg");
    }

    var cover = createRankCoverEl(item);
    if (isPool) {
      card.appendChild(cover);
      card.appendChild(el("div", "bg-rt-pool-title", item.title));
      var meta = el("div", "bg-rt-pool-meta");
      meta.appendChild(el("span", null, statusLabel(item.status)));
      meta.appendChild(
        el(
          "span",
          "bg-rt-pool-score",
          typeof item.score === "number" && isFinite(item.score)
            ? "★" + Number(item.score).toFixed(0)
            : T("admin.bangumi.rankingScoreUnrated")
        )
      );
      card.appendChild(meta);
    } else {
      cover.appendChild(el("div", "bg-rt-title-overlay", origTitle));
      card.appendChild(cover);
    }

    if (!state.rankPreview) {
      card.addEventListener("pointerdown", function (event) {
        startRankCardPointer(event, item.id, card);
      });
      card.addEventListener("keydown", function (event) {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          toggleRankSelect(item.id);
        }
      });
    }
    return card;
  }

  function positionRankPopover() {
    if (!rankPickPopover || !state.rankSelectedShowId || rankPickPopover.hidden) return;
    var anchor = paneRankingEl
      ? paneRankingEl.querySelector('.bg-rt-card[data-show-id="' + state.rankSelectedShowId + '"]')
      : null;
    if (!anchor) {
      rankPickPopover.hidden = true;
      return;
    }
    var rect = anchor.getBoundingClientRect();
    var popW = rankPickPopover.offsetWidth || 160;
    var popH = rankPickPopover.offsetHeight || 36;
    var pad = 10;
    var gap = 8;

    var preferAbove = rect.bottom + gap + popH > window.innerHeight - pad;
    var top = preferAbove ? rect.top - popH - gap : rect.bottom + gap;
    top = Math.max(pad, Math.min(window.innerHeight - popH - pad, top));

    var left = rect.left + rect.width / 2 - popW / 2;
    left = Math.max(pad, Math.min(window.innerWidth - popW - pad, left));

    rankPickPopover.style.left = Math.round(left) + "px";
    rankPickPopover.style.top = Math.round(top) + "px";
  }

  function renderRankPopover() {
    if (!rankPickPopover) return;
    var id = state.rankSelectedShowId;
    var active = state.tab === "ranking" && !!id && !state.rankPreview && !!state.itemById[id];
    document.body.classList.toggle("is-rt-pick-mode", active);
    rankPickPopover.hidden = !active;
    if (!active) return;

    var loc = locateShowInRanking(state.rankCat, id);
    var onBoard = loc.kind === "tier" || loc.kind === "boundary";
    if (rankPickHint) rankPickHint.hidden = onBoard;
    if (rankPickLeft) {
      rankPickLeft.hidden = !onBoard;
      rankPickLeft.disabled = !onBoard || loc.index <= 0;
    }
    if (rankPickRight) {
      rankPickRight.hidden = !onBoard;
      rankPickRight.disabled = !onBoard || loc.index >= loc.list.length - 1;
    }
    if (rankPickRemove) rankPickRemove.hidden = !onBoard;
    positionRankPopover();
  }

  function toggleRankSelect(showId) {
    if (state.rankPreview) return;
    state.rankSelectedShowId = state.rankSelectedShowId === showId ? null : showId;
    renderRankingBoardAndPool();
    renderRankPopover();
  }

  function renderRankingBoardAndPool() {
    if (!rankBoard || !rankPool) return;
    var cat = state.rankCat;
    var tiers = state.ranking.tiers;
    var catData = getRankCatData(cat);

    var rankCatChips = rankCatTabsEl
      ? rankCatTabsEl.querySelectorAll(".bg-scope-chip[data-rank-cat]")
      : [];
    Array.prototype.forEach.call(rankCatChips, function (chip) {
      var chipCat = chip.getAttribute("data-rank-cat") || "anime";
      var on = chipCat === cat;
      chip.classList.toggle("is-on", on);
      chip.setAttribute("aria-pressed", on ? "true" : "false");
      var badge = chip.querySelector("[data-rank-cat-count]");
      if (badge) badge.textContent = String(rankCategoryCount(chipCat));
    });

    var rankedSet = {};
    var totalRanked = 0;
    var boundaryTotal = 0;
    rankBoard.replaceChildren();

    tiers.forEach(function (tier, tierIdx) {
      var ids = (catData.tiers[tier.id] || []).filter(function (id) { return !!state.itemById[id]; });
      ids.forEach(function (id) { rankedSet[id] = true; });
      totalRanked += ids.length;

      var row = el("div", "bg-rt-row");
      row.setAttribute("data-tier-id", tier.id);
      row.setAttribute("data-row-index", String(tierIdx));
      row.setAttribute("data-rank-tone", tierTone(tierIdx, tiers.length));

      // 左侧表头列
      var head = el("div", "bg-rt-head");
      head.appendChild(el("span", "bg-rt-no", pad2(tierIdx + 1)));
      head.appendChild(el("span", "bg-rt-count", String(ids.length)));

      if (state.rankEditingTierId === tier.id && !state.rankPreview) {
        var input = document.createElement("input");
        input.type = "text";
        input.className = "bg-rt-name-input";
        input.maxLength = 16;
        input.value = tier.name;
        input.setAttribute("aria-label", T("admin.bangumi.rankingTierPlaceholder"));
        var committed = false;
        function commitTierName(cancel) {
          if (committed) return;
          committed = true;
          state.rankEditingTierId = null;
          if (!cancel) {
            var next = input.value.trim();
            if (next && next !== tier.name) {
              tier.name = next;
              state.rankingDirty = true;
              paintRankingState();
              refreshRecordBadges();
            }
          }
          renderRankingBoardAndPool();
          renderRankPopover();
        }
        input.addEventListener("keydown", function (event) {
          if (event.key === "Enter") {
            event.preventDefault();
            commitTierName(false);
          } else if (event.key === "Escape") {
            event.preventDefault();
            commitTierName(true);
          }
        });
        input.addEventListener("blur", function () { commitTierName(false); });
        head.appendChild(input);
        setTimeout(function () {
          input.focus();
          input.select();
        }, 0);
      } else {
        var nameBtn = el("button", "bg-rt-name-btn", (tier.name || "").trim() || "—");
        nameBtn.type = "button";
        nameBtn.setAttribute("aria-label", T("admin.bangumi.rankingTierEditAria", { name: tier.name }));
        nameBtn.addEventListener("click", function () {
          if (state.rankPreview) return;
          state.rankEditingTierId = tier.id;
          renderRankingBoardAndPool();
        });
        head.appendChild(nameBtn);
      }

      var ops = el("div", "bg-rt-ops");
      var dragBtn = el("button", "bg-rt-op bg-rt-op--drag", "⋮⋮");
      dragBtn.type = "button";
      dragBtn.setAttribute("aria-label", T("admin.bangumi.rankingTierDragAria", { name: tier.name }));
      dragBtn.disabled = tiers.length <= 1;
      dragBtn.addEventListener("pointerdown", function (event) {
        startRankTierReorder(event, tierIdx, tier);
      });
      ops.appendChild(dragBtn);

      var insBtn = el("button", "bg-rt-op", "＋");
      insBtn.type = "button";
      insBtn.setAttribute("aria-label", T("admin.bangumi.rankingTierInsertAria", { name: tier.name }));
      insBtn.disabled = tiers.length >= tierMax;
      insBtn.addEventListener("click", function () { insertRankTierAfter(tierIdx); });
      ops.appendChild(insBtn);

      var delBtn = el("button", "bg-rt-op", "×");
      delBtn.type = "button";
      delBtn.setAttribute("aria-label", T("admin.bangumi.rankingTierDeleteAria", { name: tier.name }));
      delBtn.disabled = tiers.length <= tierMin;
      delBtn.addEventListener("click", function () { deleteRankTier(tier.id); });
      ops.appendChild(delBtn);

      head.appendChild(ops);
      row.appendChild(head);

      // 右侧正档托盘
      var tray = el("div", "bg-rt-tray" + (state.rankSelectedShowId ? " is-pick-ready" : ""));
      tray.setAttribute("data-drop-kind", "tier");
      tray.setAttribute("data-drop-key", tier.id);
      tray.setAttribute("data-row-index", String(tierIdx));
      tray.addEventListener("click", function (event) {
        if (!state.rankSelectedShowId || state.rankPreview) return;
        if (event.target.closest(".bg-rt-card")) return;
        moveShowToRankTarget(cat, state.rankSelectedShowId, { kind: "tier", key: tier.id });
        state.rankSelectedShowId = null;
        renderRankingPane();
      });

      var baseZ = 10 + tierIdx * 4;
      ids.forEach(function (showId) {
        tray.appendChild(createRankCard(state.itemById[showId], { zIndex: baseZ }));
      });
      row.appendChild(tray);

      // 相邻两档之间的骑线层
      if (tierIdx < tiers.length - 1) {
        var nextTier = tiers[tierIdx + 1];
        var bKey = boundaryKey(tier.id, nextTier.id);
        var bIds = (catData.boundaries[bKey] || []).filter(function (id) { return !!state.itemById[id]; });
        bIds.forEach(function (id) { rankedSet[id] = true; });
        totalRanked += bIds.length;
        boundaryTotal += bIds.length;

        var bLayer = el("div", "bg-rt-boundary" + (bIds.length > 0 ? " has-items" : ""));
        bLayer.setAttribute("data-drop-kind", "boundary");
        bLayer.setAttribute("data-drop-key", bKey);
        bLayer.setAttribute("data-after-index", String(tierIdx));

        var rail = el("div", "bg-rt-boundary-rail");
        rail.addEventListener("click", function (event) {
          if (!state.rankSelectedShowId || state.rankPreview) return;
          event.stopPropagation();
          moveShowToRankTarget(cat, state.rankSelectedShowId, { kind: "boundary", key: bKey });
          state.rankSelectedShowId = null;
          renderRankingPane();
        });
        bLayer.appendChild(rail);

        var bItems = el("div", "bg-rt-boundary-items");
        bItems.setAttribute("data-boundary-items", bKey);
        var bZ = 12 + tierIdx * 4;
        bIds.forEach(function (showId) {
          bItems.appendChild(createRankCard(state.itemById[showId], { isBoundary: true, zIndex: bZ }));
        });
        bLayer.appendChild(bItems);
        row.appendChild(bLayer);
      }

      rankBoard.appendChild(row);
    });

    if (rankTierAddBtn) rankTierAddBtn.disabled = tiers.length >= tierMax;
    if (rankBoardSummary) {
      rankBoardSummary.textContent =
        boundaryTotal > 0
          ? T("admin.bangumi.rankingBoardSummaryBoundary", {
              type: typeLabel(cat),
              tiers: tiers.length,
              ranked: totalRanked,
              boundary: boundaryTotal
            })
          : T("admin.bangumi.rankingBoardSummary", {
              type: typeLabel(cat),
              tiers: tiers.length,
              ranked: totalRanked
            });
    }

    // 渲染底部未入榜作品池
    var poolAll = state.items.filter(function (item) {
      return (item.subjectType || "anime") === cat && !rankedSet[item.id];
    });
    var filtered = poolAll.filter(function (item) {
      if (state.rankStatusFilter !== "all" && item.status !== state.rankStatusFilter) return false;
      if (state.rankScoreFilter === "9" && !(typeof item.score === "number" && item.score >= 9)) return false;
      if (state.rankScoreFilter === "8" && !(typeof item.score === "number" && item.score >= 8)) return false;
      if (!matchesSearch(item, state.rankQuery)) return false;
      return true;
    });
    if (state.rankScoreFilter === "sort-desc") {
      filtered = filtered.slice().sort(function (a, b) {
        return (b.score || 0) - (a.score || 0);
      });
    }

    if (rankPoolHeading) {
      rankPoolHeading.textContent = T("admin.bangumi.rankingPoolTitle", { count: filtered.length });
    }
    rankPool.replaceChildren();
    if (filtered.length === 0) {
      rankPool.appendChild(el("p", "bg-inline-empty", T("admin.bangumi.rankingEmptyPool")));
    } else {
      var frag = document.createDocumentFragment();
      filtered.forEach(function (item) {
        frag.appendChild(createRankCard(item, { isPool: true, zIndex: 1 }));
      });
      rankPool.appendChild(frag);
    }
  }

  function renderRankingPane() {
    paintRankingState();
    renderRankingBoardAndPool();
    renderRankPopover();
  }

  /* ---------- Pointer Events 拖拽引擎（作品卡 + 骑线 + 水平排序） ---------- */
  var rankCardDrag = null;
  var rankAutoScrollRaf = null;
  var rankAutoScrollVel = 0;
  var rankAutoScrollEdgeSince = 0;
  var RANK_SCROLL_DWELL_MS = 220;

  function clearRankDropHighlights() {
    document.querySelectorAll(".bg-rt-tray.is-drop-target, .bg-rt-boundary.is-drop-target, .bg-rt-pool-dock.is-drop-target")
      .forEach(function (node) { node.classList.remove("is-drop-target"); });
    if (rankDropCaret) rankDropCaret.style.display = "none";
  }

  function computeRankInsert(containerEl, clientX, clientY, draggedShowId) {
    var cards = Array.prototype.slice
      .call(containerEl.querySelectorAll(":scope > .bg-rt-card"))
      .filter(function (c) { return c.getAttribute("data-show-id") !== draggedShowId; });

    if (cards.length === 0) {
      var rect = containerEl.getBoundingClientRect();
      return {
        index: 0,
        caretX: rect.left + 12,
        caretTop: rect.top + 12,
        caretHeight: Math.max(84, Math.min(116, rect.height - 24))
      };
    }

    var items = cards.map(function (card, idx) {
      var r = card.getBoundingClientRect();
      return { idx: idx, rect: r, midX: r.left + r.width / 2, midY: r.top + r.height / 2 };
    });

    var bestDist = Infinity;
    var targetY = items[0].midY;
    items.forEach(function (it) {
      var d = Math.abs(clientY - it.midY);
      if (d < bestDist) {
        bestDist = d;
        targetY = it.midY;
      }
    });

    var rowItems = items.filter(function (it) {
      return Math.abs(it.midY - targetY) < it.rect.height * 0.55;
    });

    var last = rowItems[rowItems.length - 1];
    var insertIndex = last.idx + 1;
    var caretRect = last.rect;
    var placeAfter = true;

    for (var i = 0; i < rowItems.length; i += 1) {
      if (clientX < rowItems[i].midX) {
        insertIndex = rowItems[i].idx;
        caretRect = rowItems[i].rect;
        placeAfter = false;
        break;
      }
    }

    return {
      index: insertIndex,
      caretX: placeAfter ? caretRect.right + 4 : caretRect.left - 8,
      caretTop: caretRect.top,
      caretHeight: caretRect.height
    };
  }

  function hitTestRankDrop(clientX, clientY, draggedShowId) {
    if (rankPoolDock) {
      var poolRect = rankPoolDock.getBoundingClientRect();
      if (clientY >= poolRect.top && clientY <= poolRect.bottom && clientX >= poolRect.left && clientX <= poolRect.right) {
        return { kind: "pool", el: rankPoolDock };
      }
    }

    if (!rankBoard) return null;
    var rows = Array.prototype.slice.call(rankBoard.querySelectorAll(".bg-rt-row"));
    var BOUNDARY_BAND = 22;

    for (var i = 0; i < rows.length - 1; i += 1) {
      var rowRect = rows[i].getBoundingClientRect();
      var trayEl = rows[i].querySelector(".bg-rt-tray");
      var trayRect = trayEl.getBoundingClientRect();
      if (
        clientX >= trayRect.left - 16 &&
        clientX <= trayRect.right + 16 &&
        Math.abs(clientY - rowRect.bottom) <= BOUNDARY_BAND
      ) {
        var bLayer = rows[i].querySelector(".bg-rt-boundary");
        var bItems = bLayer.querySelector(".bg-rt-boundary-items");
        var bKey = bLayer.getAttribute("data-drop-key");
        var ins = computeRankInsert(bItems, clientX, rowRect.bottom, draggedShowId);
        if (bItems.querySelectorAll(".bg-rt-card:not(.is-drag-source)").length === 0) {
          ins.caretX = trayRect.left + 14;
          ins.caretTop = rowRect.bottom - 56;
          ins.caretHeight = 112;
        }
        return {
          kind: "boundary",
          key: bKey,
          index: ins.index,
          el: bLayer,
          caretX: ins.caretX,
          caretTop: ins.caretTop,
          caretHeight: ins.caretHeight
        };
      }
    }

    for (var j = 0; j < rows.length; j += 1) {
      var rr = rows[j].getBoundingClientRect();
      if (clientY >= rr.top && clientY <= rr.bottom && clientX >= rr.left && clientX <= rr.right) {
        var tray = rows[j].querySelector(".bg-rt-tray");
        var tierId = rows[j].getAttribute("data-tier-id");
        var tIns = computeRankInsert(tray, clientX, clientY, draggedShowId);
        return {
          kind: "tier",
          key: tierId,
          index: tIns.index,
          el: tray,
          caretX: tIns.caretX,
          caretTop: tIns.caretTop,
          caretHeight: tIns.caretHeight
        };
      }
    }
    return null;
  }

  function applyRankDropPreview(clientX, clientY) {
    if (!rankCardDrag) return;
    var hit = hitTestRankDrop(clientX, clientY, rankCardDrag.showId);
    rankCardDrag.target = hit;
    clearRankDropHighlights();
    if (!hit) return;
    hit.el.classList.add("is-drop-target");
    if (rankDropCaret && (hit.kind === "tier" || hit.kind === "boundary")) {
      rankDropCaret.style.display = "block";
      rankDropCaret.style.left = Math.round(hit.caretX) + "px";
      rankDropCaret.style.top = Math.round(hit.caretTop) + "px";
      rankDropCaret.style.height = Math.round(hit.caretHeight) + "px";
    }
  }

  function updateRankAutoScroll(clientY) {
    var topEdge = 80;
    var bottomEdge = rankPoolDock ? rankPoolDock.getBoundingClientRect().top : window.innerHeight;
    var band = 40;
    var vel = 0;
    if (clientY < topEdge + band && clientY >= topEdge - 20) {
      vel = -10;
    } else if (clientY > bottomEdge - band && clientY < bottomEdge) {
      vel = 10;
    }
    if (vel === 0) {
      rankAutoScrollVel = 0;
      rankAutoScrollEdgeSince = 0;
      return;
    }
    var now = performance.now();
    if (!rankAutoScrollEdgeSince) rankAutoScrollEdgeSince = now;
    rankAutoScrollVel = vel;
    if (!rankAutoScrollRaf) rankAutoScrollRaf = requestAnimationFrame(stepRankAutoScroll);
  }

  function stepRankAutoScroll() {
    rankAutoScrollRaf = null;
    if (!rankCardDrag || !rankCardDrag.active || rankAutoScrollVel === 0) return;
    if (performance.now() - rankAutoScrollEdgeSince >= RANK_SCROLL_DWELL_MS) {
      window.scrollBy(0, rankAutoScrollVel);
      applyRankDropPreview(rankCardDrag.lastX, rankCardDrag.lastY);
    }
    rankAutoScrollRaf = requestAnimationFrame(stepRankAutoScroll);
  }

  function startRankCardPointer(event, showId, cardEl) {
    if (event.button !== 0 && event.pointerType === "mouse") return;
    if (event.target.closest("button")) return;
    var rect = cardEl.getBoundingClientRect();
    rankCardDrag = {
      showId: showId,
      sourceEl: cardEl,
      startX: event.clientX,
      startY: event.clientY,
      lastX: event.clientX,
      lastY: event.clientY,
      offsetX: event.clientX - rect.left,
      offsetY: event.clientY - rect.top,
      width: rect.width,
      active: false,
      ghost: null,
      target: null
    };
    window.addEventListener("pointermove", onRankCardMove);
    window.addEventListener("pointerup", onRankCardUp);
    window.addEventListener("pointercancel", cleanupRankCardDrag);
  }

  function onRankCardMove(event) {
    if (!rankCardDrag) return;
    rankCardDrag.lastX = event.clientX;
    rankCardDrag.lastY = event.clientY;
    if (!rankCardDrag.active) {
      if (Math.hypot(event.clientX - rankCardDrag.startX, event.clientY - rankCardDrag.startY) < 6) return;
      rankCardDrag.active = true;
      document.body.classList.add("is-rt-dragging-card");
      rankCardDrag.sourceEl.classList.add("is-drag-source");

      var ghost = rankCardDrag.sourceEl.cloneNode(true);
      ghost.classList.remove("is-drag-source", "is-selected");
      ghost.classList.add("bg-rt-drag-ghost");
      ghost.style.width = rankCardDrag.width + "px";
      document.body.appendChild(ghost);
      rankCardDrag.ghost = ghost;
    }
    event.preventDefault();
    var gx = event.clientX - rankCardDrag.offsetX;
    var gy = event.clientY - rankCardDrag.offsetY;
    rankCardDrag.ghost.style.transform = "translate3d(" + Math.round(gx) + "px," + Math.round(gy) + "px,0) rotate(-1.5deg)";
    updateRankAutoScroll(event.clientY);
    applyRankDropPreview(event.clientX, event.clientY);
  }

  function cleanupRankCardDrag() {
    window.removeEventListener("pointermove", onRankCardMove);
    window.removeEventListener("pointerup", onRankCardUp);
    window.removeEventListener("pointercancel", cleanupRankCardDrag);
    rankAutoScrollVel = 0;
    rankAutoScrollEdgeSince = 0;
    if (rankAutoScrollRaf) {
      cancelAnimationFrame(rankAutoScrollRaf);
      rankAutoScrollRaf = null;
    }
    document.body.classList.remove("is-rt-dragging-card");
    clearRankDropHighlights();
    if (rankCardDrag && rankCardDrag.sourceEl) rankCardDrag.sourceEl.classList.remove("is-drag-source");
    if (rankCardDrag && rankCardDrag.ghost) rankCardDrag.ghost.remove();
    rankCardDrag = null;
  }

  function onRankCardUp() {
    if (!rankCardDrag) return;
    var drag = rankCardDrag;
    cleanupRankCardDrag();
    if (!drag.active) {
      toggleRankSelect(drag.showId);
      return;
    }
    if (drag.target) {
      var changed = moveShowToRankTarget(state.rankCat, drag.showId, drag.target);
      if (changed) {
        state.rankSelectedShowId = null;
        renderRankingPane();
      }
    }
  }

  /* ---------- 等级行拖拽重排（表头 ⋮⋮ 手柄） ---------- */
  var rankTierDrag = null;

  function clearRankTierDropMarks() {
    if (!rankBoard) return;
    rankBoard.querySelectorAll(".bg-rt-row").forEach(function (r) {
      r.classList.remove("is-row-drop-before", "is-row-drop-after", "is-row-drag-source");
    });
  }

  function startRankTierReorder(event, fromIndex, tier) {
    if (event.button !== 0 && event.pointerType === "mouse") return;
    if (state.ranking.tiers.length <= 1) return;
    event.preventDefault();
    event.stopPropagation();

    var ghost = el("div", "bg-rt-tier-ghost", pad2(fromIndex + 1) + " · " + tier.name);
    document.body.appendChild(ghost);
    ghost.style.transform = "translate3d(" + (event.clientX + 12) + "px," + (event.clientY - 18) + "px,0)";
    document.body.classList.add("is-rt-dragging-tier");
    var srcRow = rankBoard ? rankBoard.querySelector('.bg-rt-row[data-row-index="' + fromIndex + '"]') : null;
    if (srcRow) srcRow.classList.add("is-row-drag-source");

    rankTierDrag = { fromIndex: fromIndex, toIndex: fromIndex, ghost: ghost };
    window.addEventListener("pointermove", onRankTierMove);
    window.addEventListener("pointerup", onRankTierUp);
    window.addEventListener("pointercancel", cleanupRankTierDrag);
  }

  function onRankTierMove(event) {
    if (!rankTierDrag || !rankBoard) return;
    rankTierDrag.ghost.style.transform = "translate3d(" + (event.clientX + 12) + "px," + (event.clientY - 18) + "px,0)";
    var rows = Array.prototype.slice.call(rankBoard.querySelectorAll(".bg-rt-row"));
    rows.forEach(function (r) { r.classList.remove("is-row-drop-before", "is-row-drop-after"); });

    var targetIndex = rows.length;
    for (var i = 0; i < rows.length; i += 1) {
      var rect = rows[i].getBoundingClientRect();
      if (event.clientY < rect.top + rect.height / 2) {
        targetIndex = i;
        rows[i].classList.add("is-row-drop-before");
        break;
      }
    }
    if (targetIndex === rows.length && rows.length > 0) {
      rows[rows.length - 1].classList.add("is-row-drop-after");
    }
    rankTierDrag.toIndex = targetIndex;
  }

  function cleanupRankTierDrag() {
    window.removeEventListener("pointermove", onRankTierMove);
    window.removeEventListener("pointerup", onRankTierUp);
    window.removeEventListener("pointercancel", cleanupRankTierDrag);
    document.body.classList.remove("is-rt-dragging-tier");
    clearRankTierDropMarks();
    if (rankTierDrag && rankTierDrag.ghost) rankTierDrag.ghost.remove();
    rankTierDrag = null;
  }

  function onRankTierUp() {
    if (!rankTierDrag) return;
    var from = rankTierDrag.fromIndex;
    var to = rankTierDrag.toIndex;
    cleanupRankTierDrag();
    reorderRankTier(from, to);
  }

  function shiftSelectedRankShow(delta) {
    if (!state.rankSelectedShowId) return;
    var loc = locateShowInRanking(state.rankCat, state.rankSelectedShowId);
    if (loc.kind !== "tier" && loc.kind !== "boundary") return;
    var targetIdx = loc.index + delta;
    if (targetIdx < 0 || targetIdx >= loc.list.length) return;
    var tmp = loc.list[targetIdx];
    loc.list[targetIdx] = loc.list[loc.index];
    loc.list[loc.index] = tmp;
    markRankingDirty();
  }

  function saveRanking() {
    if (state.rankingSaving) return;
    var auth = window.MyonAdminToken;
    var token = auth ? auth.read() : "";
    if (!token && !(auth && auth.isAccessMode())) {
      toast(T("admin.bangumi.saveNeedToken"));
      return;
    }

    var cleanTiers = [];
    for (var i = 0; i < state.ranking.tiers.length; i += 1) {
      var tier = state.ranking.tiers[i];
      var trimmed = String(tier.name || "").trim();
      if (!trimmed) {
        toast(T("admin.bangumi.rankingTierNameEmpty"));
        return;
      }
      cleanTiers.push({ id: tier.id, name: trimmed });
    }

    var byTypePayload = {};
    SUBJECT_TYPES.forEach(function (type) {
      var catData = getRankCatData(type);
      byTypePayload[type] = cleanTiers.map(function (tier, idx) {
        var bKey = idx < cleanTiers.length - 1 ? boundaryKey(tier.id, cleanTiers[idx + 1].id) : "";
        return {
          tierId: tier.id,
          showIds: (catData.tiers[tier.id] || []).filter(function (id) { return !!state.itemById[id]; }),
          boundaryShowIds: bKey
            ? (catData.boundaries[bKey] || []).filter(function (id) { return !!state.itemById[id]; })
            : []
        };
      });
    });

    state.rankingSaving = true;
    paintRankingState();

    var headers = { accept: "application/json", "content-type": "application/json" };
    if (token) headers["x-admin-token"] = token;

    fetch(rankingSaveApi, {
      method: "PUT",
      headers: headers,
      credentials: "same-origin",
      body: JSON.stringify({ tiers: cleanTiers, byType: byTypePayload })
    })
      .then(function (response) {
        return readJson(response).then(function (body) { return { response: response, body: body }; });
      })
      .then(function (result) {
        if (result.response.status === 401) {
          toast(T("admin.bangumi.syncAuthFail"));
          return;
        }
        if (result.response.status === 503) {
          toast(T("admin.bangumi.syncReadOnly"));
          return;
        }
        if (!result.response.ok) {
          toast(result.body.message || T("admin.bangumi.saveFailed"));
          return;
        }
        applyRankingPayload(result.body);
        updateTabCounts();
        refreshRecordBadges();
        renderRankingPane();
        toast(T("admin.bangumi.saved", { name: T("common.bangumi.ranking") }));
      })
      .catch(function (error) {
        console.error("[admin-bangumi] 保存作品排行失败", error);
        toast(T("admin.bangumi.saveFailed"));
      })
      .finally(function () {
        state.rankingSaving = false;
        paintRankingState();
      });
  }

  /* ==========================================================================
     同步、导出与事件绑定
     ========================================================================== */

  function renderAll() {
    renderMetrics();
    mountRows();
    renderList();
    updateTabCounts();
    if (state.tab === "featured") renderFeaturedPane();
    else if (state.tab === "ranking") renderRankingPane();
  }

  function paintTypeChips() {
    var chips = recordTypeChipsEl
      ? recordTypeChipsEl.querySelectorAll(".chip[data-type]")
      : [];
    Array.prototype.forEach.call(chips, function (chip) {
      var on = (chip.getAttribute("data-type") || "all") === state.typeFilter;
      chip.classList.toggle("is-on", on);
      chip.setAttribute("aria-pressed", on ? "true" : "false");
    });
  }

  function syncBangumi() {
    if (state.syncing) return;
    var auth = window.MyonAdminToken;
    var token = auth ? auth.read() : "";
    if (!token && !(auth && auth.isAccessMode())) {
      toast(T("admin.bangumi.syncNeedToken"));
      return;
    }
    state.syncing = true;
    if (syncBtn) syncBtn.disabled = true;
    if (syncLabel) syncLabel.textContent = T("admin.bangumi.actSyncing");

    var headers = { accept: "application/json" };
    if (token) headers["x-admin-token"] = token;

    function buildSyncUrl(params) {
      var sep = syncApi.indexOf("?") === -1 ? "?" : "&";
      var query = Object.keys(params)
        .filter(function (key) { return params[key] !== undefined && params[key] !== null && params[key] !== ""; })
        .map(function (key) { return encodeURIComponent(key) + "=" + encodeURIComponent(String(params[key])); })
        .join("&");
      return query ? syncApi + sep + query : syncApi;
    }

    function postSync(params) {
      return fetch(buildSyncUrl(params), {
        method: "POST",
        headers: headers,
        credentials: "same-origin"
      }).then(function (response) {
        return readJson(response).then(function (body) {
          return { response: response, body: body };
        });
      });
    }

    function checkSyncResult(result) {
      if (result.response.status === 401) {
        toast(T("admin.bangumi.syncAuthFail"));
        return false;
      }
      if (result.response.status === 503) {
        toast(T("admin.bangumi.syncReadOnly"));
        return false;
      }
      if (!result.response.ok || !result.body.ok) {
        toast(
          result.body.reason
            ? T("admin.bangumi.syncReason", { reason: result.body.reason })
            : T("admin.bangumi.syncFailed")
        );
        return false;
      }
      return true;
    }

    function delay(ms) {
      return new Promise(function (resolve) { setTimeout(resolve, ms); });
    }

    var BATCH_LIMIT = 15;
    var MAX_RATE_LIMIT_RETRIES = 2;

    postSync({ phase: "collections" })
      .then(function (first) {
        if (!checkSyncResult(first)) return;
        var syncedCount = first.body.synced || 0;
        var metadataTotal = first.body.metadataTotal || 0;
        if (first.body.reason === "not_configured" || metadataTotal <= 0) {
          toast(T("admin.bangumi.syncDone", { count: syncedCount }));
          return loadItems();
        }

        var cursor = null;
        var totalEnriched = 0;
        var totalProcessed = 0;
        var remainingCount = metadataTotal;
        var rateLimitRetries = 0;
        var batchSteps = 0;
        var maxBatches = Math.max(20, Math.ceil(metadataTotal / 8) + 10);

        if (syncLabel) {
          syncLabel.textContent = T("admin.bangumi.actSyncProgress", {
            done: 0,
            total: metadataTotal
          });
        }

        function runNextBatch() {
          if (batchSteps >= maxBatches) {
            return Promise.resolve(true);
          }
          batchSteps += 1;
          return postSync({
            phase: "metadata",
            cursor: cursor || undefined,
            limit: BATCH_LIMIT
          }).then(function (step) {
            if (!checkSyncResult(step)) return false;
            var body = step.body || {};
            totalEnriched += body.metadataEnriched || 0;
            totalProcessed += body.metadataProcessed || 0;
            remainingCount =
              typeof body.metadataRemaining === "number"
                ? body.metadataRemaining
                : Math.max(0, metadataTotal - totalProcessed);

            if (syncLabel) {
              syncLabel.textContent = T("admin.bangumi.actSyncProgress", {
                done: Math.min(totalProcessed, metadataTotal),
                total: metadataTotal
              });
            }

            var nextCursor = body.nextCursor || null;
            if (body.rateLimited) {
              cursor = nextCursor;
              if (rateLimitRetries >= MAX_RATE_LIMIT_RETRIES || remainingCount <= 0) {
                return true;
              }
              rateLimitRetries += 1;
              return delay(1500).then(runNextBatch);
            }
            rateLimitRetries = 0;

            if (!nextCursor || remainingCount <= 0 || nextCursor === cursor) {
              remainingCount = Math.max(0, remainingCount);
              return true;
            }
            cursor = nextCursor;
            return runNextBatch();
          });
        }

        return runNextBatch().then(function (completed) {
          if (!completed) return;
          if (remainingCount > 0) {
            toast(
              T("admin.bangumi.syncDoneWithMetaMore", {
                count: syncedCount,
                enriched: totalEnriched,
                remaining: remainingCount
              })
            );
          } else if (totalEnriched > 0) {
            toast(
              T("admin.bangumi.syncDoneWithMeta", {
                count: syncedCount,
                enriched: totalEnriched
              })
            );
          } else {
            toast(T("admin.bangumi.syncDone", { count: syncedCount }));
          }
          return loadItems();
        });
      })
      .catch(function (error) {
        console.error("[admin-bangumi] 同步失败", error);
        toast(T("admin.bangumi.syncNetworkFail"));
      })
      .finally(function () {
        state.syncing = false;
        if (syncBtn) syncBtn.disabled = false;
        if (syncLabel) syncLabel.textContent = T("admin.bangumi.actSync");
      });
  }

  function exportRecords() {
    var payload = JSON.stringify(state.items, null, 2);
    var blob = new Blob([payload], { type: "application/json" });
    var url = URL.createObjectURL(blob);
    var link = document.createElement("a");
    link.href = url;
    link.download = "myon-bangumi.json";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    toast(T("admin.bangumi.exported"));
  }

  Array.prototype.forEach.call(subtabs, function (btn) {
    btn.addEventListener("click", function () {
      var tab = btn.getAttribute("data-tab") || "records";
      switchTab(tab, true);
    });
  });

  if (recordTypeChipsEl) {
    recordTypeChipsEl.addEventListener("click", function (event) {
      var chip = event.target && event.target.closest ? event.target.closest(".chip[data-type]") : null;
      if (!chip || !recordTypeChipsEl.contains(chip)) return;
      state.typeFilter = chip.getAttribute("data-type") || "all";
      paintTypeChips();
      renderList();
    });
  }
  if (recordSearch) {
    recordSearch.addEventListener("input", function () {
      state.recordQuery = recordSearch.value;
      renderList();
    });
  }
  if (catEditToggle) {
    catEditToggle.addEventListener("click", function () {
      if (state.catEditing) closeCatEditor();
      else openCatEditor();
    });
  }
  if (catEditCancel) catEditCancel.addEventListener("click", closeCatEditor);
  if (catEditSave) catEditSave.addEventListener("click", saveCategories);
  if (syncBtn) syncBtn.addEventListener("click", syncBangumi);
  if (exportBtn) exportBtn.addEventListener("click", exportRecords);

  // 推荐条目事件
  if (featScopesEl) {
    featScopesEl.addEventListener("click", function (event) {
      var chip = event.target && event.target.closest ? event.target.closest(".bg-scope-chip[data-scope]") : null;
      if (!chip || !featScopesEl.contains(chip)) return;
      state.featuredScope = chip.getAttribute("data-scope") || "overview";
      state.featuredQuery = "";
      if (featSearch) featSearch.value = "";
      renderFeaturedPane();
    });
  }
  if (featSearch) {
    featSearch.addEventListener("input", function () {
      state.featuredQuery = featSearch.value;
      renderFeaturedPane();
    });
  }
  if (featClearScopeBtn) {
    featClearScopeBtn.addEventListener("click", function () {
      setFeaturedList(state.featuredScope, []);
    });
  }
  if (featSaveBtn) featSaveBtn.addEventListener("click", saveFeatured);

  // 作品排行事件
  if (rankTierAddBtn) {
    rankTierAddBtn.addEventListener("click", function () {
      insertRankTierAfter(state.ranking.tiers.length - 1);
    });
  }
  if (rankPreviewBtn) {
    rankPreviewBtn.addEventListener("click", function () {
      state.rankPreview = !state.rankPreview;
      if (state.rankPreview) {
        state.rankSelectedShowId = null;
        state.rankEditingTierId = null;
      }
      if (paneRankingEl) paneRankingEl.classList.toggle("is-preview", state.rankPreview);
      rankPreviewBtn.setAttribute("aria-pressed", state.rankPreview ? "true" : "false");
      rankPreviewBtn.textContent = state.rankPreview
        ? T("admin.bangumi.rankingPreviewExit")
        : T("admin.bangumi.rankingPreviewEnter");
      renderRankingPane();
    });
  }
  if (rankCatTabsEl) {
    rankCatTabsEl.addEventListener("click", function (event) {
      var chip = event.target && event.target.closest ? event.target.closest(".bg-scope-chip[data-rank-cat]") : null;
      if (!chip || !rankCatTabsEl.contains(chip)) return;
      state.rankCat = chip.getAttribute("data-rank-cat") || getVisibleTypes()[0] || "anime";
      state.rankCatUserPicked = true;
      state.rankQuery = "";
      state.rankSelectedShowId = null;
      if (rankSearch) rankSearch.value = "";
      renderRankingPane();
    });
  }
  if (rankStatusFilters) {
    rankStatusFilters.addEventListener("click", function (event) {
      var chip = event.target.closest(".bg-rt-chip");
      if (!chip) return;
      state.rankStatusFilter = chip.getAttribute("data-rank-status") || "all";
      rankStatusFilters.querySelectorAll(".bg-rt-chip").forEach(function (node) {
        var on = node.getAttribute("data-rank-status") === state.rankStatusFilter;
        node.classList.toggle("is-on", on);
        node.setAttribute("aria-pressed", on ? "true" : "false");
      });
      renderRankingBoardAndPool();
    });
  }
  if (rankScoreFilter) {
    rankScoreFilter.addEventListener("change", function () {
      state.rankScoreFilter = rankScoreFilter.value || "all";
      renderRankingBoardAndPool();
    });
  }
  if (rankSearch) {
    rankSearch.addEventListener("input", function () {
      state.rankQuery = rankSearch.value;
      renderRankingBoardAndPool();
    });
  }
  if (rankPoolCollapseBtn && rankPoolDock) {
    rankPoolCollapseBtn.addEventListener("click", function () {
      state.rankPoolCollapsed = !state.rankPoolCollapsed;
      rankPoolDock.classList.toggle("is-collapsed", state.rankPoolCollapsed);
      rankPoolCollapseBtn.textContent = state.rankPoolCollapsed
        ? T("admin.bangumi.rankingPoolExpand")
        : T("admin.bangumi.rankingPoolCollapse");
      rankPoolCollapseBtn.setAttribute("aria-expanded", state.rankPoolCollapsed ? "false" : "true");
    });
  }
  if (rankPoolResizer && rankPoolDock && paneRankingEl) {
    rankPoolResizer.addEventListener("pointerdown", function (event) {
      if (state.rankPoolCollapsed) return;
      event.preventDefault();
      var startY = event.clientY;
      var startH = rankPoolDock.getBoundingClientRect().height;
      document.body.classList.add("is-rt-resizing-pool");
      function onMove(ev) {
        var nextH = Math.max(168, Math.min(440, startH + (startY - ev.clientY)));
        paneRankingEl.style.setProperty("--rt-pool-h", Math.round(nextH) + "px");
      }
      function onUp() {
        document.body.classList.remove("is-rt-resizing-pool");
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
      }
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    });
  }
  if (rankPickLeft) rankPickLeft.addEventListener("click", function () { shiftSelectedRankShow(-1); });
  if (rankPickRight) rankPickRight.addEventListener("click", function () { shiftSelectedRankShow(1); });
  if (rankPickRemove) {
    rankPickRemove.addEventListener("click", function () {
      if (!state.rankSelectedShowId) return;
      moveShowToRankTarget(state.rankCat, state.rankSelectedShowId, { kind: "pool" });
      state.rankSelectedShowId = null;
      renderRankingPane();
    });
  }
  if (rankPickCancel) {
    rankPickCancel.addEventListener("click", function () {
      state.rankSelectedShowId = null;
      renderRankingPane();
    });
  }
  if (rankSaveBtn) rankSaveBtn.addEventListener("click", saveRanking);

  window.addEventListener("scroll", positionRankPopover, { passive: true });
  if (rankPoolWrap) rankPoolWrap.addEventListener("scroll", positionRankPopover, { passive: true });
  window.addEventListener("resize", positionRankPopover);

  document.addEventListener("pointerdown", function (event) {
    if (state.tab !== "ranking" || !state.rankSelectedShowId) return;
    if (
      event.target.closest(".bg-rt-card") ||
      event.target.closest("#rankPickPopover") ||
      event.target.closest(".bg-rt-tray") ||
      event.target.closest(".bg-rt-boundary-rail")
    ) {
      return;
    }
    state.rankSelectedShowId = null;
    renderRankingPane();
  });

  window.addEventListener("keydown", function (event) {
    if (state.tab !== "ranking") return;
    if (event.target && (event.target.tagName === "INPUT" || event.target.tagName === "TEXTAREA" || event.target.tagName === "SELECT")) {
      return;
    }
    if (event.key === "Escape") {
      if (rankCardDrag) { cleanupRankCardDrag(); return; }
      if (rankTierDrag) { cleanupRankTierDrag(); return; }
      if (state.rankPreview && rankPreviewBtn) { rankPreviewBtn.click(); return; }
      if (state.rankSelectedShowId) {
        state.rankSelectedShowId = null;
        renderRankingPane();
      }
      return;
    }
    if (!state.rankSelectedShowId || state.rankPreview) return;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      shiftSelectedRankShow(-1);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      shiftSelectedRankShow(1);
    } else if (event.key === "Backspace" || event.key === "Delete") {
      var loc = locateShowInRanking(state.rankCat, state.rankSelectedShowId);
      if (loc.kind === "tier" || loc.kind === "boundary") {
        event.preventDefault();
        if (rankPickRemove) rankPickRemove.click();
      }
    }
  });

  paintTypeChips();
  switchTab(readTabFromUrl(), false);
  loadItems();
})();
