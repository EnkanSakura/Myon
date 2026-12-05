(function () {
  "use strict";

  function T(key, params) {
    return window.MyonI18n ? window.MyonI18n.t(key, params) : key;
  }

  /* ---------------- 维护模式：真实开关 ---------------- */
  var TOKEN_KEY = "myon-admin-token";
  var pageEl = document.querySelector(".page[data-settings-api]");
  var SETTINGS_API = pageEl ? pageEl.getAttribute("data-settings-api") || "" : "";
  var TRAFFIC_API = pageEl ? pageEl.getAttribute("data-traffic-api") || "" : "";
  var TRAFFIC_SSR = pageEl ? pageEl.getAttribute("data-traffic-ssr") === "1" : false;

  var maintLamp = document.getElementById("maintLamp");
  var maintSwitch = document.getElementById("maintSwitch");
  var maintV = document.getElementById("maintV");
  var sideLamp = document.getElementById("sideLamp");
  var sideLampText = document.getElementById("sideLampText");
  var toastEl = document.getElementById("toast");
  var maintBusy = false;
  var toastTimer = null;

  function toast(text) {
    if (!toastEl) return;
    toastEl.textContent = text;
    toastEl.classList.add("is-on");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove("is-on"); }, 3200);
  }

  function readToken() {
    try { return (localStorage.getItem(TOKEN_KEY) || "").trim(); } catch (e) { return ""; }
  }

  function isAccessAuth() {
    return document.body.getAttribute("data-auth-mode") === "access";
  }

  /** 页面里的开关、侧栏状态都按同一份真实状态绘制。 */
  function paintMaintenance(on) {
    var open = !on;
    if (maintLamp) maintLamp.setAttribute("data-on", String(open));
    if (maintSwitch) {
      maintSwitch.setAttribute("aria-checked", String(open));
      maintSwitch.setAttribute("data-on", String(open));
    }
    if (maintV) {
      maintV.textContent = on ? T("admin.overview.maintOn") : T("admin.overview.maintOff");
    }
    if (sideLamp) sideLamp.setAttribute("data-on", String(open));
    if (sideLampText) {
      sideLampText.textContent = on
        ? T("admin.layout.statusMaintenance")
        : T("admin.layout.statusOpen");
    }
  }

  function currentMaintenance() {
    return maintLamp ? maintLamp.getAttribute("data-on") !== "true" : false;
  }

  function saveMaintenance(next) {
    if (maintBusy) return;
    var token = readToken();
    if (!token && !isAccessAuth()) {
      toast(T("admin.auth.needTokenOpenToast"));
      return;
    }
    if (!SETTINGS_API) {
      toast(T("admin.overview.maintMissingApi"));
      return;
    }
    maintBusy = true;
    if (maintSwitch) maintSwitch.disabled = true;
    if (maintV) maintV.textContent = T("admin.overview.maintSwitching");
    var headers = {
      accept: "application/json",
      "content-type": "application/json"
    };
    if (token) headers["x-admin-token"] = token;
    fetch(SETTINGS_API, {
      method: "PUT",
      headers: headers,
      credentials: "same-origin",
      cache: "no-store",
      body: JSON.stringify({ maintenance_enabled: next ? "true" : "false" })
    })
      .then(function (response) {
        return response.json().catch(function () { return {}; }).then(function (body) {
          return { status: response.status, ok: response.ok, body: body };
        });
      })
      .then(function (result) {
        if (result.ok && result.body && result.body.settings) {
          var enabled = result.body.settings.maintenance_enabled === "true";
          paintMaintenance(enabled);
          toast(
            enabled
              ? T("admin.overview.maintEnabledToast")
              : T("admin.overview.maintDisabledToast")
          );
          return;
        }
        if (result.status === 401) {
          toast(
            T("admin.overview.maintFailPrefix", {
              reason: isAccessAuth()
                ? T("admin.overview.maintFailAuthAccess")
                : T("admin.overview.maintFailAuthToken")
            })
          );
          return;
        }
        if (result.status === 503) {
          toast(
            T("admin.overview.maintFailPrefix", {
              reason: T("admin.overview.maintFailReadOnly")
            })
          );
          return;
        }
        toast(T("admin.overview.maintFailPrefix", { reason: "HTTP " + result.status }));
      })
      .catch(function () {
        toast(
          T("admin.overview.maintFailPrefix", { reason: T("admin.auth.checkService") })
        );
      })
      .then(function () {
        maintBusy = false;
        if (maintSwitch) maintSwitch.disabled = false;
        paintMaintenance(currentMaintenance());
      });
  }

  if (maintSwitch) {
    maintSwitch.addEventListener("click", function () {
      saveMaintenance(!currentMaintenance());
    });
  }

  /* ---------------- 访问曲线：按需补拉 + hover 看每天 ---------------- */
  var chart = document.getElementById("chart");
  var chartSvg = chart ? chart.querySelector(".chart-svg") : null;
  var tip = document.getElementById("tip");
  var tipDate = document.getElementById("tipDate");
  var tipPv = document.getElementById("tipPv");
  var tipUv = document.getElementById("tipUv");
  var hGuide = document.getElementById("hGuide");
  var hDot = document.getElementById("hDot");
  var noticeEl = document.getElementById("overviewNotice");
  var noticeK = document.getElementById("overviewNoticeK");
  var noticeTitle = document.getElementById("overviewNoticeTitle");
  var noticeText = document.getElementById("overviewNoticeText");
  var noticeTokenBtn = document.getElementById("overviewTokenBtn");
  var noticeRetryBtn = document.getElementById("overviewRetryBtn");
  var trafficEmpty = document.getElementById("trafficEmpty");
  var pdatePv = document.getElementById("pdatePv");
  var pdateUv = document.getElementById("pdateUv");
  var chartDesc = document.getElementById("chartDesc");
  var chartWash = document.getElementById("chartWash");
  var chartArea = document.getElementById("chartArea");
  var chartUvLine = document.getElementById("chartUvLine");
  var chartPvLine = document.getElementById("chartPvLine");
  var chartTodayGuide = document.getElementById("chartTodayGuide");
  var chartTodayHalo = document.getElementById("chartTodayHalo");
  var chartTodayDot = document.getElementById("chartTodayDot");
  var chartCoShadow = document.getElementById("chartCoShadow");
  var chartCoCard = document.getElementById("chartCoCard");
  var chartCoK = document.getElementById("chartCoK");
  var chartCoV = document.getElementById("chartCoV");
  var chartCoLead = document.getElementById("chartCoLead");
  var chartTicks = document.getElementById("chartTicks");
  var chartXLabels = document.getElementById("chartXLabels");
  var chartHits = document.getElementById("chartHits");
  var chartMarkRange = document.getElementById("chartMarkRange");
  var chartMarkPeak = document.getElementById("chartMarkPeak");
  var chartMarkToday = document.getElementById("chartMarkToday");

  var VIEW_W = 1120;
  var SVG_NS = "http://www.w3.org/2000/svg";
  var PLOT = { left: 54, right: 1106, top: 12, bottom: 190 };
  var PLOT_HEIGHT = PLOT.bottom - PLOT.top;
  var CARD_W = 112;
  var CARD_H = 46;
  var CARD_X = PLOT.right - 118;
  var weekdays = (window.MyonI18n && window.MyonI18n.get("common.weekdays")) || [];

  function setChartState(state) {
    if (!chart) return;
    chart.classList.remove("is-loading", "is-error", "is-ok");
    if (state) chart.classList.add(state);
    chart.setAttribute("aria-busy", state === "is-loading" ? "true" : "false");
  }

  function showNotice(tone, k, title, text, opts) {
    if (!noticeEl) return;
    opts = opts || {};
    noticeEl.className = "notice notice--" + tone;
    noticeEl.setAttribute("role", tone === "error" ? "alert" : "status");
    if (noticeK) noticeK.textContent = k;
    if (noticeTitle) noticeTitle.textContent = title;
    if (noticeText) noticeText.textContent = text;
    if (noticeTokenBtn) noticeTokenBtn.hidden = !opts.token;
    if (noticeRetryBtn) noticeRetryBtn.hidden = !opts.retry;
    noticeEl.hidden = false;
  }

  function hideNotice() {
    if (noticeEl) noticeEl.hidden = true;
  }

  function num(value) {
    return Number(value || 0).toLocaleString("en-US");
  }

  function round1(value) {
    return Math.round(value * 10) / 10;
  }

  function niceStep(value) {
    if (!(value > 0)) return 1;
    var base = Math.pow(10, Math.floor(Math.log10(value)));
    var unit = value / base;
    var candidates = [1, 2, 2.5, 5, 10];
    for (var i = 0; i < candidates.length; i += 1) {
      if (unit <= candidates[i]) {
        var step = round1(candidates[i] * base);
        return step >= 1 && Number.isInteger(step) ? step : Math.max(1, Math.ceil(step));
      }
    }
    return Math.ceil(value);
  }

  function weekdayOf(date) {
    var time = Date.parse(date + "T00:00:00Z");
    if (Number.isNaN(time)) return 0;
    return (new Date(time).getUTCDay() + 6) % 7;
  }

  function compactMd(date) {
    return Number(date.slice(5, 7)) + "." + date.slice(8, 10);
  }

  function monthDay(date) {
    return T("admin.overview.chartMonthDay", {
      month: Number(date.slice(5, 7)),
      day: Number(date.slice(8, 10))
    });
  }

  function svgEl(tag, attrs, text) {
    var el = document.createElementNS(SVG_NS, tag);
    for (var key in attrs) {
      if (Object.prototype.hasOwnProperty.call(attrs, key)) {
        el.setAttribute(key, String(attrs[key]));
      }
    }
    if (text != null) el.textContent = text;
    return el;
  }

  function paintTraffic(track) {
    if (!chartSvg || !track || !Array.isArray(track.days) || track.days.length === 0) return;
    var days = track.days;
    var totals = track.totals || { pv: 0, uv: 0 };
    var dayCount = days.length;
    var todayDay = track.today || days[dayCount - 1];
    var stepX = (PLOT.right - PLOT.left) / Math.max(1, dayCount - 1);
    var hitWidth = round1(stepX);

    var peakPv = 0;
    var peakIndex = 0;
    for (var i = 0; i < dayCount; i += 1) {
      if (days[i].pv > peakPv) {
        peakPv = days[i].pv;
        peakIndex = i;
      }
    }
    var stepY = peakPv > 0 ? niceStep(peakPv / 4) : 5;
    var yMax = stepY * 4;
    function toY(value) {
      return round1(PLOT.bottom - (Math.min(Math.max(value, 0), yMax) / yMax) * PLOT_HEIGHT);
    }

    var points = days.map(function (day, index) {
      var x = round1(PLOT.left + index * stepX);
      return {
        date: day.date,
        x: x,
        pv: day.pv,
        uv: day.uv,
        pvY: toY(day.pv),
        uvY: toY(day.uv),
        weekday: weekdayOf(day.date),
        label: day.date.slice(5).replace("-", "."),
        hitX: round1(x - stepX / 2)
      };
    });
    var lastPoint = points[points.length - 1];

    var pvPath = points.map(function (p, idx) { return (idx === 0 ? "M" : "L") + p.x + "," + p.pvY; }).join(" ");
    var uvPath = points.map(function (p, idx) { return (idx === 0 ? "M" : "L") + p.x + "," + p.uvY; }).join(" ");
    var washPath = "M" + PLOT.left + "," + PLOT.bottom + " " +
      points.map(function (p) { return "L" + p.x + "," + p.pvY; }).join(" ") +
      " L" + lastPoint.x + "," + PLOT.bottom + " Z";

    var ylabs = chartSvg.querySelectorAll(".ylab");
    for (var g = 0; g < ylabs.length; g += 1) {
      ylabs[g].textContent = num(yMax - stepY * g);
    }

    if (chartWash) chartWash.setAttribute("d", washPath);
    if (chartArea) chartArea.setAttribute("d", washPath);
    if (chartUvLine) chartUvLine.setAttribute("d", uvPath);
    if (chartPvLine) chartPvLine.setAttribute("d", pvPath);

    if (chartTodayGuide) {
      chartTodayGuide.setAttribute("x1", PLOT.right);
      chartTodayGuide.setAttribute("y1", lastPoint.pvY);
      chartTodayGuide.setAttribute("x2", PLOT.right);
      chartTodayGuide.setAttribute("y2", PLOT.bottom);
    }
    if (chartTodayHalo) {
      chartTodayHalo.setAttribute("cx", lastPoint.x);
      chartTodayHalo.setAttribute("cy", lastPoint.pvY);
    }
    if (chartTodayDot) {
      chartTodayDot.setAttribute("cx", lastPoint.x);
      chartTodayDot.setAttribute("cy", lastPoint.pvY);
    }

    var cardY = lastPoint.pvY - CARD_H - 10 >= PLOT.top ? lastPoint.pvY - CARD_H - 10 : lastPoint.pvY + 10;
    if (chartCoShadow) chartCoShadow.setAttribute("y", cardY + 4);
    if (chartCoCard) chartCoCard.setAttribute("y", cardY);
    if (chartCoK) chartCoK.setAttribute("y", cardY + 18);
    if (chartCoV) {
      chartCoV.setAttribute("y", cardY + 37);
      chartCoV.textContent = num(todayDay.pv) + " PV";
    }
    if (chartCoLead) {
      chartCoLead.setAttribute(
        "d",
        "M" + (CARD_X + CARD_W) + "," + round1(cardY + CARD_H * 0.65) +
        " L" + round1(PLOT.right - 2) + "," + round1(lastPoint.pvY - 3)
      );
    }

    if (chartTicks) {
      chartTicks.replaceChildren();
      points.forEach(function (point, index) {
        chartTicks.appendChild(svgEl("line", {
          "class": "tk",
          x1: point.x,
          y1: PLOT.bottom,
          x2: point.x,
          y2: index === 0 || index === dayCount - 1 ? 195 : 194
        }));
      });
    }

    if (chartXLabels) {
      chartXLabels.replaceChildren();
      var rawIdx = [
        0,
        Math.floor((dayCount - 1) / 4),
        Math.floor((dayCount - 1) / 2),
        Math.floor(((dayCount - 1) * 3) / 4),
        dayCount - 1
      ];
      var seen = {};
      var labelIndexes = [];
      rawIdx.forEach(function (idx) {
        if (!seen[idx]) {
          seen[idx] = true;
          labelIndexes.push(idx);
        }
      });
      labelIndexes.forEach(function (idx, order) {
        var isLast = order === labelIndexes.length - 1;
        chartXLabels.appendChild(svgEl("text", {
          "class": isLast ? "xlab is-today" : "xlab",
          x: points[idx].x,
          y: 222,
          "text-anchor": order === 0 ? "start" : isLast ? "end" : "middle"
        }, points[idx].label));
      });
    }

    if (chartHits) {
      chartHits.replaceChildren();
      points.forEach(function (point, index) {
        chartHits.appendChild(svgEl("rect", {
          "class": "hit",
          x: point.hitX,
          y: PLOT.top,
          width: hitWidth,
          height: PLOT_HEIGHT,
          "data-i": index,
          "data-d": point.label,
          "data-pv": point.pv,
          "data-uv": point.uv,
          "data-x": point.x,
          "data-y": point.pvY,
          "data-w": point.weekday
        }));
      });
    }

    if (pdatePv) pdatePv.textContent = num(totals.pv);
    if (pdateUv) pdateUv.textContent = num(totals.uv);
    if (chartDesc) {
      chartDesc.textContent = T("admin.overview.chartDesc", {
        start: monthDay(days[0].date),
        end: monthDay(lastPoint.date),
        pv: num(totals.pv),
        uv: num(totals.uv),
        todayPv: num(todayDay.pv)
      });
    }
    if (chartMarkRange) {
      chartMarkRange.textContent = T("admin.overview.chartRange", {
        start: compactMd(days[0].date),
        end: compactMd(lastPoint.date),
        days: dayCount
      });
    }
    if (chartMarkPeak) {
      var peakDay = days[peakIndex];
      chartMarkPeak.textContent = peakPv > 0
        ? T("admin.overview.chartPeak", {
            pv: num(peakPv),
            date: peakDay.date.slice(5).replace("-", "."),
            weekday: weekdays[weekdayOf(peakDay.date)] || ""
          })
        : T("admin.overview.chartPeakZero");
    }
    if (chartMarkToday) {
      chartMarkToday.textContent = T("admin.overview.chartTodaySummary", {
        pv: num(todayDay.pv),
        uv: num(todayDay.uv)
      });
    }
    if (trafficEmpty) {
      trafficEmpty.hidden = Number(totals.pv) > 0;
    }
  }

  function loadTraffic() {
    if (!TRAFFIC_API) return;
    var token = readToken();
    if (!token && !isAccessAuth()) {
      setChartState("");
      showNotice(
        "info",
        "INFO",
        T("admin.overview.trafficNeedTokenTitle"),
        T("admin.overview.trafficNeedTokenText"),
        { token: true }
      );
      return;
    }

    setChartState("is-loading");
    hideNotice();
    var headers = { accept: "application/json" };
    if (token) headers["x-admin-token"] = token;
    fetch(TRAFFIC_API, {
      method: "GET",
      headers: headers,
      credentials: "same-origin",
      cache: "no-store"
    })
      .then(function (response) {
        return response.json().catch(function () { return {}; }).then(function (body) {
          return { status: response.status, ok: response.ok, body: body };
        });
      })
      .then(function (result) {
        if (result.ok && result.body && Array.isArray(result.body.days)) {
          paintTraffic(result.body);
          hideNotice();
          setChartState("is-ok");
          return;
        }
        setChartState("is-error");
        if (result.status === 401) {
          showNotice(
            "error",
            "ERR 401",
            isAccessAuth() ? T("admin.auth.accessInvalidTitle") : T("admin.auth.invalidTitle"),
            isAccessAuth()
              ? T("admin.auth.accessInvalidText")
              : T("admin.overview.trafficInvalidTokenText"),
            { token: !isAccessAuth(), retry: isAccessAuth() }
          );
          return;
        }
        if (result.status === 503) {
          showNotice(
            "warn",
            "READONLY",
            T("admin.overview.maintFailReadOnly"),
            T("admin.overview.trafficReadOnlyText"),
            { retry: true }
          );
          return;
        }
        showNotice(
          "error",
          "ERR " + result.status,
          T("admin.overview.trafficLoadFailTitle"),
          T("admin.overview.trafficLoadFailText", { status: result.status }),
          { retry: true }
        );
      })
      .catch(function () {
        setChartState("is-error");
        showNotice(
          "error",
          "OFFLINE",
          T("admin.overview.trafficOfflineTitle"),
          T("admin.overview.trafficOfflineText"),
          { retry: true }
        );
      });
  }

  if (noticeRetryBtn) {
    noticeRetryBtn.addEventListener("click", loadTraffic);
  }

  if (TRAFFIC_SSR) {
    setChartState("is-ok");
    if (trafficEmpty && pdatePv) {
      trafficEmpty.hidden = pdatePv.textContent.trim() !== "0";
    }
  } else {
    loadTraffic();
  }

  function showTip(hit) {
    var x = parseFloat(hit.dataset.x);
    var y = parseFloat(hit.dataset.y);
    hGuide.setAttribute("x1", x);
    hGuide.setAttribute("x2", x);
    hGuide.setAttribute("opacity", "1");
    hDot.setAttribute("cx", x);
    hDot.setAttribute("cy", y);
    hDot.setAttribute("opacity", "1");

    // 星期由服务端按真实日期算好写在 data-w（0 = 周一），不要按序号取模。
    var w = parseInt(hit.dataset.w, 10);
    tipDate.textContent =
      hit.dataset.d + " · " + (weekdays[w] || weekdays[0]);
    tipPv.textContent = Number(hit.dataset.pv).toLocaleString("en-US");
    tipUv.textContent = Number(hit.dataset.uv).toLocaleString("en-US");
    tip.hidden = false;

    var scale = chart.clientWidth / VIEW_W;
    var tw = tip.offsetWidth;
    var th = tip.offsetHeight;
    var left = Math.min(Math.max(x * scale, tw / 2 + 4), chart.clientWidth - tw / 2 - 4);
    var top = y * scale - 12;
    if (top < th + 10) top = y * scale + th + 26;
    tip.style.left = left + "px";
    tip.style.top = top + "px";
  }
  function hideTip() {
    tip.hidden = true;
    hGuide.setAttribute("opacity", "0");
    hDot.setAttribute("opacity", "0");
  }
  if (chartSvg) {
    chartSvg.addEventListener("pointerover", function (e) {
      var hit = e.target.closest(".hit");
      if (hit) showTip(hit);
    });
    chartSvg.addEventListener("pointerleave", hideTip);
  }
})();
