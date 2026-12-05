(function () {
  "use strict";

  /* ==========================================================================
     后台管理令牌：全后台唯一入口（顶栏按钮 + 弹窗）。
     令牌只保存在本机浏览器，读写接口在请求头里带上它。
     页面脚本只管自己的数据请求；这里只负责保存、清除与顶栏的连接状态。
     ========================================================================== */

  function T(key, params) {
    return window.MyonI18n ? window.MyonI18n.t(key, params) : key;
  }

  var TOKEN_KEY = "myon-admin-token";
  var CHECK_URL = document.body.getAttribute("data-token-check") || "";
  var AUTH_MODE = document.body.getAttribute("data-auth-mode") || "token";

  function isAccessMode() {
    return AUTH_MODE === "access";
  }

  var openBtn = document.getElementById("adminTokenOpen");
  var lamp = document.getElementById("adminTokenLamp");
  var stateEl = document.getElementById("adminTokenState");
  var dlg = document.getElementById("adminTokenDlg");
  var form = document.getElementById("adminTokenForm");
  var input = document.getElementById("adminTokenInput");
  var dlgState = document.getElementById("adminTokenDlgState");
  var msg = document.getElementById("adminTokenMsg");
  var saveBtn = document.getElementById("adminTokenSave");
  var clearBtn = document.getElementById("adminTokenClear");

  if (!openBtn || !dlg || !form || !input) return;

  var STATUS_TEXT = {
    idle: T("admin.token.status.idle"),
    checking: T("admin.token.status.checking"),
    ok: T("admin.token.status.ok"),
    bad: T("admin.token.status.bad"),
    readOnly: T("admin.token.status.readOnly"),
    offline: T("admin.token.status.offline")
  };

  function readToken() {
    try {
      return (localStorage.getItem(TOKEN_KEY) || "").trim();
    } catch (error) {
      return "";
    }
  }

  function writeToken(value) {
    try {
      localStorage.setItem(TOKEN_KEY, value);
      return true;
    } catch (error) {
      return false;
    }
  }

  function removeToken() {
    try {
      localStorage.removeItem(TOKEN_KEY);
    } catch (error) {
      /* 隐私模式下拿不到本机存储时保持原样，由保存流程提示失败 */
    }
  }

  function paint(status) {
    openBtn.setAttribute("data-state", status);
    var label =
      isAccessMode() && status === "ok"
        ? T("admin.token.status.accessOk")
        : isAccessMode() && status === "bad"
          ? T("admin.token.status.accessBad")
          : STATUS_TEXT[status] || STATUS_TEXT.idle;
    if (stateEl) stateEl.textContent = label;
    if (lamp) lamp.setAttribute("data-on", status === "ok" ? "true" : "false");
    if (dlgState) dlgState.textContent = label;
  }

  function paintMessage(text) {
    if (msg) msg.textContent = text;
  }

  /** 令牌是否存在只说明填没填；有效性问一次后台接口。Access 模式直接用同源 Cookie 探测。 */
  function checkConnection() {
    var token = readToken();
    if (!token && !isAccessMode()) {
      paint("idle");
      return;
    }
    paint("checking");
    var headers = { accept: "application/json" };
    if (token) headers["x-admin-token"] = token;
    fetch(CHECK_URL, {
      method: "GET",
      headers: headers,
      credentials: "same-origin",
      cache: "no-store"
    })
      .then(function (response) {
        // 读完响应体，避免 no-store 响应留下悬挂的连接/请求。
        response.text().catch(function () {});
        if (response.ok) {
          paint("ok");
          return;
        }
        if (response.status === 401) {
          paint("bad");
          return;
        }
        if (response.status === 503) {
          paint("readOnly");
          return;
        }
        paint("offline");
      })
      .catch(function () {
        paint("offline");
      });
  }

  function openDialog() {
    input.value = readToken();
    if (isAccessMode()) {
      paintMessage(T("admin.token.msg.accessEnabled"));
      paint("checking");
    } else {
      paintMessage(input.value ? T("admin.token.msg.filled") : T("admin.token.msg.empty"));
      if (readToken()) paint("checking");
      else paint("idle");
    }
    if (typeof dlg.showModal === "function") {
      if (!dlg.open) dlg.showModal();
    }
    input.focus();
    if (readToken() || isAccessMode()) checkConnection();
  }

  function closeDialog() {
    if (typeof dlg.close === "function" && dlg.open) dlg.close();
  }

  form.addEventListener("submit", function (event) {
    event.preventDefault();
    var token = input.value.trim();
    if (!token) {
      paintMessage(T("admin.token.msg.required"));
      input.focus();
      return;
    }
    if (!writeToken(token)) {
      paintMessage(T("admin.token.msg.storageFailed"));
      return;
    }
    saveBtn.disabled = true;
    saveBtn.textContent = T("admin.token.saving");
    paint("checking");
    paintMessage(T("admin.token.msg.saved"));
    location.reload();
  });

  clearBtn.addEventListener("click", function () {
    removeToken();
    input.value = "";
    paint("idle");
    paintMessage(T("admin.token.msg.cleared"));
    location.reload();
  });

  // 页面里的错误提示只需要带 data-token-open，就能打开这个弹窗。
  document.addEventListener("click", function (event) {
    var trigger = event.target.closest("[data-token-open]");
    if (!trigger) return;
    event.preventDefault();
    openDialog();
  });

  // 弹窗关闭后按钮回到当前连接状态，避免一直停在“校验中”。
  dlg.addEventListener("close", function () {
    checkConnection();
  });

  window.MyonAdminToken = {
    open: openDialog,
    read: readToken,
    check: checkConnection,
    isAccessMode: isAccessMode,
    hasAuth: function () {
      return isAccessMode() || !!readToken();
    }
  };

  checkConnection();
})();
