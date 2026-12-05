(function () {
  "use strict";

  /* ==========================================================================
     Myon · 浏览器端 i18n 桥接（无打包 ES5 IIFE）
     布局在 <head> 通过 <script id="myon-i18n" type="application/json"> 注入
     对应命名空间的文案字典；页面与共享脚本统一调用 MyonI18n.t(key, vars)。
     ========================================================================== */

  var dict = {};
  var node = document.getElementById("myon-i18n");
  if (node && node.textContent) {
    try {
      dict = JSON.parse(node.textContent) || {};
    } catch (error) {
      dict = {};
    }
  }

  function get(path) {
    if (!path) return undefined;
    var parts = String(path).split(".");
    var current = dict;
    for (var i = 0; i < parts.length; i += 1) {
      if (!current || typeof current !== "object") return undefined;
      current = current[parts[i]];
    }
    return current;
  }

  function t(path, params) {
    var value = get(path);
    if (typeof value !== "string") return String(path || "");
    if (!params) return value;
    return value.replace(/\{([a-zA-Z0-9_]+)\}/g, function (match, name) {
      var replacement = params[name];
      return replacement === undefined || replacement === null
        ? match
        : String(replacement);
    });
  }

  window.MyonI18n = {
    t: t,
    i18n: t,
    get: get
  };
})();
