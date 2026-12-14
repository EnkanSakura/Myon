(function () {
  "use strict";

  /* ==========================================================================
     追番页交互：
     1) 一级并列切换控件（「追番」 / 「作品排行」），原地无刷新切换并同步 URL；
     2) 封面代理失败时显示 .record-cover.is-missing 占位文案。
     ========================================================================== */

  function each(list, fn) {
    Array.prototype.forEach.call(list, fn);
  }

  /* ---------- 1. 追番 / 作品排行并列切换 ---------- */
  var switcher = document.querySelector("[data-bangumi-switch]");
  if (switcher) {
    var tabs = Array.prototype.slice.call(
      switcher.querySelectorAll("[data-bangumi-mode]"),
    );
    var panes = Array.prototype.slice.call(
      document.querySelectorAll("[data-bangumi-pane]"),
    );
    var pageLabelEl = document.getElementById("bangumiPageLabel");
    var recordsUrl = switcher.getAttribute("data-records-url") || "/bangumi";
    var rankingUrl =
      switcher.getAttribute("data-ranking-url") || "/bangumi?view=ranking";
    var recordsLabel = switcher.getAttribute("data-records-label") || "";
    var rankingLabel = switcher.getAttribute("data-ranking-label") || "";
    var activeType = switcher.getAttribute("data-active-type") || "";

    function syncRankingCategory() {
      if (!activeType) return;
      var rankingPane = document.getElementById("bangumiPaneRanking");
      if (!rankingPane) return;
      var targetTab = rankingPane.querySelector(
        '[data-rank-tab="' + activeType + '"]',
      );
      if (targetTab && targetTab.getAttribute("aria-selected") !== "true") {
        targetTab.click();
      }
    }

    function activate(mode, updateHistory) {
      var target = mode === "ranking" ? "ranking" : "records";
      switcher.setAttribute("data-active-view", target);

      tabs.forEach(function (tab) {
        var on = tab.getAttribute("data-bangumi-mode") === target;
        tab.classList.toggle("is-on", on);
        tab.setAttribute("aria-selected", on ? "true" : "false");
        tab.setAttribute("tabindex", on ? "0" : "-1");
      });

      panes.forEach(function (pane) {
        var on = pane.getAttribute("data-bangumi-pane") === target;
        pane.hidden = !on;
      });

      if (pageLabelEl) {
        var nextLabel = target === "ranking" ? rankingLabel : recordsLabel;
        if (nextLabel) pageLabelEl.textContent = nextLabel;
      }

      if (target === "ranking") syncRankingCategory();

      if (updateHistory && window.history && window.history.replaceState) {
        var nextUrl = target === "ranking" ? rankingUrl : recordsUrl;
        var currentUrl = location.pathname + location.search;
        if (currentUrl !== nextUrl) {
          try {
            window.history.replaceState({ view: target }, "", nextUrl);
          } catch (e) {}
        }
      }
    }

    tabs.forEach(function (tab, index) {
      tab.addEventListener("click", function () {
        var mode = tab.getAttribute("data-bangumi-mode");
        if (mode) activate(mode, true);
      });

      tab.addEventListener("keydown", function (event) {
        var nextIndex = -1;
        if (event.key === "ArrowRight") nextIndex = (index + 1) % tabs.length;
        else if (event.key === "ArrowLeft")
          nextIndex = (index - 1 + tabs.length) % tabs.length;
        else if (event.key === "Home") nextIndex = 0;
        else if (event.key === "End") nextIndex = tabs.length - 1;
        if (nextIndex < 0) return;
        event.preventDefault();
        tabs.forEach(function (item, idx) {
          item.setAttribute("tabindex", idx === nextIndex ? "0" : "-1");
        });
        tabs[nextIndex].focus();
      });
    });

    var tablist = switcher.querySelector('[role="tablist"]');
    if (tablist) {
      tablist.addEventListener("focusout", function (event) {
        if (event.relatedTarget && tablist.contains(event.relatedTarget)) return;
        tabs.forEach(function (item) {
          item.setAttribute(
            "tabindex",
            item.getAttribute("aria-selected") === "true" ? "0" : "-1",
          );
        });
      });
    }

    window.addEventListener("popstate", function () {
      var params = new URLSearchParams(location.search);
      activate(params.get("view") === "ranking" ? "ranking" : "records", false);
    });
  }

  /* ---------- 2. 封面代理失败占位 ---------- */
  each(document.querySelectorAll("img[data-cover]"), function (img) {
    function fail() {
      var frame = img.closest(".record-cover");
      if (frame) frame.classList.add("is-missing");
      img.remove();
    }
    if (img.complete && img.naturalWidth === 0) {
      fail();
      return;
    }
    img.addEventListener("error", fail, { once: true });
  });
})();
