(function () {
  "use strict";

  /* ==========================================================================
     作品排行交互：类别无刷新切换 + 点击封面弹出居中作品详情对话框 + 封面失败占位。
     首页 .p5 与前台 /bangumi?view=ranking 共用，不依赖其他脚本。
     ========================================================================== */

  function T(key) {
    return window.MyonI18n ? window.MyonI18n.t(key) : "";
  }

  function each(list, fn) {
    Array.prototype.forEach.call(list, fn);
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function clearActive(board, exceptItem) {
    each(board.querySelectorAll(".rank-item.is-active"), function (item) {
      if (item !== exceptItem) item.classList.remove("is-active");
    });
  }

  var sharedDialog = null;
  var activeTrigger = null;
  var activeBoard = null;

  function ensureDialog() {
    if (sharedDialog) return sharedDialog;
    var dlg = document.createElement("dialog");
    dlg.className = "rank-dlg";
    dlg.id = "rankDetailDialog";
    dlg.setAttribute("closedby", "any");
    dlg.setAttribute("aria-labelledby", "rankDlgTitle");

    var box = el("div", "rank-dlg-box");
    var head = el("div", "rank-dlg-head");
    var kicker = el("div", "rank-dlg-kicker");
    var badge = el("span", "sticker", "");
    badge.setAttribute("data-dlg-type", "");
    kicker.appendChild(badge);
    head.appendChild(kicker);

    var closeBtn = el("button", "rank-dlg-close", "×");
    closeBtn.type = "button";
    closeBtn.setAttribute("data-dlg-close", "");
    closeBtn.addEventListener("click", function () {
      dlg.close();
    });
    head.appendChild(closeBtn);
    box.appendChild(head);

    var body = el("div", "rank-dlg-body");
    var coverWrap = el("span", "rank-dlg-cover");
    coverWrap.setAttribute("data-dlg-cover", "");
    body.appendChild(coverWrap);

    var info = el("div", "rank-dlg-info");
    var titleEl = el("h3", "rank-dlg-title", "");
    titleEl.id = "rankDlgTitle";
    info.appendChild(titleEl);
    var dl = el("dl", "rank-dlg-fields");
    dl.setAttribute("data-dlg-fields", "");
    info.appendChild(dl);
    body.appendChild(info);
    box.appendChild(body);

    var foot = el("div", "rank-dlg-foot");
    var hintEl = el("span", "", "");
    hintEl.setAttribute("data-dlg-hint", "");
    foot.appendChild(hintEl);
    box.appendChild(foot);

    dlg.appendChild(box);
    document.body.appendChild(dlg);

    // Safari 等暂不支持 closedby 属性的浏览器退回到点击遮罩边界判定关闭
    if (!("closedBy" in HTMLDialogElement.prototype)) {
      dlg.addEventListener("click", function (event) {
        if (event.target !== dlg) return;
        var rect = box.getBoundingClientRect();
        var inside =
          rect.top <= event.clientY &&
          event.clientY <= rect.top + rect.height &&
          rect.left <= event.clientX &&
          event.clientX <= rect.left + rect.width;
        if (!inside) dlg.close();
      });
    }

    dlg.addEventListener("close", function () {
      if (activeBoard) clearActive(activeBoard, null);
      if (activeTrigger && typeof activeTrigger.focus === "function") {
        activeTrigger.focus();
      }
      activeTrigger = null;
      activeBoard = null;
    });

    sharedDialog = dlg;
    return dlg;
  }

  function appendField(dl, label, value) {
    if (!value) return;
    var row = el("div", "rank-dlg-row");
    row.appendChild(el("dt", "", label));
    row.appendChild(el("dd", "", value));
    dl.appendChild(row);
  }

  function appendAliases(dl, label, aliases) {
    if (!Array.isArray(aliases) || aliases.length === 0) return;
    var row = el("div", "rank-dlg-row");
    row.appendChild(el("dt", "", label));
    var dd = el("dd", "rank-dlg-aliases");
    aliases.forEach(function (alias) {
      dd.appendChild(el("span", "rank-dlg-alias", alias));
    });
    row.appendChild(dd);
    dl.appendChild(row);
  }

  function openDetailDialog(board, triggerItem, detail) {
    var dlg = ensureDialog();
    var labels = {
      dialog: board.getAttribute("data-lbl-dialog") || T("site.bangumi.rankingDetailAria"),
      close: board.getAttribute("data-lbl-close") || T("site.bangumi.rankingDetailCloseAria"),
      hint: board.getAttribute("data-lbl-hint") || T("site.bangumi.rankingDetailHint"),
      noCover: board.getAttribute("data-lbl-nocover") || T("common.media.noCover"),
      original: board.getAttribute("data-lbl-original") || T("site.bangumi.rankingFieldOriginal"),
      cn: board.getAttribute("data-lbl-cn") || T("site.bangumi.rankingFieldCn"),
      aliases: board.getAttribute("data-lbl-aliases") || T("site.bangumi.rankingFieldAliases"),
      author: board.getAttribute("data-lbl-author") || T("site.bangumi.rankingFieldAuthor"),
      publisher: board.getAttribute("data-lbl-publisher") || T("site.bangumi.rankingFieldPublisher"),
      studio: board.getAttribute("data-lbl-studio") || T("site.bangumi.rankingFieldStudio")
    };

    dlg.setAttribute("aria-label", labels.dialog);
    var closeBtn = dlg.querySelector("[data-dlg-close]");
    if (closeBtn) closeBtn.setAttribute("aria-label", labels.close);

    var typeBadge = dlg.querySelector("[data-dlg-type]");
    if (typeBadge) typeBadge.textContent = detail.typeLabel || "";

    var hintEl = dlg.querySelector("[data-dlg-hint]");
    if (hintEl) hintEl.textContent = labels.hint;

    var coverWrap = dlg.querySelector("[data-dlg-cover]");
    if (coverWrap) {
      coverWrap.replaceChildren();
      coverWrap.classList.remove("is-missing");
      coverWrap.setAttribute("data-missing-label", labels.noCover);
      if (detail.cover) {
        var img = document.createElement("img");
        img.src = detail.cover;
        img.alt = detail.originalTitle || detail.title || "";
        img.decoding = "async";
        img.addEventListener("error", function () {
          img.remove();
          coverWrap.classList.add("is-missing");
        }, { once: true });
        coverWrap.appendChild(img);
      } else {
        coverWrap.classList.add("is-missing");
      }
    }

    var titleEl = dlg.querySelector("#rankDlgTitle");
    if (titleEl) titleEl.textContent = detail.originalTitle || detail.title || "";

    var dl = dlg.querySelector("[data-dlg-fields]");
    if (dl) {
      dl.replaceChildren();
      appendField(dl, labels.original, detail.originalTitle || detail.title);
      appendField(dl, labels.cn, detail.nameCn);
      appendAliases(dl, labels.aliases, detail.aliases);
      appendField(dl, labels.author, detail.author);
      if (detail.subjectType === "book") {
        appendField(dl, labels.publisher, detail.publisher);
      }
      if (detail.subjectType === "anime") {
        appendField(dl, labels.studio, detail.studio);
      }
    }

    clearActive(board, triggerItem);
    triggerItem.classList.add("is-active");
    activeBoard = board;
    activeTrigger = triggerItem;
    if (!dlg.open) dlg.showModal();
  }

  function parseShowsMap(board) {
    var script = board.querySelector("script[data-rank-shows]");
    if (!script) return {};
    try {
      var parsed = JSON.parse(script.textContent || "{}");
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch (e) {
      return {};
    }
  }

  function bindBoard(board) {
    var tabs = Array.prototype.slice.call(board.querySelectorAll("[data-rank-tab]"));
    var panels = Array.prototype.slice.call(board.querySelectorAll("[data-rank-panel]"));
    var showsMap = parseShowsMap(board);

    function activate(type) {
      clearActive(board, null);
      board.setAttribute("data-active-type", type);
      tabs.forEach(function (tab) {
        var on = tab.getAttribute("data-rank-tab") === type;
        tab.classList.toggle("is-on", on);
        tab.setAttribute("aria-selected", on ? "true" : "false");
      });
      panels.forEach(function (panel) {
        panel.hidden = panel.getAttribute("data-rank-panel") !== type;
      });
    }

    tabs.forEach(function (tab, index) {
      tab.addEventListener("click", function () {
        var type = tab.getAttribute("data-rank-tab");
        if (type) activate(type);
      });
      tab.addEventListener("keydown", function (event) {
        var nextIndex = -1;
        if (event.key === "ArrowRight") nextIndex = (index + 1) % tabs.length;
        else if (event.key === "ArrowLeft") nextIndex = (index - 1 + tabs.length) % tabs.length;
        if (nextIndex < 0) return;
        event.preventDefault();
        var nextTab = tabs[nextIndex];
        var nextType = nextTab && nextTab.getAttribute("data-rank-tab");
        if (nextType) {
          activate(nextType);
          nextTab.focus();
        }
      });
    });

    function handleCardActivate(item) {
      var showId = item.getAttribute("data-show-id") || "";
      var detail = showsMap[showId];
      if (!detail) {
        var fallbackTitle = item.getAttribute("data-title") || "";
        detail = {
          id: showId,
          subjectType: board.getAttribute("data-active-type") || "anime",
          typeLabel: "",
          title: fallbackTitle,
          originalTitle: fallbackTitle,
          nameCn: null,
          aliases: [],
          author: null,
          publisher: null,
          studio: null,
          cover: null
        };
      }
      openDetailDialog(board, item, detail);
    }

    board.addEventListener("click", function (event) {
      var item = event.target && event.target.closest ? event.target.closest(".rank-item") : null;
      if (!item || !board.contains(item)) return;
      handleCardActivate(item);
    });

    board.addEventListener("keydown", function (event) {
      if (event.key !== "Enter" && event.key !== " ") return;
      var item = event.target && event.target.closest ? event.target.closest(".rank-item") : null;
      if (!item || !board.contains(item)) return;
      event.preventDefault();
      handleCardActivate(item);
    });

    each(board.querySelectorAll("img[data-rank-cover]"), function (img) {
      function fail() {
        var frame = img.closest(".rank-cover");
        if (frame) frame.classList.add("is-missing");
        img.remove();
      }
      if (img.complete && img.naturalWidth === 0) {
        fail();
        return;
      }
      img.addEventListener("error", fail, { once: true });
    });
  }

  each(document.querySelectorAll("[data-ranking-board]"), bindBoard);
})();
