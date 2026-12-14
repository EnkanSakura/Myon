(function () {
  "use strict";

  /* ==========================================================================
     作品排行交互：类别无刷新切换 + 封面失败占位。
     首页 .p5 与前台 /bangumi 共用，不依赖其他脚本。
     ========================================================================== */

  function each(list, fn) {
    Array.prototype.forEach.call(list, fn);
  }

  function bindBoard(board) {
    var tabs = Array.prototype.slice.call(board.querySelectorAll("[data-rank-tab]"));
    var panels = Array.prototype.slice.call(board.querySelectorAll("[data-rank-panel]"));

    function activate(type) {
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
