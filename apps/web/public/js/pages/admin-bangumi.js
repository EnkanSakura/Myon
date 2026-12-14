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
    watching: T("common.bangumi.status.watching"),
    watched: T("common.bangumi.status.watched"),
    wish: T("common.bangumi.status.wish"),
    paused: T("common.bangumi.status.paused")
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
  var typeChips = document.querySelectorAll("#paneRecords .filterbar .chip[data-type]");
  var clearBtn = document.getElementById("clearFilters");

  var subtabs = document.querySelectorAll(".bg-subtab[data-tab]");
  var panes = document.querySelectorAll(".bg-pane[data-pane]");

  // 推荐条目控件
  var featScopes = document.querySelectorAll("#featScopes .bg-scope-chip[data-scope]");
  var featOverviewHint = document.getElementById("featOverviewHint");
  var featSelectedHeading = document.getElementById("featSelectedHeading");
  var featSelectedList = document.getElementById("featSelectedList");
  var featCandidateList = document.getElementById("featCandidateList");
  var featSearch = document.getElementById("featSearch");
  var featClearScopeBtn = document.getElementById("featClearScopeBtn");
  var featSaveBtn = document.getElementById("featSaveBtn");
  var featStateEl = document.getElementById("featState");

  // 作品排行控件
  var rankTierCount = document.getElementById("rankTierCount");
  var rankTierAddBtn = document.getElementById("rankTierAddBtn");
  var rankTierList = document.getElementById("rankTierList");
  var rankCatTabs = document.querySelectorAll("#rankCatTabs .bg-scope-chip[data-rank-cat]");
  var rankBoard = document.getElementById("rankBoard");
  var rankPoolHeading = document.getElementById("rankPoolHeading");
  var rankPool = document.getElementById("rankPool");
  var rankSearch = document.getElementById("rankSearch");
  var rankSaveBtn = document.getElementById("rankSaveBtn");
  var rankStateEl = document.getElementById("rankState");

  function emptyByTypeArrays() {
    return { anime: [], book: [], music: [], game: [], real: [] };
  }
  function emptyByTypeMaps() {
    return { anime: {}, book: {}, music: {}, game: {}, real: {} };
  }

  var state = {
    tab: "records",
    items: [],
    itemById: {},
    typeFilter: "all",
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
    // 作品排行草稿态
    rankCat: "anime",
    rankQuery: "",
    rankingDirty: false,
    rankingSaving: false,
    ranking: {
      tiers: DEFAULT_TIERS.map(function (tier) { return { id: tier.id, name: tier.name }; }),
      byType: emptyByTypeMaps()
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
    if (tab === "featured") renderFeaturedPane();
    else if (tab === "ranking") renderRankingPane();
  }

  function updateTabCounts() {
    setText("tabCountRecords", String(state.items.length));
    var featTotal = state.featured.overview.length;
    if (featTotal === 0) {
      SUBJECT_TYPES.forEach(function (type) {
        featTotal += (state.featured.byType[type] || []).length;
      });
    }
    setText("tabCountFeatured", String(featTotal));
    var rankTotal = 0;
    SUBJECT_TYPES.forEach(function (type) {
      var map = state.ranking.byType[type] || {};
      Object.keys(map).forEach(function (tierId) {
        rankTotal += (map[tierId] || []).length;
      });
    });
    setText("tabCountRanking", String(rankTotal));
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
    var byType = emptyByTypeMaps();
    var rawByType = (payload && payload.byType) || {};
    SUBJECT_TYPES.forEach(function (type) {
      var map = {};
      tiers.forEach(function (tier) { map[tier.id] = []; });
      var groups = Array.isArray(rawByType[type]) ? rawByType[type] : [];
      groups.forEach(function (group) {
        if (!group || !group.tier || !map[group.tier.id]) return;
        var items = Array.isArray(group.items) ? group.items : [];
        map[group.tier.id] = items.map(function (show) { return show.id; });
      });
      byType[type] = map;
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
      fetchOptionalJson(rankingApi)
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
      var byTier = state.ranking.byType[type] || {};
      Object.keys(byTier).forEach(function (tierId) {
        var name = tierNameById[tierId];
        if (!name) return;
        (byTier[tierId] || []).forEach(function (showId) {
          rankMap[showId] = name;
        });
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
      var visible = state.typeFilter === "all" || entry.type === state.typeFilter;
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
    var counts = { watched: 0, watching: 0, wish: 0, paused: 0 };
    state.items.forEach(function (item) {
      if (counts[item.status] === undefined) counts[item.status] = 0;
      counts[item.status] += 1;
    });
    setText("mWatched", String(counts.watched));
    setText("mWatching", String(counts.watching));
    setText("mWish", String(counts.wish));
    setText("mWatchedNote", counts.watched > 0 ? T("admin.bangumi.noteWatched") : T("common.bangumi.none"));
    setText("mWatchingNote", counts.watching > 0 ? T("admin.bangumi.noteWatching") : T("common.bangumi.none"));
    setText("mWishNote", counts.wish > 0 ? T("admin.bangumi.noteWish") : T("common.bangumi.none"));
    setText("pTotal", String(state.items.length));
    setText("fbCount", T("admin.bangumi.shownCount", { count: state.items.length }));
    var latest = state.items.reduce(function (result, item) {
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

    Array.prototype.forEach.call(featScopes, function (chip) {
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

    // 候选池：分类栏显示本类全部未选；总览栏只显示五类已选中的作品
    var selectedSet = {};
    selectedIds.forEach(function (id) { selectedSet[id] = true; });
    var query = state.featuredQuery.trim().toLowerCase();
    var candidates = [];

    if (scope === "overview") {
      SUBJECT_TYPES.forEach(function (type) {
        (state.featured.byType[type] || []).forEach(function (id) {
          var item = state.itemById[id];
          if (!item || selectedSet[id]) return;
          if (query && item.title.toLowerCase().indexOf(query) === -1) return;
          candidates.push(item);
        });
      });
    } else {
      state.items.forEach(function (item) {
        if ((item.subjectType || "anime") !== scope) return;
        if (selectedSet[item.id]) return;
        if (query && item.title.toLowerCase().indexOf(query) === -1) return;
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
     子页 3：作品排行（全站档位编辑 + 五类各自排榜）
     ========================================================================== */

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

  function rankCategoryCount(type) {
    var map = state.ranking.byType[type] || {};
    var sum = 0;
    state.ranking.tiers.forEach(function (tier) {
      sum += (map[tier.id] || []).length;
    });
    return sum;
  }

  function ensureTierBuckets(tierId) {
    SUBJECT_TYPES.forEach(function (type) {
      if (!state.ranking.byType[type]) state.ranking.byType[type] = {};
      if (!Array.isArray(state.ranking.byType[type][tierId])) {
        state.ranking.byType[type][tierId] = [];
      }
    });
  }

  function assignShowToTier(type, showId, targetTierId) {
    var map = state.ranking.byType[type];
    state.ranking.tiers.forEach(function (tier) {
      var list = map[tier.id] || [];
      map[tier.id] = list.filter(function (id) { return id !== showId; });
    });
    if (targetTierId && map[targetTierId]) {
      map[targetTierId].push(showId);
    }
    markRankingDirty();
  }

  function moveShowInTier(type, tierId, index, delta) {
    var list = (state.ranking.byType[type] && state.ranking.byType[type][tierId]) || [];
    var target = index + delta;
    if (target < 0 || target >= list.length) return;
    var tmp = list[target];
    list[target] = list[index];
    list[index] = tmp;
    markRankingDirty();
  }

  function addRankTier() {
    if (state.ranking.tiers.length >= tierMax) {
      toast(T("admin.bangumi.rankingTierMaxHint"));
      return;
    }
    var newId = "tier_" + Date.now().toString(36) + "_" + Math.floor(Math.random() * 1000).toString(36);
    state.ranking.tiers.push({ id: newId, name: T("admin.bangumi.rankingTierDefaultName") });
    ensureTierBuckets(newId);
    markRankingDirty();
  }

  function moveRankTier(index, delta) {
    var target = index + delta;
    if (target < 0 || target >= state.ranking.tiers.length) return;
    var tmp = state.ranking.tiers[target];
    state.ranking.tiers[target] = state.ranking.tiers[index];
    state.ranking.tiers[index] = tmp;
    markRankingDirty();
  }

  function deleteRankTier(tierId) {
    if (state.ranking.tiers.length <= tierMin) {
      toast(T("admin.bangumi.rankingTierMinHint"));
      return;
    }
    state.ranking.tiers = state.ranking.tiers.filter(function (tier) { return tier.id !== tierId; });
    SUBJECT_TYPES.forEach(function (type) {
      if (state.ranking.byType[type]) delete state.ranking.byType[type][tierId];
    });
    markRankingDirty();
  }

  function renderRankingTiersEditor() {
    if (!rankTierList) return;
    var tiers = state.ranking.tiers;
    if (rankTierCount) rankTierCount.textContent = T("admin.bangumi.rankingTierCount", { count: tiers.length });
    if (rankTierAddBtn) rankTierAddBtn.disabled = tiers.length >= tierMax;

    rankTierList.replaceChildren();
    tiers.forEach(function (tier, index) {
      var row = el("div", "bg-tier-row");
      row.setAttribute("data-tier-id", tier.id);
      row.appendChild(el("span", "bg-tier-no", pad2(index + 1)));

      var swatch = el("span", "bg-tier-swatch");
      swatch.setAttribute("data-rank-tone", tierTone(index, tiers.length));
      row.appendChild(swatch);

      var input = document.createElement("input");
      input.type = "text";
      input.className = "bg-tier-input";
      input.maxLength = 16;
      input.value = tier.name;
      input.placeholder = T("admin.bangumi.rankingTierPlaceholder");
      input.setAttribute("aria-label", T("admin.bangumi.rankingTierPlaceholder"));
      input.addEventListener("input", function () {
        tier.name = input.value;
        state.rankingDirty = true;
        paintRankingState();
        renderRankingBoardAndPool();
        refreshRecordBadges();
      });
      row.appendChild(input);

      var acts = el("div", "bg-row-acts");
      var upBtn = el("button", "bg-mini-btn", T("admin.bangumi.actMoveUp"));
      upBtn.type = "button";
      upBtn.disabled = index === 0;
      upBtn.addEventListener("click", function () { moveRankTier(index, -1); });
      acts.appendChild(upBtn);

      var downBtn = el("button", "bg-mini-btn", T("admin.bangumi.actMoveDown"));
      downBtn.type = "button";
      downBtn.disabled = index === tiers.length - 1;
      downBtn.addEventListener("click", function () { moveRankTier(index, 1); });
      acts.appendChild(downBtn);

      var delBtn = el("button", "bg-mini-btn bg-mini-btn--danger", T("common.actions.delete"));
      delBtn.type = "button";
      delBtn.disabled = tiers.length <= tierMin;
      delBtn.addEventListener("click", function () { deleteRankTier(tier.id); });
      acts.appendChild(delBtn);

      row.appendChild(acts);
      rankTierList.appendChild(row);
    });
  }

  function renderRankingBoardAndPool() {
    if (!rankBoard || !rankPool) return;
    var cat = state.rankCat;
    var tiers = state.ranking.tiers;
    var catMap = state.ranking.byType[cat] || {};

    Array.prototype.forEach.call(rankCatTabs, function (chip) {
      var chipCat = chip.getAttribute("data-rank-cat") || "anime";
      var on = chipCat === cat;
      chip.classList.toggle("is-on", on);
      chip.setAttribute("aria-pressed", on ? "true" : "false");
      var badge = chip.querySelector("[data-rank-cat-count]");
      if (badge) badge.textContent = String(rankCategoryCount(chipCat));
    });

    // 渲染当前类别作品排行各档
    var rankedSet = {};
    rankBoard.replaceChildren();
    tiers.forEach(function (tier, tierIdx) {
      var ids = (catMap[tier.id] || []).filter(function (id) { return !!state.itemById[id]; });
      ids.forEach(function (id) { rankedSet[id] = true; });

      var row = el("div", "bg-rank-row");
      row.setAttribute("data-tier-id", tier.id);
      row.setAttribute("data-rank-tone", tierTone(tierIdx, tiers.length));

      var label = el("div", "bg-rank-label");
      label.appendChild(el("span", null, pad2(tierIdx + 1)));
      label.appendChild(el("b", null, (tier.name || "").trim() || "—"));
      row.appendChild(label);

      var tray = el("div", "bg-rank-items");
      if (ids.length === 0) {
        tray.appendChild(el("p", "bg-rank-empty", T("admin.bangumi.rankingEmptyTier")));
      } else {
        ids.forEach(function (showId, itemIdx) {
          var item = state.itemById[showId];
          if (!item) return;
          var card = el("div", "bg-rank-card");
          card.setAttribute("data-show-id", showId);

          var top = el("div", "bg-rank-card-top");
          top.appendChild(createThumb(item));
          top.appendChild(el("span", "bg-rank-card-title", item.title));
          card.appendChild(top);

          var ops = el("div", "bg-rank-card-ops");
          var leftBtn = el("button", "bg-mini-btn", "←");
          leftBtn.type = "button";
          leftBtn.title = T("admin.bangumi.rankingMoveLeft");
          leftBtn.setAttribute("aria-label", T("admin.bangumi.rankingMoveLeft"));
          leftBtn.disabled = itemIdx === 0;
          leftBtn.addEventListener("click", function () { moveShowInTier(cat, tier.id, itemIdx, -1); });
          ops.appendChild(leftBtn);

          var rightBtn = el("button", "bg-mini-btn", "→");
          rightBtn.type = "button";
          rightBtn.title = T("admin.bangumi.rankingMoveRight");
          rightBtn.setAttribute("aria-label", T("admin.bangumi.rankingMoveRight"));
          rightBtn.disabled = itemIdx === ids.length - 1;
          rightBtn.addEventListener("click", function () { moveShowInTier(cat, tier.id, itemIdx, 1); });
          ops.appendChild(rightBtn);

          var select = document.createElement("select");
          select.className = "bg-rank-select";
          select.setAttribute("aria-label", T("admin.bangumi.rankingMoveToAria"));
          tiers.forEach(function (optTier) {
            var opt = document.createElement("option");
            opt.value = optTier.id;
            opt.textContent = (optTier.name || "").trim() || "—";
            if (optTier.id === tier.id) opt.selected = true;
            select.appendChild(opt);
          });
          select.addEventListener("change", function () {
            assignShowToTier(cat, showId, select.value);
          });
          ops.appendChild(select);

          var rmBtn = el("button", "bg-mini-btn bg-mini-btn--danger", "×");
          rmBtn.type = "button";
          rmBtn.title = T("admin.bangumi.actRemove");
          rmBtn.setAttribute("aria-label", T("admin.bangumi.actRemove"));
          rmBtn.addEventListener("click", function () {
            assignShowToTier(cat, showId, null);
          });
          ops.appendChild(rmBtn);

          card.appendChild(ops);
          tray.appendChild(card);
        });
      }
      row.appendChild(tray);
      rankBoard.appendChild(row);
    });

    // 渲染未入榜作品池（每项提供一键点击各档按钮）
    var query = state.rankQuery.trim().toLowerCase();
    var unranked = state.items.filter(function (item) {
      if ((item.subjectType || "anime") !== cat) return false;
      if (rankedSet[item.id]) return false;
      if (query && item.title.toLowerCase().indexOf(query) === -1) return false;
      return true;
    });

    if (rankPoolHeading) {
      rankPoolHeading.textContent = T("admin.bangumi.rankingPoolTitle", { count: unranked.length });
    }
    rankPool.replaceChildren();
    if (unranked.length === 0) {
      rankPool.appendChild(el("p", "bg-inline-empty", T("admin.bangumi.rankingEmptyPool")));
    } else {
      var frag = document.createDocumentFragment();
      unranked.forEach(function (item) {
        var row = el("div", "bg-pool-row");
        row.setAttribute("data-show-id", item.id);
        row.appendChild(createThumb(item));

        var info = el("div", "bg-item-info");
        info.appendChild(el("span", "bg-item-title", item.title));
        info.appendChild(el("span", "bg-item-meta", statusLabel(item.status) + " · " + scoreText(item.score)));
        row.appendChild(info);

        var picks = el("div", "bg-tier-picks");
        tiers.forEach(function (tier, tierIdx) {
          var btn = el(
            "button",
            tierIdx === 0 ? "bg-mini-btn bg-mini-btn--pink" : "bg-mini-btn",
            (tier.name || "").trim() || "—"
          );
          btn.type = "button";
          btn.addEventListener("click", function () {
            assignShowToTier(cat, item.id, tier.id);
          });
          picks.appendChild(btn);
        });
        row.appendChild(picks);
        frag.appendChild(row);
      });
      rankPool.appendChild(frag);
    }
  }

  function renderRankingPane() {
    paintRankingState();
    renderRankingTiersEditor();
    renderRankingBoardAndPool();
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
      var map = state.ranking.byType[type] || {};
      byTypePayload[type] = cleanTiers.map(function (tier) {
        return {
          tierId: tier.id,
          showIds: (map[tier.id] || []).filter(function (id) { return !!state.itemById[id]; })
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
    Array.prototype.forEach.call(typeChips, function (chip) {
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
    fetch(syncApi, {
      method: "POST",
      headers: headers,
      credentials: "same-origin"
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
        if (!result.response.ok || !result.body.ok) {
          toast(
            result.body.reason
              ? T("admin.bangumi.syncReason", { reason: result.body.reason })
              : T("admin.bangumi.syncFailed")
          );
          return;
        }
        toast(T("admin.bangumi.syncDone", { count: result.body.synced || 0 }));
        return loadItems();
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

  Array.prototype.forEach.call(typeChips, function (chip) {
    chip.addEventListener("click", function () {
      state.typeFilter = chip.getAttribute("data-type") || "all";
      paintTypeChips();
      renderList();
    });
  });
  if (clearBtn) {
    clearBtn.addEventListener("click", function () {
      state.typeFilter = "all";
      paintTypeChips();
      renderList();
    });
  }
  if (syncBtn) syncBtn.addEventListener("click", syncBangumi);
  if (exportBtn) exportBtn.addEventListener("click", exportRecords);

  // 推荐条目事件
  Array.prototype.forEach.call(featScopes, function (chip) {
    chip.addEventListener("click", function () {
      state.featuredScope = chip.getAttribute("data-scope") || "overview";
      state.featuredQuery = "";
      if (featSearch) featSearch.value = "";
      renderFeaturedPane();
    });
  });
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
  if (rankTierAddBtn) rankTierAddBtn.addEventListener("click", addRankTier);
  Array.prototype.forEach.call(rankCatTabs, function (chip) {
    chip.addEventListener("click", function () {
      state.rankCat = chip.getAttribute("data-rank-cat") || "anime";
      state.rankQuery = "";
      if (rankSearch) rankSearch.value = "";
      renderRankingBoardAndPool();
    });
  });
  if (rankSearch) {
    rankSearch.addEventListener("input", function () {
      state.rankQuery = rankSearch.value;
      renderRankingBoardAndPool();
    });
  }
  if (rankSaveBtn) rankSaveBtn.addEventListener("click", saveRanking);

  paintTypeChips();
  switchTab(readTabFromUrl(), false);
  loadItems();
})();
