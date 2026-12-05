(function () {
  var count = document.getElementById('shownCount');
  var empty = document.getElementById('empty');
  var emptyTag = document.getElementById('emptyTag');
  var clear = document.getElementById('clearFilter');
  var clearEmpty = document.getElementById('clearEmpty');
  var tabs = Array.prototype.slice.call(
    document.querySelectorAll('.filterbar-tabs .filterbar-tab'),
  );
  var rows = Array.prototype.slice.call(document.querySelectorAll('#list .r'));
  var years = Array.prototype.slice.call(document.querySelectorAll('.year'));

  function T(key, params) {
    return window.MyonI18n ? window.MyonI18n.t(key, params) : key;
  }
  var ALL_TAG = T('common.actions.all');

  // 默认展示本页全部年份（与首屏 SSR 一致）；点左栏年份后再按年筛选。
  var activeTag = ALL_TAG;
  var activeYear = 'all';

  function filtered() {
    return activeTag !== ALL_TAG || activeYear !== 'all';
  }

  function label() {
    var parts = [];
    if (activeTag !== ALL_TAG) parts.push(activeTag);
    if (activeYear !== 'all') parts.push(T('site.articles.yearLabel', { year: activeYear }));
    return parts.length ? parts.join(' · ') : ALL_TAG;
  }

  function paintClear() {
    if (clear) clear.hidden = !filtered();
  }

  function apply() {
    // 服务端已渲染空页（?page 翻过头）：保留服务端的空白页说明，不回填筛选空态。
    if (!rows.length) {
      if (count) count.textContent = '0';
      paintClear();
      return;
    }

    var n = 0;
    rows.forEach(function (r) {
      var tagOk = activeTag === ALL_TAG || r.getAttribute('data-tag') === activeTag;
      var yearOk = activeYear === 'all' || r.getAttribute('data-year') === activeYear;
      var on = tagOk && yearOk;
      r.hidden = !on;
      if (on) n++;
    });

    if (count) count.textContent = n;
    if (empty && emptyTag) {
      if (n === 0) {
        emptyTag.textContent = label();
        empty.classList.add('is-on');
      } else {
        empty.classList.remove('is-on');
      }
    }
    paintClear();
  }

  function paintTabs() {
    tabs.forEach(function (t) {
      var on = t.getAttribute('data-tag') === activeTag;
      t.classList.toggle('is-on', on);
      t.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }

  function paintYears() {
    years.forEach(function (y) {
      var on = y.getAttribute('data-year') === activeYear;
      y.classList.toggle('is-on', on);
      y.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }

  function reset() {
    activeTag = ALL_TAG;
    activeYear = 'all';
    paintTabs();
    paintYears();
    apply();
  }

  tabs.forEach(function (t) {
    t.addEventListener('click', function () {
      activeTag = t.getAttribute('data-tag') || ALL_TAG;
      paintTabs();
      apply();
    });
  });

  years.forEach(function (y) {
    y.addEventListener('click', function () {
      var year = y.getAttribute('data-year');
      // 再点一次当前年份就取消年份筛选
      activeYear = activeYear === year ? 'all' : year;
      paintYears();
      apply();
    });
  });

  if (clear) clear.addEventListener('click', reset);

  if (clearEmpty) {
    clearEmpty.addEventListener('click', function () {
      reset();
      tabs[0]?.focus({ preventScroll: true });
    });
  }

  apply();
})();
