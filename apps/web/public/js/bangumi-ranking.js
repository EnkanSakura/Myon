(function () {
  "use strict";

  /* ==========================================================================
     作品排行交互：类别无刷新切换 + 点击封面叠加显示作品名 + 封面失败占位。
     首页 .p5 与前台 /bangumi?view=ranking 共用，不依赖其他脚本。
     ========================================================================== */

  function each(list, fn) {
    Array.prototype.forEach.call(list, fn);
  }

  function clearActive(board, exceptItem) {
    each(board.querySelectorAll(".rank-item.is-active"), function (item) {
      if (item !== exceptItem) item.classList.remove("is-active");
    });
  }

  function bindBoard(board) {
    var tabs = Array.prototype.slice.call(board.querySelectorAll("[data-rank-tab]"));
    var panels = Array.prototype.slice.call(board.querySelectorAll("[data-rank-panel]"));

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

    // 点击封面切换叠加显示作品名称（兼顾触控端与桌面端点击审视）
    board.addEventListener("click", function (event) {
      var item = event.target && event.target.closest ? event.target.closest(".rank-item") : null;
      if (!item || !board.contains(item)) return;
      var willActivate = !item.classList.contains("is-active");
      clearActive(board, item);
      item.classList.toggle("is-active", willActivate);
    });

    document.addEventListener("click", function (event) {
      if (event.target && board.contains(event.target)) {
        if (event.target.closest && event.target.closest(".rank-item")) return;
      }
      clearActive(board, null);
    });

    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape") clearActive(board, null);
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
