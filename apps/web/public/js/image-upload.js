(function () {
  "use strict";

  /* ==========================================================================
     上传前的统一图片处理：
     - WebP / AVIF / SVG：原样上传（SVG 是唯一例外，不做栅格化）
     - GIF：交给站内 Worker 代理调 img2webp，拿回 animated WebP 再上传
     - JPEG / PNG：浏览器 Canvas 转 WebP（q85，最长边 2560px）
     ========================================================================== */

  function T(key, params) {
    return window.MyonI18n ? window.MyonI18n.t(key, params) : key;
  }

  var TOKEN_KEY = "myon-admin-token";
  var WEBP_QUALITY = 0.85;
  var MAX_SIDE = 2560;
  var MAX_UPLOAD_BYTES = 8 * 1024 * 1024;
  var GIF_ERRORS = {
    img2webp_not_configured: T("common.image.uploadErrors.img2webp_not_configured"),
    img2webp_failed: T("common.image.uploadErrors.img2webp_failed"),
    img2webp_invalid_content_type: T("common.image.uploadErrors.img2webp_invalid_content_type"),
    gif_required: T("common.image.uploadErrors.gif_required"),
    gif_too_large: T("common.image.uploadErrors.gif_too_large"),
    gif_webp_too_large: T("common.image.uploadErrors.gif_webp_too_large")
  };

  function readToken() {
    try {
      return (localStorage.getItem(TOKEN_KEY) || "").trim();
    } catch (error) {
      return "";
    }
  }

  function extensionOf(name) {
    var match = /\.([a-z0-9]+)$/i.exec(name || "");
    return match ? match[1].toLowerCase() : "";
  }

  function webpName(name) {
    var base = String(name || "image").replace(/\.[a-z0-9]+$/i, "");
    return (base || "image") + ".webp";
  }

  function isGif(file) {
    return file.type === "image/gif" || extensionOf(file.name) === "gif";
  }

  function isRaster(file) {
    return (
      file.type === "image/jpeg" ||
      file.type === "image/png" ||
      ["jpg", "jpeg", "png"].indexOf(extensionOf(file.name)) !== -1
    );
  }

  function loadBitmap(file) {
    if (typeof createImageBitmap === "function") {
      return createImageBitmap(file).then(function (bitmap) {
        return {
          source: bitmap,
          width: bitmap.width,
          height: bitmap.height,
          release: function () {
            if (bitmap.close) bitmap.close();
          }
        };
      });
    }
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var image = new Image();
      image.onload = function () {
        resolve({
          source: image,
          width: image.naturalWidth,
          height: image.naturalHeight,
          release: function () { URL.revokeObjectURL(url); }
        });
      };
      image.onerror = function () {
        URL.revokeObjectURL(url);
        reject(new Error(T("common.image.uploadErrors.decodeFailed")));
      };
      image.src = url;
    });
  }

  function canvasToWebp(canvas) {
    return new Promise(function (resolve, reject) {
      if (typeof canvas.toBlob !== "function") {
        reject(new Error(T("common.image.uploadErrors.noCanvasToBlob")));
        return;
      }
      canvas.toBlob(
        function (blob) {
          if (!blob) {
            reject(new Error(T("common.image.uploadErrors.noWebpOutput")));
            return;
          }
          if (blob.type && blob.type !== "image/webp") {
            reject(new Error(T("common.image.uploadErrors.noWebpEncode")));
            return;
          }
          resolve(blob);
        },
        "image/webp",
        WEBP_QUALITY
      );
    });
  }

  function toWebp(file) {
    return loadBitmap(file).then(function (bitmap) {
      var scale = Math.min(
        1,
        MAX_SIDE / Math.max(bitmap.width, bitmap.height),
      );
      var width = Math.max(1, Math.round(bitmap.width * scale));
      var height = Math.max(1, Math.round(bitmap.height * scale));
      var canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      var context = canvas.getContext("2d");
      if (!context) {
        bitmap.release();
        throw new Error(T("common.image.uploadErrors.noCanvasContext"));
      }
      context.drawImage(bitmap.source, 0, 0, width, height);
      bitmap.release();
      return canvasToWebp(canvas);
    }).then(function (blob) {
      return new File([blob], webpName(file.name), {
        type: "image/webp",
        lastModified: file.lastModified || Date.now(),
      });
    });
  }

  function isAccessAuth() {
    return !!(document.body && document.body.getAttribute("data-auth-mode") === "access");
  }

  function gifToWebp(file, gifApi) {
    var token = readToken();
    if (!token && !isAccessAuth()) {
      return Promise.reject(new Error(T("common.image.uploadErrors.needToken")));
    }
    if (!gifApi) {
      return Promise.reject(new Error(T("common.image.uploadErrors.gifApiMissing")));
    }
    var form = new FormData();
    form.append("file", file, file.name || "image.gif");
    var headers = { accept: "image/webp" };
    if (token) headers["x-admin-token"] = token;
    return fetch(gifApi, {
      method: "POST",
      headers: headers,
      credentials: "same-origin",
      body: form,
    }).then(function (response) {
      return response.arrayBuffer().then(function (body) {
        return { response: response, body: body };
      });
    }).then(function (result) {
      if (!result.response.ok) {
        var code = "";
        try {
          code = JSON.parse(new TextDecoder().decode(result.body)).error;
        } catch (error) {
          code = "";
        }
        throw new Error(
          GIF_ERRORS[code] ||
            T("common.image.uploadErrors.gifFailedHttp", { status: result.response.status })
        );
      }
      var blob = new Blob([result.body], { type: "image/webp" });
      return new File([blob], webpName(file.name), {
        type: "image/webp",
        lastModified: file.lastModified || Date.now(),
      });
    });
  }

  /**
   * 把文件转成最终可上传的文件。
   * options.gifApi：本站 GIF 转码代理地址；其余类型不需要。
   */
  function prepareImage(file, options) {
    options = options || {};
    if (!file) {
      return Promise.reject(new Error(T("common.image.uploadErrors.noFile")));
    }
    if (
      file.type === "image/webp" ||
      file.type === "image/avif" ||
      file.type === "image/svg+xml"
    ) {
      return Promise.resolve(file);
    }
    if (isGif(file)) {
      return gifToWebp(file, options.gifApi);
    }
    if (isRaster(file)) {
      return toWebp(file);
    }
    return Promise.reject(new Error(T("common.image.uploadErrors.unsupportedFormat")));
  }

  window.MyonImageUpload = {
    prepareImage: prepareImage,
    MAX_UPLOAD_BYTES: MAX_UPLOAD_BYTES,
    WEBP_QUALITY: WEBP_QUALITY,
    MAX_SIDE: MAX_SIDE
  };
})();
