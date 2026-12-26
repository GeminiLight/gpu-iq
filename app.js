/* ==========================================================================
   智卡比指数 · GPU-IQ Index — Application
   Zero dependencies. Renders every number from data.js so zh / en stay in sync.
   ========================================================================== */
(function () {
  'use strict';

  var DATA = window.ZKB_DATA;
  var I18N = window.ZKB_I18N;

  /* ------------------------------------------------------------------------
     Constants & state
     ------------------------------------------------------------------------ */
  var STAGE_H = 344;
  var REDUCE = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  var SC = { W: 1172, H: 510, L: 64, R: 1144, T: 16, B: 446 };
  var STAR_D = 'M0,-9.5 L2.4,-3.1 L9,-2.9 L3.8,1.1 L5.7,7.8 L0,4.2 L-5.7,7.8 L-3.8,1.1 L-9,-2.9 L-2.4,-3.1 Z';

  var BAR_DEFAULTS = {
    ratio: { axisMax: 15.5, ticks: [0, 5, 10, 15] },
    aa: { axisMax: 70, ticks: [0, 10, 20, 30, 40, 50, 60, 70] },
    compute: { axisMax: 200, ticks: [0, 50, 100, 150, 200] }
  };

  var PRESETS = [
    { id: 'p1', key: 'preset1', target: 'bytedance', aa: 45, compute: 35 },
    { id: 'p2', key: 'preset2', target: 'deepseek', aa: 48, compute: 3.5 },
    { id: 'p3', key: 'preset3', target: 'deepseek', aa: 65, compute: 180 }
  ];

  var CUSTOM_COLORS = ['#2563EB', '#7C3AED', '#059669', '#D97706', '#E11D48'];

  var state = {
    lang: 'zh',
    langAuto: true,
    metric: 'ratio',
    region: 'all',
    openOnly: false,
    search: '',
    expandedId: null,
    overrides: {},
    customs: [],
    customSeq: 1,
    customColor: '#2563EB',
    sort: { key: 'rank', dir: 'asc' },
    pinnedId: null,
    tipId: null
  };

  var barNodes = new Map();
  var scatterPts = new Map();
  var toastTimer = null;
  var resizeTimer = null;
  var spyRaf = null;

  /* ------------------------------------------------------------------------
     Tiny helpers
     ------------------------------------------------------------------------ */
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }

  function t(key, vars) {
    var dict = I18N[state.lang] || I18N.zh;
    var s = dict[key];
    if (s == null) s = I18N.zh[key];
    if (s == null) s = key;
    if (vars) {
      s = s.replace(/\{(\w+)\}/g, function (_, k) { return vars[k] == null ? '' : vars[k]; });
    }
    return s;
  }

  function tr(v) {
    if (v == null) return '';
    if (typeof v === 'string') return v;
    return v[state.lang] != null ? v[state.lang] : (v.zh || v.en || '');
  }

  function round2(n) { return Math.round(n * 100) / 100; }
  function fmtNum(v) {
    if (v == null) return '—';
    return String(Math.round(v * 100) / 100);
  }
  function fmtRatio(v) { return v == null ? '—' : v.toFixed(2); }

  function fmtCardsEn(v) {
    if (v == null) return '—';
    var cards = v * 10000;
    if (cards >= 1e6) {
      var m = cards / 1e6;
      var s = Math.abs(m - Math.round(m)) < 0.005 ? String(Math.round(m)) : m.toFixed(2).replace(/0$/, '').replace(/\.$/, '');
      return s + 'M';
    }
    if (cards >= 1000) return Math.round(cards / 1000) + 'k';
    return String(Math.round(cards));
  }

  function cardsUnit(v) {
    if (v == null) return '—';
    return state.lang === 'zh' ? fmtNum(v) + ' 万张' : fmtCardsEn(v) + ' cards';
  }

  function cardsShort(v) {
    if (v == null) return '—';
    return state.lang === 'zh' ? fmtNum(v) + ' 万卡' : fmtCardsEn(v) + ' cards';
  }

  function customLogo(color) {
    var svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48">' +
      '<rect width="48" height="48" rx="12" fill="#F4F1EA"/>' +
      '<path d="M24 8l4.4 11.2L40 20l-8.8 7.6L34 40l-10-6.2L14 40l2.8-12.4L8 20l11.6-.8z" fill="' + color + '"/>' +
      '</svg>';
    return 'data:image/svg+xml,' + encodeURIComponent(svg);
  }

  /* ------------------------------------------------------------------------
     Effective dataset (base + sandbox overrides + custom labs)
     ------------------------------------------------------------------------ */
  function getEffective() {
    var base = DATA.models.map(function (m) {
      var o = state.overrides[m.id];
      var aa = o ? o.aa : m.aa;
      var compute = o ? o.compute : m.compute;
      var ratio = (aa == null || compute == null) ? null : round2(aa / compute);
      return Object.assign({}, m, {
        aa: aa,
        compute: compute,
        ratio: ratio,
        shortText: typeof m.short === 'string' ? m.short : m.short[state.lang],
        isSim: !!o,
        isCustom: false
      });
    });

    var customs = state.customs.map(function (c) {
      return {
        id: c.id,
        vendor: { zh: t('customVendor'), en: t('customVendor') },
        name: c.name,
        short: c.name,
        shortText: c.name,
        aa: c.aa,
        aaExact: null,
        compute: c.compute,
        ratio: round2(c.aa / c.compute),
        costTask: null,
        color: c.color,
        logo: customLogo(c.color),
        logoClip: false,
        group: 'custom',
        openWeights: false,
        checkered: false,
        noApi: false,
        unranked: false,
        notes: null,
        isSim: true,
        isCustom: true
      };
    });

    var all = base.concat(customs);
    var ranks = computeRanks(all);
    all.forEach(function (m) { m.rank = ranks.has(m.id) ? ranks.get(m.id) : null; });
    return all;
  }

  function computeRanks(list) {
    var ranked = list.filter(function (m) { return m.ratio != null; });
    var map = new Map();
    ranked.forEach(function (m) {
      var better = 0;
      ranked.forEach(function (o) {
        if (o !== m && o.ratio > m.ratio + 1e-9) better++;
      });
      map.set(m.id, better + 1);
    });
    return map;
  }

  function metricValue(m, metric) {
    if (metric === 'ratio') return m.ratio;
    if (metric === 'aa') return m.aa;
    return m.compute;
  }

  function inRegion(m) {
    if (m.group !== 'custom' && state.region !== 'all' && m.group !== state.region) return false;
    if (state.openOnly && !m.openWeights && !m.isCustom) return false;
    return true;
  }

  function leaderOf(all) {
    var ranked = all.filter(function (m) { return m.ratio != null; });
    if (!ranked.length) return null;
    ranked.sort(function (a, b) { return b.ratio - a.ratio || b.aa - a.aa; });
    return ranked[0];
  }

  function kimiRatioOf(all) {
    var k = all.find(function (m) { return m.id === 'kimi'; });
    return k && k.ratio ? k.ratio : 13.33;
  }

  function sandboxSummaryParts(all) {
    var parts = [];
    Object.keys(state.overrides).forEach(function (id) {
      var m = all.find(function (x) { return x.id === id; });
      if (!m) return;
      parts.push(m.shortText + ' ' + m.aa + ' ' + t('aaUnit') + ' / ' + cardsShort(m.compute));
    });
    state.customs.forEach(function (c) {
      parts.push('★ ' + c.name + ' ' + c.aa + ' ' + t('aaUnit') + ' / ' + cardsShort(c.compute));
    });
    return parts;
  }

  /* ------------------------------------------------------------------------
     Static copy / metadata & Hero live KPIs
     ------------------------------------------------------------------------ */
  function setMeta(attr, key, val) {
    var el = document.head.querySelector('meta[' + attr + '="' + key + '"]');
    if (el) el.setAttribute('content', val);
  }

  function applyStatic() {
    document.documentElement.lang = state.lang === 'zh' ? 'zh-CN' : 'en';
    document.title = t('docTitle');
    setMeta('name', 'description', t('docDesc'));
    setMeta('property', 'og:title', t('docTitle'));
    setMeta('property', 'og:description', t('docDesc'));
    setMeta('property', 'og:locale', state.lang === 'zh' ? 'zh_CN' : 'en_US');
    setMeta('name', 'twitter:title', t('docTitle'));
    setMeta('name', 'twitter:description', t('docDesc'));

    $$('[data-i18n]').forEach(function (el) { el.textContent = t(el.dataset.i18n); });
    $$('[data-i18n-html]').forEach(function (el) { el.innerHTML = t(el.dataset.i18nHtml); });
    $$('[data-i18n-placeholder]').forEach(function (el) { el.setAttribute('placeholder', t(el.dataset.i18nPlaceholder)); });
    $$('[data-i18n-aria]').forEach(function (el) { el.setAttribute('aria-label', t(el.dataset.i18nAria)); });

    var cur = $('#langCurrent');
    if (cur) cur.textContent = t('langShort');

    $$('#langMenu .lang-item').forEach(function (item) {
      var on = item.dataset.lang === state.lang;
      item.classList.toggle('active', on);
      item.setAttribute('aria-checked', on ? 'true' : 'false');
    });

    var autoNote = $('#langAutoNote');
    var autoBtn = $('#langAutoBtn');
    if (autoNote) autoNote.hidden = !state.langAuto;
    if (autoBtn) autoBtn.hidden = state.langAuto;
  }

  function detectBrowserLang() {
    var list = (navigator.languages && navigator.languages.length)
      ? navigator.languages
      : [navigator.language || navigator.userLanguage || 'en'];
    for (var i = 0; i < list.length; i++) {
      var code = String(list[i] || '').toLowerCase();
      if (code.indexOf('zh') === 0) return 'zh';
      if (code.indexOf('en') === 0) return 'en';
    }
    return 'en';
  }

  function closeLangMenu() {
    var menu = $('#langMenu'), btn = $('#langBtn');
    if (menu) menu.hidden = true;
    if (btn) btn.setAttribute('aria-expanded', 'false');
  }

  function toggleLangMenu() {
    var menu = $('#langMenu'), btn = $('#langBtn');
    if (!menu || !btn) return;
    var opening = menu.hidden;
    menu.hidden = !opening;
    btn.setAttribute('aria-expanded', opening ? 'true' : 'false');
  }

  function renderHeroStats(all) {
    var ranked = all.filter(function (m) { return m.ratio != null; });
    var top = leaderOf(all);
    var openai = all.find(function (m) { return m.id === 'openai'; });
    var topRatioEl = $('#heroTopRatio');
    var topLabEl = $('#heroTopLab');
    var topLogoEl = $('#heroTopLogo');
    var spreadEl = $('#heroSpread');
    var countEl = $('#heroRankedCount');

    if (top && topRatioEl) topRatioEl.textContent = fmtRatio(top.ratio);
    if (top && topLabEl) topLabEl.textContent = t('heroStatTopLabel', { name: top.shortText });
    if (top && topLogoEl) {
      topLogoEl.src = top.logo;
      topLogoEl.classList.toggle('kimi-clip', !!top.logoClip);
    }
    if (top && openai && openai.ratio && spreadEl) {
      spreadEl.textContent = Math.round(top.ratio / openai.ratio) + '×';
    }
    if (countEl) countEl.textContent = String(ranked.length);
  }

  /* ------------------------------------------------------------------------
     Hover & focus coordination (bar focus + scatter crosshair)
     ------------------------------------------------------------------------ */
  function setBarHover(id) {
    var plot = $('#barPlot');
    if (!plot) return;
    var activeId = id || (state.pinnedId && barNodes.has(state.pinnedId) ? state.pinnedId : null);
    plot.classList.toggle('is-hovering', !!activeId);
    barNodes.forEach(function (n, key) {
      var hit = !!activeId && key === activeId;
      n.col.classList.toggle('is-hovered', hit);
      n.logoCell.classList.toggle('is-hovered', hit);
      n.labelCell.classList.toggle('is-hovered', hit);
    });
  }

  function drawCrosshair(id) {
    var ch = $('#scatterCrosshair');
    var svg = $('#scatterSvg');
    if (!ch) return;
    if (svg) {
      $$('.x-tick-lbl, .y-tick-lbl', svg).forEach(function (el) { el.style.opacity = ''; });
    }
    if (!id || !scatterPts.has(id)) {
      ch.innerHTML = '';
      return;
    }
    var p = scatterPts.get(id);
    var xf = p.x.toFixed(1), yf = p.y.toFixed(1);
    var xLab = state.lang === 'zh' ? fmtNum(p.compute) + '万' : fmtCardsEn(p.compute);
    var yLab = String(p.aa);
    var xPillW = Math.max(40, xLab.length * 7.2 + 14);
    var yPillW = Math.max(28, yLab.length * 7.2 + 12);

    if (svg) {
      $$('.x-tick-lbl', svg).forEach(function (el) {
        var tx = Number(el.getAttribute('x')) || 0;
        if (Math.abs(tx - p.x) < xPillW / 2 + 18) el.style.opacity = '0';
      });
      $$('.y-tick-lbl', svg).forEach(function (el) {
        var ty = Number(el.getAttribute('y')) || 0;
        if (Math.abs(ty - (p.y + 4)) < 15) el.style.opacity = '0';
      });
    }

    ch.innerHTML =
      '<line x1="' + xf + '" y1="' + yf + '" x2="' + xf + '" y2="' + SC.B + '" />' +
      '<line x1="' + SC.L + '" y1="' + yf + '" x2="' + xf + '" y2="' + yf + '" />' +
      '<rect class="ch-pill" x="' + (p.x - xPillW / 2).toFixed(1) + '" y="' + (SC.B + 8) + '" width="' + xPillW.toFixed(1) + '" height="18" rx="9" />' +
      '<text class="ch-txt" x="' + xf + '" y="' + (SC.B + 20.5) + '" text-anchor="middle">' + esc(xLab) + '</text>' +
      '<rect class="ch-pill" x="' + (SC.L - yPillW - 6).toFixed(1) + '" y="' + (p.y - 9).toFixed(1) + '" width="' + yPillW.toFixed(1) + '" height="18" rx="9" />' +
      '<text class="ch-txt" x="' + (SC.L - yPillW / 2 - 6).toFixed(1) + '" y="' + (p.y + 3.5).toFixed(1) + '" text-anchor="middle">' + esc(yLab) + '</text>';
  }

  function setScatterHover(id) {
    var shell = $('#scatterShell');
    if (!shell) return;
    var activeId = id || (state.pinnedId && scatterPts.has(state.pinnedId) ? state.pinnedId : null);
    shell.classList.toggle('is-hovering', !!activeId);
    $$('.dot-g, .pt-label', shell).forEach(function (el) {
      el.classList.toggle('is-hovered', !!activeId && el.dataset.id === activeId);
    });
    $$('#scatterCreators .creator-chip').forEach(function (el) {
      el.classList.toggle('is-hovered', !!activeId && el.dataset.id === activeId);
    });
    drawCrosshair(activeId);
  }

  /* ------------------------------------------------------------------------
     Tooltip (shared by bars, labels and scatter dots)
     ------------------------------------------------------------------------ */
  function buildTip(m, kimiRatio) {
    var vendor = tr(m.vendor);
    var badges = [];
    if (m.openWeights) badges.push('<span class="tip-badge open">' + esc(t('tagOpen')) + '</span>');
    if (m.noApi) badges.push('<span class="tip-badge dash">' + esc(t('tagNoApi')) + '</span>');
    if (m.isSim) badges.push('<span class="tip-badge sim">' + esc(t('tipSimBadge')) + '</span>');

    var rows = [];
    function row(k, v, cls) {
      rows.push('<span class="tip-k">' + esc(k) + '</span><span class="tip-v' + (cls ? ' ' + cls : '') + '">' + v + '</span>');
    }

    var aaKey = m.isSim ? 'tipSimAa' : 'tipAa';
    if (m.aa == null) {
      row(t('tipAa'), esc(t('tdPending')), 'is-null');
    } else if (m.isSim) {
      row(t(aaKey), String(m.aa) + '<small>' + esc(t('tipSimBadge')) + '</small>');
    } else {
      row(t('tipAa'), m.aaExact.toFixed(2) + '<small>' + esc(t('tipDisplay', { v: m.aa })) + '</small>');
    }

    row(t('tipCards'), m.compute == null ? '—' : esc(cardsUnit(m.compute)), m.compute == null ? 'is-null' : '');

    if (m.ratio == null) {
      row(t('tipRatio'), '—', 'is-null');
      row(t('tipVsKimi'), '—', 'is-null');
    } else {
      row(t('tipRatio'), '<span class="tip-ratio-big">' + fmtRatio(m.ratio) + '</span><small>' + esc(state.lang === 'zh' ? '分/万卡' : 'pts / 10k') + '</small>');
      if (m.id === 'kimi' && !m.isSim) {
        row(t('tipVsKimi'), esc(t('tipVsKimiBase')));
      } else {
        row(t('tipVsKimi'), (m.ratio / kimiRatio).toFixed(2) + '×');
      }
    }

    rows.push('<span class="tip-sep"></span>');

    if (m.costTask == null) {
      row(t('tipCost'), esc(m.noApi ? t('tipCostNoApi') : '—'), 'is-null');
    } else {
      row(t('tipCost'), '$' + m.costTask.toFixed(2));
    }

    var note = m.notes && !m.isSim && m.aa != null ? tr(m.notes) : '';
    return '<div class="tip-head">' +
      '<div class="tip-logo' + (m.logoClip ? ' kimi-clip' : '') + '"><img src="' + esc(m.logo) + '" alt=""></div>' +
      '<div class="tip-head-text"><div class="tip-vendor">' + esc(vendor) + '</div><div class="tip-model">' + esc(m.name) + '</div></div>' +
      '</div>' +
      (badges.length ? '<div class="tip-badges">' + badges.join('') + '</div>' : '') +
      '<div class="tip-rows">' + rows.join('') + '</div>' +
      (note ? '<div class="tip-note">' + esc(note) + '</div>' : '');
  }

  function positionTip(x, y) {
    var tip = $('#tip');
    if (!tip) return;
    var pad = 14, m = 8;
    var r = tip.getBoundingClientRect();
    var left = x + pad, top = y + pad;
    if (left + r.width > window.innerWidth - m) left = x - r.width - pad;
    if (top + r.height > window.innerHeight - m) top = y - r.height - pad;
    left = Math.max(m, Math.min(left, window.innerWidth - r.width - m));
    top = Math.max(m, Math.min(top, window.innerHeight - r.height - m));
    tip.style.left = Math.round(left) + 'px';
    tip.style.top = Math.round(top) + 'px';
  }

  function markActive(id) {
    $$('.bar-col, .logo-cell, .label-cell, .dot-g, .pt-label, .creator-chip').forEach(function (el) {
      el.classList.toggle('active', !!id && el.dataset.id === id);
    });
    setBarHover(id);
    setScatterHover(id);
  }

  function showTip(id, x, y) {
    var tip = $('#tip');
    if (!tip) return;
    var all = getEffective();
    var m = all.find(function (x2) { return x2.id === id; });
    if (!m) return;
    tip.innerHTML = buildTip(m, kimiRatioOf(all));
    tip.classList.add('show');
    state.tipId = id;
    positionTip(x, y);
  }

  function hideTip() {
    var tip = $('#tip');
    if (tip) tip.classList.remove('show');
    state.tipId = null;
  }

  function unpinTip() {
    state.pinnedId = null;
    markActive(null);
    hideTip();
  }

  function wireTip(el, id, kind) {
    el.addEventListener('mouseenter', function (e) {
      if (kind === 'bar') setBarHover(id);
      if (kind === 'scatter') setScatterHover(id);
      if (!state.pinnedId) showTip(id, e.clientX, e.clientY);
    });
    el.addEventListener('mousemove', function (e) {
      if (state.pinnedId) return;
      if (state.tipId !== id) showTip(id, e.clientX, e.clientY);
      else positionTip(e.clientX, e.clientY);
    });
    el.addEventListener('mouseleave', function () {
      if (kind === 'bar') setBarHover(null);
      if (kind === 'scatter') setScatterHover(null);
      if (!state.pinnedId) hideTip();
    });
    el.addEventListener('click', function (e) {
      e.stopPropagation();
      if (state.pinnedId === id) { unpinTip(); return; }
      state.pinnedId = id;
      markActive(id);
      showTip(id, e.clientX, e.clientY);
    });
    el.addEventListener('focus', function () {
      if (kind === 'bar') setBarHover(id);
      if (kind === 'scatter') setScatterHover(id);
      if (state.pinnedId) return;
      var r = el.getBoundingClientRect();
      showTip(id, r.left + r.width / 2, r.top + r.height / 2);
    });
    el.addEventListener('blur', function () {
      if (kind === 'bar') setBarHover(null);
      if (kind === 'scatter') setScatterHover(null);
      if (!state.pinnedId) hideTip();
    });
    el.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        e.stopPropagation();
        var r = el.getBoundingClientRect();
        if (state.pinnedId === id) { unpinTip(); } else {
          state.pinnedId = id;
          markActive(id);
          showTip(id, r.left + r.width / 2, r.top + r.height / 2);
        }
      }
    });
  }

  /* ------------------------------------------------------------------------
     Toast + share
     ------------------------------------------------------------------------ */
  function showToast(msg) {
    var el = $('#toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('show'); }, 2400);
  }

  function shareUrl() {
    if (location.protocol === 'http:' || location.protocol === 'https:') {
      var path = location.pathname.replace(/index\.html$/, '');
      return location.origin + path;
    }
    return DATA.canonicalUrl;
  }

  var shareResetTimer = null;

  function copyShare() {
    var text = t('shareText') + '\n' + shareUrl();
    var done = function (ok) {
      showToast(t(ok ? 'toastCopied' : 'toastCopyFail'));
      var btn = $('#shareBtn');
      if (ok && btn) {
        var lbl = btn.querySelector('.share-label');
        btn.classList.add('copied');
        if (lbl) lbl.textContent = t('shareCopied');
        if (shareResetTimer) clearTimeout(shareResetTimer);
        shareResetTimer = setTimeout(function () {
          btn.classList.remove('copied');
          if (lbl) lbl.textContent = t('share');
        }, 1800);
      }
    };

    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(function () { done(true); }, function () { legacyCopy(text, done); });
    } else {
      legacyCopy(text, done);
    }
  }

  function legacyCopy(text, done) {
    var ok = false;
    try {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '0';
      ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      ta.setSelectionRange(0, text.length);
      ok = document.execCommand('copy');
      document.body.removeChild(ta);
    } catch (e) { ok = false; }
    done(ok);
  }

  /* ------------------------------------------------------------------------
     Section 1 — AA-native vertical bar chart
     ------------------------------------------------------------------------ */
  function barSortComparator(metric) {
    return function (a, b) {
      var va = metricValue(a, metric), vb = metricValue(b, metric);
      if (va == null && vb == null) return 0;
      if (va == null) return 1;
      if (vb == null) return -1;
      if (vb !== va) return vb - va;
      if (metric === 'compute') {
        var ra = a.aa != null ? a.aa / a.compute : Infinity;
        var rb = b.aa != null ? b.aa / b.compute : Infinity;
        return ra - rb;
      }
      return ((b.aa == null ? -1 : b.aa) - (a.aa == null ? -1 : a.aa)) ||
        ((b.ratio == null ? -1 : b.ratio) - (a.ratio == null ? -1 : a.ratio));
    };
  }

  function computeAxis(metric, maxVal) {
    var def = BAR_DEFAULTS[metric];
    if (!maxVal || maxVal <= def.axisMax + 1e-9) return { axisMax: def.axisMax, ticks: def.ticks.slice() };
    var raw = maxVal * 1.06;
    var mag = Math.pow(10, Math.floor(Math.log10(raw / 4)));
    var mults = [1, 2, 2.5, 5, 10];
    var step = 10 * mag;
    for (var i = 0; i < mults.length; i++) {
      var s = mults[i] * mag;
      if (Math.ceil(raw / s) <= 6) { step = s; break; }
    }
    var axisMax = Math.ceil(raw / step) * step;
    var ticks = [];
    for (var v = 0; v <= axisMax + 1e-9; v += step) ticks.push(Math.round(v * 100) / 100);
    return { axisMax: axisMax, ticks: ticks };
  }

  function barTickLabel(tick, metric) {
    if (metric === 'compute' && state.lang === 'en') return tick === 0 ? '0' : fmtCardsEn(tick);
    return fmtNum(tick);
  }

  function syncBarNodes(all) {
    var ids = {};
    all.forEach(function (m) { ids[m.id] = true; });

    Array.from(barNodes.keys()).forEach(function (id) {
      if (ids[id]) return;
      var n = barNodes.get(id);
      n.col.remove();
      n.logoCell.remove();
      n.labelCell.remove();
      barNodes.delete(id);
    });

    var fresh = [];
    var barsRow = $('#barsRow'), logosRow = $('#logosRow'), labelsRow = $('#labelsRow');
    if (!barsRow || !logosRow || !labelsRow) return fresh;

    all.forEach(function (m) {
      if (barNodes.has(m.id)) return;

      var col = document.createElement('div');
      col.className = 'bar-col';
      col.dataset.id = m.id;
      col.tabIndex = 0;
      col.setAttribute('role', 'button');
      col.innerHTML =
        '<span class="val-above"></span>' +
        '<div class="bar"><span class="val-inside hidden"></span></div>';

      var logoCell = document.createElement('div');
      logoCell.className = 'logo-cell' + (m.logoClip ? ' kimi-clip' : '');
      logoCell.dataset.id = m.id;
      logoCell.innerHTML = '<img src="' + esc(m.logo) + '" alt="' + esc(tr(m.vendor)) + '" />';

      var labelCell = document.createElement('div');
      labelCell.className = 'label-cell';
      labelCell.dataset.id = m.id;
      labelCell.innerHTML = '<div class="slanted-wrap"><div class="sl-main"></div><div class="sl-sub"></div></div>';

      barsRow.appendChild(col);
      logosRow.appendChild(logoCell);
      labelsRow.appendChild(labelCell);

      var node = {
        col: col,
        logoCell: logoCell,
        labelCell: labelCell,
        bar: col.querySelector('.bar'),
        valInside: col.querySelector('.val-inside'),
        valAbove: col.querySelector('.val-above'),
        slMain: labelCell.querySelector('.sl-main'),
        slSub: labelCell.querySelector('.sl-sub'),
        img: logoCell.querySelector('img')
      };

      wireTip(col, m.id, 'bar');
      wireTip(logoCell, m.id, 'bar');
      wireTip(labelCell, m.id, 'bar');
      barNodes.set(m.id, node);
      fresh.push(m.id);
    });

    return fresh;
  }

  function renderBarGrid(axis, metric) {
    var stage = $('#barStage');
    if (!stage) return;
    $$('.dot-line', stage).forEach(function (el) { el.remove(); });
    axis.ticks.forEach(function (tk) {
      var line = document.createElement('div');
      line.className = 'dot-line' + (tk === 0 ? ' base' : '');
      line.style.bottom = ((tk / axis.axisMax) * STAGE_H).toFixed(1) + 'px';
      if (tk !== 0) {
        var sp = document.createElement('span');
        sp.textContent = barTickLabel(tk, metric);
        line.appendChild(sp);
      }
      stage.insertBefore(line, stage.firstChild);
    });
  }

  function layoutBar(all) {
    var metric = state.metric;
    var visible = all.filter(function (m) {
      return inRegion(m) && metricValue(m, metric) != null;
    });
    var sorted = visible.slice().sort(barSortComparator(metric));

    var orderMap = new Map();
    sorted.forEach(function (m, idx) { orderMap.set(m.id, idx); });

    var barsRow = $('#barsRow');
    var emptyOld = barsRow ? barsRow.querySelector('.bar-empty-state') : null;
    if (emptyOld) emptyOld.remove();

    var template = 'repeat(' + Math.max(sorted.length, 1) + ', minmax(0, 1fr))';
    ['#barsRow', '#logosRow', '#labelsRow'].forEach(function (sel) {
      var el = $(sel);
      if (el) el.style.gridTemplateColumns = template;
    });

    var maxVal = sorted.length ? Math.max.apply(null, sorted.map(function (m) { return metricValue(m, metric); })) : 0;
    var axis = computeAxis(metric, maxVal);
    renderBarGrid(axis, metric);

    if (!sorted.length && barsRow) {
      var emp = document.createElement('div');
      emp.className = 'bar-empty-state';
      emp.textContent = t('tableEmpty');
      barsRow.appendChild(emp);
    }

    all.forEach(function (m) {
      var node = barNodes.get(m.id);
      if (!node) return;
      var seqVal = orderMap.get(m.id);
      if (seqVal === undefined) {
        node.col.style.display = 'none';
        node.logoCell.style.display = 'none';
        node.labelCell.style.display = 'none';
        return;
      }
      node.col.style.display = '';
      node.logoCell.style.display = '';
      node.labelCell.style.display = '';
      node.col.style.order = String(seqVal);
      node.logoCell.style.order = String(seqVal);
      node.labelCell.style.order = String(seqVal);

      var val = metricValue(m, metric);
      node.bar.className = 'bar' + (m.checkered ? ' c-checkered' : '') + (m.isCustom ? ' is-custom' : '');
      node.bar.style.backgroundColor = m.color;
      node.bar.style.display = 'flex';

      var px = Math.max(2, Math.min(STAGE_H, (val / axis.axisMax) * STAGE_H));
      node.bar.style.height = px.toFixed(1) + 'px';
      var label = metric === 'ratio' ? fmtRatio(val)
        : metric === 'aa' ? fmtNum(val)
          : (state.lang === 'zh' ? fmtNum(val) : fmtCardsEn(val));
      if (px >= 42) {
        node.valInside.textContent = label;
        node.valInside.classList.remove('hidden');
        node.valAbove.textContent = '';
      } else {
        node.valInside.textContent = '';
        node.valInside.classList.add('hidden');
        node.valAbove.textContent = label;
      }

      node.slMain.textContent = m.shortText;
      var sub;
      if (m.aa == null) {
        sub = state.lang === 'zh'
          ? fmtNum(m.compute) + ' 万卡'
          : fmtCardsEn(m.compute) + ' cards';
      } else {
        sub = state.lang === 'zh'
          ? m.aa + ' 分 · ' + fmtNum(m.compute) + ' 万卡'
          : m.aa + ' pts · ' + fmtCardsEn(m.compute) + ' cards';
      }
      node.slSub.textContent = sub;
      node.slMain.title = m.name;
      node.col.setAttribute('aria-label', tr(m.vendor) + ' ' + m.name + ': ' + label);
      node.img.alt = tr(m.vendor) + ' ' + m.name;
      node.img.src = m.logo;
      node.labelCell.classList.toggle('is-custom', !!m.isCustom);
    });

    /* Subtle sandbox banner (only when sandbox overrides/customs exist) */
    var simBanner = $('#barSimBanner'), simBannerText = $('#barSimBannerText');
    if (simBanner && simBannerText) {
      var parts = sandboxSummaryParts(all);
      if (parts.length) {
        simBanner.hidden = false;
        simBannerText.textContent = t('barSimBanner', { list: parts.join(' · ') });
      } else {
        simBanner.hidden = true;
      }
    }

    /* Quiet bottom footnote (only show when Meta checkered bar is visible) */
    var metaShown = sorted.some(function (m) { return m.id === 'meta'; });
    var fnRow = $('#barFootnoteRow');
    if (fnRow) fnRow.hidden = !metaShown;
    var fnMeta = $('#footnoteMeta');
    if (fnMeta) fnMeta.style.display = metaShown ? '' : 'none';
  }

  function renderBar(all, opts) {
    opts = opts || {};
    var plot = $('#barPlot');
    var fresh = syncBarNodes(all);
    var animate = opts.animate !== false && !REDUCE;

    if (!animate && plot) {
      plot.classList.remove('anim-ready');
    } else if (animate && plot) {
      plot.classList.add('anim-ready');
      if (fresh.length) { void $('#barsRow').offsetHeight; }
    }

    var first = new Map();
    var targets = [];
    if (animate) {
      barNodes.forEach(function (n, id) {
        if (fresh.indexOf(id) !== -1) return;
        [n.col, n.logoCell, n.labelCell].forEach(function (el) {
          if (el.style.display !== 'none') {
            first.set(el, el.getBoundingClientRect());
            targets.push(el);
          }
        });
      });
    }

    layoutBar(all);

    if (!animate && plot) {
      requestAnimationFrame(function () {
        requestAnimationFrame(function () { plot.classList.add('anim-ready'); });
      });
    }

    if (animate && targets.length) {
      targets.forEach(function (el) {
        if (el.style.display === 'none') return;
        var a = first.get(el);
        if (!a) return;
        var b = el.getBoundingClientRect();
        var dx = a.left - b.left;
        if (Math.abs(dx) > 0.5) {
          el.animate(
            [{ transform: 'translateX(' + dx.toFixed(1) + 'px)' }, { transform: 'translateX(0)' }],
            { duration: 500, easing: 'cubic-bezier(.22,.8,.24,1)' }
          );
        }
      });
    }
  }

  /* ------------------------------------------------------------------------
     Section 2 — AA-native log Pareto scatter
     ------------------------------------------------------------------------ */
  function renderScatter(all) {
    var svg = $('#scatterSvg'), layer = $('#scatterLabels');
    if (!svg || !layer) return;

    var visible = all.filter(inRegion);
    var withAA = visible.filter(function (m) { return m.aa != null; });

    var scores = withAA.map(function (m) { return m.aa; });
    var comps = withAA.map(function (m) { return m.compute; });
    var maxScore = scores.length ? Math.max.apply(null, scores) : 70;
    var minScore = scores.length ? Math.min.apply(null, scores) : 30;
    var minC = comps.length ? Math.min.apply(null, comps) : 2.2;
    var maxC = comps.length ? Math.max.apply(null, comps) : 180;

    var yMin = minScore < 32.5 ? 20 : 30;
    var yMax = maxScore > 67.5 ? 80 : 70;
    var xMin = minC < 2.2 ? Math.max(0.5, Math.round((minC / 1.25) * 100) / 100) : 2.2;
    var xMax = maxC > 230 ? Math.ceil((maxC * 1.12) / 10) * 10 : 260;

    var logMin = Math.log10(xMin);
    var logSpan = Math.log10(xMax) - logMin;
    function X(c) { return SC.L + ((Math.log10(c) - logMin) / logSpan) * (SC.R - SC.L); }
    function Y(s) { return SC.T + ((yMax - s) / (yMax - yMin)) * (SC.B - SC.T); }

    var xTicks = [1, 2, 3, 5, 10, 20, 50, 100, 200, 300, 500, 1000].filter(function (v) {
      return v >= xMin && v <= xMax && X(v) >= SC.L + 30 && X(v) <= SC.R - 26;
    });
    var yTicks = [];
    for (var yv = yMin; yv <= yMax + 1e-9; yv += 10) yTicks.push(yv);

    var paretoCand = withAA.filter(function (m) { return !m.noApi; }).slice().sort(function (a, b) {
      return a.compute - b.compute || b.aa - a.aa;
    });
    var frontier = [];
    var best = -Infinity;
    paretoCand.forEach(function (m) {
      if (m.aa > best + 1e-9) { frontier.push(m); best = m.aa; }
    });

    var xq = X(20), yq = Y(38);

    var s = '';
    if (xq > SC.L + 20 && yq > SC.T + 20) {
      s += '<rect x="' + SC.L + '" y="' + SC.T + '" width="' + (xq - SC.L).toFixed(1) + '" height="' + (yq - SC.T).toFixed(1) + '" fill="#EAF7EC" stroke="#D3EED8" stroke-width="1" rx="2" />';
      s += '<text x="' + (SC.L + 13) + '" y="' + (SC.T + 21) + '" fill="#2C7A4B" fill-opacity="0.72" font-size="11.5" font-weight="500">' + esc(t('quadrantHint')) + '</text>';
    }
    if (SC.R > xq && SC.B > yq) {
      s += '<rect x="' + xq.toFixed(1) + '" y="' + yq.toFixed(1) + '" width="' + (SC.R - xq).toFixed(1) + '" height="' + (SC.B - yq).toFixed(1) + '" fill="#F6F7F9" rx="2" />';
    }

    s += '<g class="stems" id="scatterStems"></g>';
    s += '<g class="crosshair" id="scatterCrosshair"></g>';

    if (frontier.length >= 2) {
      var ptsStr = frontier.map(function (m) { return X(m.compute).toFixed(1) + ',' + Y(m.aa).toFixed(1); }).join(' ');
      s += '<polyline points="' + ptsStr + '" fill="none" stroke="#262626" stroke-width="1.8" stroke-dasharray="2 5" stroke-linecap="round" />';
    }

    s += '<g stroke="#9CA3AF" stroke-width="1">';
    yTicks.forEach(function (tv) {
      var py = Y(tv).toFixed(1);
      s += '<line x1="59" y1="' + py + '" x2="64" y2="' + py + '" />';
    });
    s += '</g><g fill="#4B5563" font-size="11.5" text-anchor="end">';
    yTicks.forEach(function (tv) {
      s += '<text class="y-tick-lbl" x="54" y="' + (Y(tv) + 4.5).toFixed(1) + '">' + tv + '</text>';
    });
    s += '</g>';
    var midY = ((SC.T + SC.B) / 2).toFixed(1);
    s += '<text x="16" y="' + midY + '" fill="#111827" font-size="12.5" font-weight="500" text-anchor="middle" transform="rotate(-90 16 ' + midY + ')">' + esc(t('axisY')) + '</text>';

    s += '<g stroke="#9CA3AF" stroke-width="1">';
    xTicks.forEach(function (tv) {
      var px = X(tv).toFixed(1);
      s += '<line x1="' + px + '" y1="' + SC.B + '" x2="' + px + '" y2="' + (SC.B + 6) + '" />';
    });
    s += '</g><g fill="#4B5563" font-size="11.5" text-anchor="middle">';
    xTicks.forEach(function (tv) {
      var lab = state.lang === 'zh' ? fmtNum(tv) + '万' : fmtCardsEn(tv);
      s += '<text class="x-tick-lbl" x="' + X(tv).toFixed(1) + '" y="' + (SC.B + 22) + '">' + esc(lab) + '</text>';
    });
    s += '</g>';
    s += '<text x="' + ((SC.L + SC.R) / 2) + '" y="' + (SC.B + 51) + '" fill="#111827" font-size="12.5" font-weight="500" text-anchor="middle">' + esc(t('axisX')) + '</text>';

    scatterPts = new Map();
    var dotsHtml = '';
    withAA.forEach(function (m) {
      var x = X(m.compute), y = Y(m.aa);
      var xf = x.toFixed(1), yf = y.toFixed(1);
      scatterPts.set(m.id, { x: x, y: y, aa: m.aa, compute: m.compute });
      var aria = tr(m.vendor) + ' ' + m.name + ' — AA ' + m.aa + (m.ratio != null ? ', GPU-IQ ' + fmtRatio(m.ratio) : '');
      var shape;
      if (m.isCustom) {
        shape = '<circle cx="' + xf + '" cy="' + yf + '" r="11.5" fill="none" stroke="' + esc(m.color) + '" stroke-width="1" stroke-dasharray="2 2.4" opacity=".7"/>' +
          '<path class="dot-star" d="' + STAR_D + '" transform="translate(' + xf + ' ' + yf + ')" fill="' + esc(m.color) + '" stroke="#FFFFFF" stroke-width="1.5" stroke-linejoin="round"/>';
      } else {
        shape = (m.isSim ? '<circle cx="' + xf + '" cy="' + yf + '" r="10.5" fill="none" stroke="' + esc(m.color) + '" stroke-width="1" stroke-dasharray="2 2.4" opacity=".65"/>' : '') +
          '<circle class="dot" cx="' + xf + '" cy="' + yf + '" r="7" fill="' + esc(m.color) + '" stroke="#FFFFFF" stroke-width="1.6"/>';
      }
      dotsHtml += '<g class="dot-g" data-id="' + esc(m.id) + '" tabindex="0" role="button" aria-label="' + esc(aria) + '">' +
        shape + '<circle cx="' + xf + '" cy="' + yf + '" r="' + (m.isCustom ? 18 : 16) + '" fill="transparent"/></g>';
    });
    s += dotsHtml;
    svg.innerHTML = s;

    var labelOrder = withAA.slice().sort(function (a, b) {
      return ((a.rank == null ? 99 : a.rank) - (b.rank == null ? 99 : b.rank)) || (b.aa - a.aa) || (a.compute - b.compute);
    });
    layer.innerHTML = labelOrder.map(function (m) {
      var cls = ['pt-label'];
      if (m.rank != null && m.rank <= 3) cls.push('highlight');
      if (m.isCustom) cls.push('is-custom');
      if (m.logoClip) cls.push('kimi-clip');
      return '<button type="button" class="' + cls.join(' ') + '" data-id="' + esc(m.id) + '" data-prio="' + (m.rank == null ? 99 : m.rank) + '">' +
        '<img src="' + esc(m.logo) + '" alt="">' +
        '<span class="pt-name">' + esc(m.shortText) + '</span>' +
        '<span class="pt-ratio">(' + fmtRatio(m.ratio) + ')</span>' +
        '</button>';
    }).join('');

    placeScatterLabels();

    $$('.pt-label', layer).forEach(function (el) { wireTip(el, el.dataset.id, 'scatter'); });
    $$('.dot-g', svg).forEach(function (g) { wireTip(g, g.dataset.id, 'scatter'); });

    var legendEl = $('#scatterCreators');
    if (legendEl) {
      var lg = withAA.slice().sort(function (a, b) { return ((b.ratio == null ? -1 : b.ratio) - (a.ratio == null ? -1 : a.ratio)); });
      legendEl.innerHTML = lg.map(function (m) {
        var name = m.isCustom ? m.name : tr(m.vendor);
        var swatch = m.isCustom
          ? '<span class="cr-star">★</span>'
          : '<span class="swatch-star-dot" style="background:' + esc(m.color) + '"></span>';
        return '<button type="button" class="creator-chip" data-id="' + esc(m.id) + '">' + swatch + esc(name) + '</button>';
      }).join('');

      $$('.creator-chip', legendEl).forEach(function (chip) {
        var cid = chip.dataset.id;
        chip.addEventListener('mouseenter', function () { setScatterHover(cid); });
        chip.addEventListener('mouseleave', function () { setScatterHover(null); });
        chip.addEventListener('click', function (e) {
          e.stopPropagation();
          if (state.pinnedId === cid) { unpinTip(); return; }
          state.pinnedId = cid;
          markActive(cid);
          var r = chip.getBoundingClientRect();
          showTip(cid, r.left + r.width / 2, r.bottom + 4);
        });
      });
    }
  }

  function placeScatterLabels() {
    var shell = $('#scatterShell');
    var layer = $('#scatterLabels');
    if (!shell || !layer) return;
    var W = shell.clientWidth;
    var H = shell.clientHeight;
    if (!W || !H) return;
    var scale = W / SC.W;
    var axisTop = (SC.B + 5) * scale;
    var minX = Math.max(4, 54 * scale * 0.96);

    var occupied = [
      { x: (SC.L + 6) * scale, y: (SC.T + 4) * scale, w: 185 * scale, h: 26 * scale }
    ];

    var dots = [];
    scatterPts.forEach(function (p, id) {
      dots.push({ id: id, x: p.x * scale, y: p.y * scale, r: 9 });
    });

    var labels = $$('.pt-label', layer);
    labels.forEach(function (el) { el.style.left = '0px'; el.style.top = '0px'; });

    var items = labels.map(function (el) {
      return {
        el: el, id: el.dataset.id, w: el.offsetWidth || 120, h: el.offsetHeight || 20,
        prio: Number(el.dataset.prio) || 99
      };
    }).sort(function (a, b) { return a.prio - b.prio; });

    var placed = [];
    function overlaps(a, b, pad) {
      return !(a.x + a.w + pad <= b.x || b.x + b.w + pad <= a.x || a.y + a.h + pad <= b.y || b.y + b.h + pad <= a.y);
    }
    function overlapArea(a, b) {
      var ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
      var oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      return ox > 0 && oy > 0 ? ox * oy : 0;
    }

    items.forEach(function (it) {
      var p = scatterPts.get(it.id);
      if (!p) return;
      var dx = p.x * scale, dy = p.y * scale;
      var w = it.w, h = it.h;
      var g = 9;
      var raw = (it.id === 'google')
        ? [
          [dx - w - 8, dy - h - 7],
          [dx - w / 2, dy - g - h],
          [dx - g - w, dy - h / 2],
          [dx + g, dy - h / 2],
          [dx - w / 2, dy + g],
          [dx + 7, dy - h - 5],
          [dx + 7, dy + 5],
          [dx - w - 7, dy + 5]
        ]
        : [
          [dx + g, dy - h / 2],
          [dx - g - w, dy - h / 2],
          [dx - w / 2, dy - g - h],
          [dx - w / 2, dy + g],
          [dx + 7, dy - h - 5],
          [dx - w - 7, dy - h - 5],
          [dx + 7, dy + 5],
          [dx - w - 7, dy + 5],
          [dx + 20, dy - h / 2],
          [dx - 20 - w, dy - h / 2],
          [dx - w / 2, dy - g - h - 12],
          [dx - w / 2, dy + g + 12],
          [dx - w / 2, dy - g - h - 30],
          [dx - w / 2, dy + g + 30],
          [dx - w - 16, dy - h - 6],
          [dx + 16, dy - h - 6],
          [dx - w - 16, dy + 6],
          [dx + 16, dy + 6],
          [dx + g, dy - h - 14],
          [dx - g - w, dy - h - 14],
          [dx + g, dy + 14],
          [dx - g - w, dy + 14],
          [dx - w / 2, dy - g - h - 48],
          [dx - w / 2, dy + g + 48]
        ];

      function inBounds(r) {
        return r.x >= minX && r.y >= 2 && r.x + r.w <= W - 4 && r.y + r.h <= axisTop - 1;
      }
      function hitsDot(r, ownId) {
        for (var i = 0; i < dots.length; i++) {
          var d = dots[i];
          if (d.id === ownId) continue;
          if (!(r.x + r.w + 2 < d.x - d.r || d.x + d.r + 2 < r.x || r.y + r.h + 2 < d.y - d.r || d.y + d.r + 2 < r.y)) return true;
        }
        return false;
      }
      function blocked(r, ownId) {
        for (var i = 0; i < occupied.length; i++) if (overlaps(r, occupied[i], 2)) return true;
        for (var j = 0; j < placed.length; j++) if (overlaps(r, placed[j], 4)) return true;
        return hitsDot(r, ownId);
      }

      var best = null;
      for (var i = 0; i < raw.length; i++) {
        var cand = { x: raw[i][0], y: raw[i][1], w: w, h: h };
        if (inBounds(cand) && !blocked(cand, it.id)) { best = cand; break; }
      }

      if (!best) {
        var cands = [];
        var xStart = Math.max(minX, dx - 300);
        var xEnd = Math.min(W - 4 - w, dx + 90);
        var yStart = Math.max(2, dy - 140);
        var yEnd = Math.min(axisTop - 1 - h, dy + 150);
        for (var gy = yStart; gy <= yEnd; gy += 8) {
          for (var gx = xStart; gx <= xEnd; gx += 8) {
            var r2 = { x: gx, y: gy, w: w, h: h };
            if (!blocked(r2, it.id)) {
              var cxp = gx + w / 2 - dx, cyp = gy + h / 2 - dy;
              cands.push({ r: r2, d: cxp * cxp + cyp * cyp });
            }
          }
        }
        if (cands.length) {
          cands.sort(function (a, b) { return a.d - b.d; });
          best = cands[0].r;
        }
      }

      if (!best) {
        var bestOv = Infinity;
        raw.forEach(function (slot) {
          var r3 = {
            x: clamp(slot[0], minX, Math.max(minX, W - 4 - w)),
            y: clamp(slot[1], 2, Math.max(2, axisTop - 1 - h)),
            w: w, h: h
          };
          var ov = 0;
          occupied.forEach(function (o) { ov += overlapArea(r3, o); });
          placed.forEach(function (o) { ov += overlapArea(r3, o) * 30; });
          dots.forEach(function (d) {
            if (d.id === it.id) return;
            ov += overlapArea(r3, { x: d.x - d.r, y: d.y - d.r, w: d.r * 2, h: d.r * 2 }) * 30;
          });
          if (ov < bestOv) { bestOv = ov; best = r3; }
        });
      }

      if (!best) return;
      it.rect = best;
      it.dotX = dx;
      it.dotY = dy;
      it.el.style.left = best.x.toFixed(1) + 'px';
      it.el.style.top = best.y.toFixed(1) + 'px';
      placed.push({ x: best.x, y: best.y, w: best.w, h: best.h });
    });

    var stems = $('#scatterStems');
    if (stems) {
      var html = '';
      items.forEach(function (it) {
        if (!it.rect) return;
        var r = it.rect, dx = it.dotX, dy = it.dotY;
        var cx = clamp(dx, r.x, r.x + r.w);
        var cy = clamp(dy, r.y, r.y + r.h);
        var dist = Math.hypot(cx - dx, cy - dy);
        if (dist > 17) {
          var x1 = (dx + (cx - dx) * (8 / dist)) / scale, y1 = (dy + (cy - dy) * (8 / dist)) / scale;
          var x2 = (cx + (dx - cx) * (2 / dist)) / scale, y2 = (cy + (dy - cy) * (2 / dist)) / scale;
          html += '<line x1="' + x1.toFixed(1) + '" y1="' + y1.toFixed(1) + '" x2="' + x2.toFixed(1) + '" y2="' + y2.toFixed(1) + '"/>';
        }
      });
      stems.innerHTML = html;
    }
  }

  /* ------------------------------------------------------------------------
     Section 2 — Authentic Artificial Analysis Models Leaderboard
     ------------------------------------------------------------------------ */
  function regionLabel(group) {
    if (group === 'cn') return t('regionCn');
    if (group === 'us') return t('regionUs');
    return t('regionCustom');
  }

  function renderTable(all) {
    var table = $('.leaderboard');
    if (!table) return;
    var tbody = table.querySelector('tbody');
    if (!tbody) return;

    $$('thead .th-btn', table).forEach(function (btn) {
      var k = btn.dataset.sort;
      var active = state.sort.key === k;
      btn.classList.toggle('sorted', active);
      var th = btn.closest('th');
      if (th) th.setAttribute('aria-sort', active ? (state.sort.dir === 'asc' ? 'ascending' : 'descending') : 'none');
      var ar = btn.querySelector('.sort-arrow');
      if (ar) ar.textContent = active ? (state.sort.dir === 'asc' ? '↑' : '↓') : '↕';
    });

    var meta = $('#tableMetaRight');
    if (meta) meta.textContent = t('tableMetaRight', { n: all.length });

    var q = state.search.trim().toLowerCase();
    var filtered = all.filter(function (m) {
      if (!inRegion(m)) return false;
      if (!q) return true;
      var hay = [
        tr(m.vendor),
        m.vendor && m.vendor.zh ? m.vendor.zh : '',
        m.vendor && m.vendor.en ? m.vendor.en : '',
        m.name,
        m.shortText,
        m.notes ? tr(m.notes) : ''
      ].join(' ').toLowerCase();
      return hay.indexOf(q) !== -1;
    });

    var countEl = $('#tableCountShown');
    if (countEl) countEl.textContent = filtered.length === all.length
      ? String(all.length)
      : filtered.length + ' / ' + all.length;

    var clearBtn = $('#tableSearchClear');
    if (clearBtn) clearBtn.hidden = !state.search;

    if (!filtered.length) {
      tbody.innerHTML = '<tr><td colspan="6" class="lb-empty-cell">' +
        esc(t('tableEmpty')) +
        '<button type="button" class="lb-clear-btn" id="lbClearFilters">' + esc(t('tableClearFilters')) + '</button>' +
        '</td></tr>';
      return;
    }

    var top = leaderOf(all);
    var leaderRatio = top && top.ratio ? top.ratio : 13.33;
    var maxRatio = all.reduce(function (mx, m) {
      return m.ratio != null && m.ratio > mx ? m.ratio : mx;
    }, 13.33);
    var maxAa = Math.max(70, all.reduce(function (mx, m) { return m.aa != null && m.aa > mx ? m.aa : mx; }, 70));
    var maxLogComp = Math.log10(Math.max(200, all.reduce(function (mx, m) { return m.compute != null && m.compute > mx ? m.compute : mx; }, 200)));

    var key = state.sort.key;
    var sign = state.sort.dir === 'asc' ? 1 : -1;

    var sorted = filtered.slice().sort(function (a, b) {
      var va, vb;
      switch (key) {
        case 'rank': va = a.rank; vb = b.rank; break;
        case 'lab': va = (tr(a.vendor) + ' ' + a.name).toLowerCase(); vb = (tr(b.vendor) + ' ' + b.name).toLowerCase(); break;
        case 'aa': va = a.aa; vb = b.aa; break;
        case 'compute': va = a.compute; vb = b.compute; break;
        case 'ratio': va = a.ratio; vb = b.ratio; break;
        default: va = a.costTask; vb = b.costTask;
      }
      var na = va == null, nb = vb == null;
      if (na && nb) {
        return ((a.rank == null ? 999 : a.rank) - (b.rank == null ? 999 : b.rank)) || a.id.localeCompare(b.id);
      }
      if (na) return 1;
      if (nb) return -1;
      if (key === 'lab') return sign * String(va).localeCompare(String(vb), state.lang === 'zh' ? 'zh-CN' : 'en');
      if (va !== vb) return sign * (va - vb);
      return ((b.aa == null ? -1 : b.aa) - (a.aa == null ? -1 : a.aa)) || a.id.localeCompare(b.id);
    });

    tbody.innerHTML = sorted.map(function (m) {
      var expanded = state.expandedId === m.id;
      var flags = [];
      if (m.openWeights) flags.push('<span class="tag tag-open">' + esc(t('tagOpen')) + '</span>');
      if (m.noApi) flags.push('<span class="tag tag-noapi">' + esc(t('tagNoApi')) + '</span>');
      if (m.isSim) flags.push('<span class="tag tag-sim">' + esc(t('tagSim')) + '</span>');

      var note = (!m.isSim && m.aa != null && m.notes) ? tr(m.notes) : '';
      var creatorMeta = tr(m.vendor) + (note ? ' · ' + note : '');

      var rankCls = 'lb-rank-col' + (m.rank === 1 ? ' is-top1' : m.rank != null && m.rank <= 3 ? ' is-top3' : '');
      var rankTxt = m.rank == null ? '—' : String(m.rank);

      var ratioCell;
      if (m.ratio == null) {
        ratioCell = '<span class="td-muted">—</span>';
      } else {
        var barPct = Math.max(3, Math.min(100, (m.ratio / maxRatio) * 100));
        var relTxt = (m.ratio / leaderRatio).toFixed(2) + '×';
        ratioCell = '<span class="ratio-cell">' +
          '<span class="ratio-track" aria-hidden="true"><span class="ratio-fill" style="width:' + barPct.toFixed(1) + '%;background:' + esc(m.color) + '"></span></span>' +
          '<span class="ratio-readout"><span class="ratio-num">' + fmtRatio(m.ratio) + '</span><span class="ratio-rel">' + relTxt + '</span></span>' +
          '</span>';
      }

      var aaCell;
      if (m.aa == null) {
        aaCell = '<span class="td-pending">' + esc(t('tdPending')) + '</span>';
      } else {
        var aaPct = Math.max(4, Math.min(100, (m.aa / maxAa) * 100));
        var exactSpan = (!m.isSim && m.aaExact != null) ? '<span class="metric-exact">' + m.aaExact.toFixed(2) + '</span>' : '';
        aaCell = '<div class="metric-stack">' +
          '<div class="metric-main-row"><span class="metric-num">' + m.aa + '</span>' + exactSpan + '</div>' +
          '<span class="mini-meter" aria-hidden="true"><i style="width:' + aaPct.toFixed(1) + '%"></i></span>' +
          '</div>';
      }

      var compPct = m.compute != null ? Math.max(8, Math.min(100, (Math.log10(Math.max(1, m.compute)) / maxLogComp) * 100)) : 0;
      var cardsText = state.lang === 'zh' ? fmtNum(m.compute) + ' 万' : fmtCardsEn(m.compute);
      var cardsCell = '<div class="metric-stack">' +
        '<div class="metric-main-row"><span class="metric-num">' + esc(cardsText) + '</span></div>' +
        '<span class="mini-meter is-compute" aria-hidden="true"><i style="width:' + compPct.toFixed(1) + '%"></i></span>' +
        '</div>';

      var costCell;
      if (m.costTask != null) costCell = '<span class="td-cost-val">$' + m.costTask.toFixed(2) + '</span>';
      else if (m.noApi) costCell = '<span class="td-muted">' + esc(t('costNoApi')) + '</span>';
      else costCell = '<span class="td-muted">' + esc(t('costNone')) + '</span>';

      var rowCls = ['lb-row'];
      if (m.aa == null) rowCls.push('row-unranked');
      if (m.isCustom) rowCls.push('row-custom');
      if (expanded) rowCls.push('is-expanded');

      var mainRow = '<tr class="' + rowCls.join(' ') + '" data-id="' + esc(m.id) + '" aria-expanded="' + (expanded ? 'true' : 'false') + '">' +
        '<td class="td-model" style="--lab-color:' + esc(m.color) + '">' +
        '<div class="model-stripe-wrap">' +
        '<span class="' + rankCls + '">' + rankTxt + '</span>' +
        '<span class="lb-logo' + (m.logoClip ? ' kimi-clip' : '') + '"><img src="' + esc(m.logo) + '" alt=""></span>' +
        '<div class="lb-ident">' +
        '<div class="lb-model-line"><span class="lb-model-name">' + esc(m.name) + '</span>' + flags.join('') + '</div>' +
        '<div class="lb-creator-line">' + esc(creatorMeta) + '</div>' +
        '</div>' +
        '</div></td>' +
        '<td class="num-col td-ratio' + (m.rank === 1 ? ' top' : '') + '">' + ratioCell + '</td>' +
        '<td class="num-col td-aa">' + aaCell + '</td>' +
        '<td class="num-col td-card-total">' + cardsCell + '</td>' +
        '<td class="num-col td-cost">' + costCell + '</td>' +
        '<td class="td-expand"><svg class="expand-chev" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M4.5 6.25L8 9.75l3.5-3.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg></td>' +
        '</tr>';

      if (!expanded) return mainRow;

      var exactVal = m.aaExact != null ? m.aaExact.toFixed(2) : (m.aa != null ? String(m.aa) : t('tdPending'));
      var vsVal = m.ratio != null ? (m.ratio / leaderRatio).toFixed(2) + '×' : '—';
      var fleetPct = m.compute != null ? ((m.compute / 180) * 100).toFixed(1) + '%' : '—';
      var detailRow = '<tr class="lb-detail" data-detail-for="' + esc(m.id) + '">' +
        '<td colspan="6">' +
        '<div class="lb-detail-inner" style="--lab-color:' + esc(m.color) + '">' +
        '<div class="lb-detail-stats">' +
        '<div class="lb-dstat"><span class="lb-dstat-k">' + esc(t('detailExact')) + '</span><span class="lb-dstat-v">' + esc(exactVal) + '</span></div>' +
        '<div class="lb-dstat"><span class="lb-dstat-k">' + esc(t('detailVsLeader')) + '</span><span class="lb-dstat-v">' + esc(vsVal) + '</span></div>' +
        '<div class="lb-dstat"><span class="lb-dstat-k">' + esc(t('detailFleetShare')) + '</span><span class="lb-dstat-v">' + esc(fleetPct) + '</span></div>' +
        '<div class="lb-dstat"><span class="lb-dstat-k">' + esc(t('detailRegion')) + '</span><span class="lb-dstat-v">' + esc(regionLabel(m.group)) + '</span></div>' +
        '</div>' +
        '<div class="lb-detail-actions">' +
        '<button type="button" class="detail-sim-btn" data-load-sim="' + esc(m.id) + '">' + esc(t('detailActionSim')) + '</button>' +
        '</div>' +
        '</div></td></tr>';

      return mainRow + detailRow;
    }).join('');
  }

  /* ------------------------------------------------------------------------
     Section 4 — Upgraded Interactive What-If Sandbox
     ------------------------------------------------------------------------ */
  function presetActive(p) {
    var keys = Object.keys(state.overrides);
    if (keys.length !== 1 || keys[0] !== p.target) return false;
    var o = state.overrides[p.target];
    return o.aa === p.aa && o.compute === p.compute;
  }

  function updateRangeFill(el) {
    if (!el) return;
    var min = Number(el.min) || 0, max = Number(el.max) || 100, val = Number(el.value) || 0;
    var pct = ((val - min) / (max - min)) * 100;
    el.style.setProperty('--pct', clamp(pct, 0, 100).toFixed(2) + '%');
  }

  function renderNeighbors(all, aa, gpu, ratio) {
    var box = $('#simNeighbors');
    if (!box) return;
    var nameEl = $('#simName');
    var customName = nameEl && nameEl.value.trim() ? nameEl.value.trim().slice(0, 22) : t('neighborsYou');
    var accent = state.customColor || '#7C3AED';

    var ranked = all.filter(function (m) { return m.ratio != null; }).map(function (m) {
      return { id: m.id, name: m.shortText, ratio: m.ratio, color: m.color, logo: m.logo, logoClip: !!m.logoClip, isYou: false };
    });
    var you = { id: '__you__', name: customName, ratio: ratio, color: accent, logo: null, logoClip: false, isYou: true };
    ranked.push(you);
    ranked.sort(function (a, b) {
      if (Math.abs(b.ratio - a.ratio) > 1e-9) return b.ratio - a.ratio;
      return a.isYou ? -1 : 1;
    });

    var maxR = Math.max(13.33, ranked[0].ratio);
    var idx = ranked.findIndex(function (x) { return x.isYou; });
    var start = Math.max(0, Math.min(idx - 2, ranked.length - 5));
    var slice = ranked.slice(start, start + 5);

    box.innerHTML = slice.map(function (item) {
      var rk = 1 + ranked.filter(function (o) { return o.ratio > item.ratio + 1e-9; }).length;
      var pct = Math.max(3, Math.min(100, (item.ratio / maxR) * 100));
      var badge = item.isYou
        ? '<span class="nb-you-star" aria-hidden="true">★</span>'
        : '<img class="nb-logo' + (item.logoClip ? ' kimi-clip' : '') + '" src="' + esc(item.logo) + '" alt="">';
      return '<div class="nb-row' + (item.isYou ? ' is-you' : '') + '" style="--row-color:' + esc(item.color) + '">' +
        '<span class="nb-rk">#' + rk + '</span>' +
        '<span class="nb-name">' + badge + '<span>' + esc(item.name) + '</span></span>' +
        '<span class="nb-bar-track"><span class="nb-bar-fill" style="width:' + pct.toFixed(1) + '%;background:' + esc(item.color) + '"></span></span>' +
        '<span class="nb-val">' + fmtRatio(item.ratio) + '</span>' +
        '</div>';
    }).join('');
  }

  function tierNoteFor(ratio, rank) {
    if (rank === 1) return t('tierTop1');
    if (ratio >= 8.41) return t('tierCnStartup');
    if (ratio >= 3.55) return t('tierCnBig');
    if (ratio > 0.42) return t('tierAboveUs');
    return t('tierUsMega');
  }

  function updateSimOutputs(all) {
    var aaEl = $('#simAa'), gpuEl = $('#simGpu');
    if (!aaEl || !gpuEl) return;
    all = all || getEffective();
    var aa = clamp(Math.round(Number(aaEl.value) || 50), 25, 75);
    var gpu = clamp(Math.round((Number(gpuEl.value) || 10) * 2) / 2, 1, 250);
    var ratio = round2(aa / gpu);

    updateRangeFill(aaEl);
    updateRangeFill(gpuEl);

    var stage = $('#simStage');
    if (stage) stage.style.setProperty('--accent', state.customColor || '#7C3AED');

    $$('.qchip[data-set-aa]').forEach(function (b) {
      b.classList.toggle('active', Math.abs(Number(b.dataset.setAa) - aa) < 0.01);
    });
    $$('.qchip[data-set-gpu]').forEach(function (b) {
      b.classList.toggle('active', Math.abs(Number(b.dataset.setGpu) - gpu) < 0.01);
    });

    var outAa = $('#simAaOut'), outGpu = $('#simGpuOut');
    if (outAa) outAa.textContent = aa + ' ' + t('aaUnit');
    if (outGpu) outGpu.textContent = state.lang === 'zh' ? fmtNum(gpu) + ' 万张' : fmtCardsEn(gpu) + ' cards';

    var ratioEl = $('#simPreviewRatio');
    if (ratioEl) ratioEl.textContent = fmtRatio(ratio);
    var unitEl = $('#simPreviewUnit');
    if (unitEl) unitEl.textContent = t('previewUnit');

    var rankedNow = all.filter(function (m) { return m.ratio != null; });
    var rank = 1 + rankedNow.filter(function (m) { return m.ratio > ratio + 1e-9; }).length;
    var rankEl = $('#simPreviewRank');
    if (rankEl) {
      rankEl.textContent = t('previewRank', { rank: rank, total: rankedNow.length + 1 });
      rankEl.classList.toggle('is-champ', rank === 1);
    }

    var top = leaderOf(all);
    var vsEl = $('#simPreviewVs');
    if (vsEl && top && top.ratio) {
      vsEl.textContent = t('previewVsLeader', { x: (ratio / top.ratio).toFixed(2) });
    }

    var tierEl = $('#simTierNote');
    if (tierEl) tierEl.textContent = tierNoteFor(ratio, rank);

    var formulaEl = $('#simPreviewFormula');
    if (formulaEl) {
      formulaEl.textContent = t('previewFormula', {
        aa: aa,
        cards: state.lang === 'zh' ? fmtNum(gpu) + ' 万张' : fmtCardsEn(gpu) + ' cards',
        ratio: fmtRatio(ratio)
      });
    }

    renderNeighbors(all, aa, gpu, ratio);
  }

  function renderSimulator(all) {
    $$('.preset-btn').forEach(function (btn) {
      var p = PRESETS.find(function (x) { return x.id === btn.dataset.preset; });
      var on = !!(p && presetActive(p));
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });

    var parts = sandboxSummaryParts(all);
    var hasAny = parts.length > 0;
    var simTop = $('#simTop');
    if (simTop) simTop.hidden = !hasAny;
    var resetBtn = $('#simReset');
    if (resetBtn) resetBtn.disabled = !hasAny;
    var jumpBtn = $('#simJumpBtn');
    if (jumpBtn) jumpBtn.hidden = !hasAny;

    var status = $('#simStatus');
    if (status) {
      if (!hasAny) {
        status.textContent = t('simStatusReal');
        status.classList.remove('active');
      } else {
        status.textContent = t('simStatusActive', { list: parts.join(' · ') });
        status.classList.add('active');
      }
    }

    var wrapEl = $('#simListWrap');
    var listEl = $('#simList');
    if (wrapEl && listEl) {
      var customs = state.customs.map(function (c) {
        return all.find(function (m) { return m.id === c.id; });
      }).filter(Boolean);
      if (!customs.length) {
        wrapEl.hidden = true;
        listEl.innerHTML = '';
      } else {
        wrapEl.hidden = false;
        listEl.innerHTML = customs.map(function (m) {
          return '<div class="sim-chip">' +
            '<span class="sim-chip-star" style="background:' + esc(m.color) + '"></span>' +
            '<span class="sim-chip-name">' + esc(m.name) + '</span>' +
            '<span class="sim-chip-meta">' + fmtRatio(m.ratio) + ' ' + esc(state.lang === 'zh' ? '分/万卡' : 'pts/10k') + ' · ' + esc(cardsShort(m.compute)) + '</span>' +
            '<span class="sim-chip-rank">#' + m.rank + '</span>' +
            '<button type="button" class="sim-chip-remove" data-remove="' + esc(m.id) + '">' + esc(t('removeBtn')) + '</button>' +
            '</div>';
        }).join('');
      }
    }

    updateSimOutputs(all);
  }

  function addCustom() {
    var nameEl = $('#simName'), aaEl = $('#simAa'), gpuEl = $('#simGpu');
    if (!nameEl || !aaEl || !gpuEl) return;
    var name = nameEl.value.trim().replace(/\s+/g, ' ').slice(0, 28);
    if (!name) name = t('simNoName');
    var aa = clamp(Math.round(Number(aaEl.value) || 50), 25, 75);
    var compute = clamp(Math.round((Number(gpuEl.value) || 10) * 2) / 2, 1, 250);
    var color = state.customColor || CUSTOM_COLORS[(state.customSeq - 1) % CUSTOM_COLORS.length];
    state.customs.push({ id: 'custom-' + state.customSeq, name: name, aa: aa, compute: compute, color: color });
    state.customSeq += 1;
    nameEl.value = '';
    refreshAll({ animate: true });
  }

  function resetSandbox() {
    if (!Object.keys(state.overrides).length && !state.customs.length) return;
    state.overrides = {};
    state.customs = [];
    refreshAll({ animate: true });
  }

  /* ------------------------------------------------------------------------
     Deterministic Scroll-Spy (matches reordered sections)
     ------------------------------------------------------------------------ */
  function updateScrollSpy() {
    var ids = ['ranking', 'table', 'scatter', 'simulator', 'methodology'];
    var links = $$('.nav-center a');
    if (!links.length) return;

    var activeId = 'ranking';
    var scrollY = window.scrollY || window.pageYOffset || 0;
    var docH = document.documentElement.scrollHeight || 0;
    if (scrollY < 140) {
      activeId = 'ranking';
    } else if (window.innerHeight + scrollY >= docH - 36) {
      activeId = 'methodology';
    } else {
      for (var i = 0; i < ids.length; i++) {
        var el = document.getElementById(ids[i]);
        if (el && el.getBoundingClientRect().top <= 165) {
          activeId = ids[i];
        }
      }
    }

    links.forEach(function (a) {
      var match = a.getAttribute('href') === '#' + activeId;
      a.classList.toggle('active', match);
    });
  }

  function scheduleScrollSpy() {
    if (spyRaf) return;
    spyRaf = requestAnimationFrame(function () {
      spyRaf = null;
      updateScrollSpy();
    });
  }

  /* ------------------------------------------------------------------------
     Orchestration
     ------------------------------------------------------------------------ */
  function syncControlStates() {
    $$('.metric-tabs button').forEach(function (b) {
      var on = b.dataset.metric === state.metric;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    $$('.filter-pill').forEach(function (b) {
      var on = b.dataset.region === state.region;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    $$('.open-toggle').forEach(function (b) {
      b.classList.toggle('active', state.openOnly);
      b.setAttribute('aria-pressed', state.openOnly ? 'true' : 'false');
    });
  }

  function refreshAll(opts) {
    unpinTip();
    var all = getEffective();
    renderHeroStats(all);
    renderBar(all, opts);
    renderScatter(all);
    renderTable(all);
    renderSimulator(all);
    updateScrollSpy();
  }

  function setLang(lang, isManual) {
    if (isManual) {
      state.langAuto = false;
      try { localStorage.setItem('zkb-lang-pref', lang); } catch (e) { /* private mode */ }
    }
    closeLangMenu();
    if (state.lang === lang) {
      applyStatic();
      return;
    }
    state.lang = lang;
    unpinTip();
    applyStatic();
    refreshAll({ animate: false });
  }

  function resetLangAuto() {
    state.langAuto = true;
    try { localStorage.removeItem('zkb-lang-pref'); } catch (e) { /* private mode */ }
    var detected = detectBrowserLang();
    closeLangMenu();
    if (state.lang !== detected) {
      state.lang = detected;
      unpinTip();
      applyStatic();
      refreshAll({ animate: false });
    } else {
      applyStatic();
    }
  }

  /* ------------------------------------------------------------------------
     Events & boot
     ------------------------------------------------------------------------ */
  function bindEvents() {
    $$('.metric-tabs button').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var m = btn.dataset.metric;
        if (!m || state.metric === m) return;
        state.metric = m;
        syncControlStates();
        unpinTip();
        renderBar(getEffective(), { animate: true });
      });
    });

    $$('.filter-pill').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var r = btn.dataset.region;
        if (!r || state.region === r) return;
        state.region = r;
        syncControlStates();
        unpinTip();
        var all = getEffective();
        renderBar(all, { animate: true });
        renderTable(all);
        renderScatter(all);
      });
    });

    $$('.open-toggle').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.openOnly = !state.openOnly;
        syncControlStates();
        unpinTip();
        var all = getEffective();
        renderBar(all, { animate: true });
        renderTable(all);
        renderScatter(all);
      });
    });

    var searchEl = $('#tableSearch');
    if (searchEl) {
      searchEl.addEventListener('input', function () {
        state.search = searchEl.value || '';
        renderTable(getEffective());
      });
    }
    var searchClear = $('#tableSearchClear');
    if (searchClear) {
      searchClear.addEventListener('click', function () {
        state.search = '';
        if (searchEl) { searchEl.value = ''; searchEl.focus(); }
        renderTable(getEffective());
      });
    }

    var tbody = $('.leaderboard tbody');
    if (tbody) {
      tbody.addEventListener('click', function (e) {
        var clearBtn = e.target.closest('#lbClearFilters');
        if (clearBtn) {
          state.search = '';
          state.region = 'all';
          state.openOnly = false;
          if (searchEl) searchEl.value = '';
          syncControlStates();
          var allReset = getEffective();
          renderBar(allReset, { animate: true });
          renderTable(allReset);
          renderScatter(allReset);
          return;
        }
        var loadBtn = e.target.closest('[data-load-sim]');
        if (loadBtn) {
          e.stopPropagation();
          var allNow = getEffective();
          var item = allNow.find(function (x) { return x.id === loadBtn.dataset.loadSim; });
          if (item) {
            var nameIn = $('#simName'), aaIn = $('#simAa'), gpuIn = $('#simGpu');
            if (nameIn) nameIn.value = (item.shortText + ' (v2)').slice(0, 28);
            if (aaIn) aaIn.value = String(clamp(item.aa != null ? item.aa : 48, 25, 75));
            if (gpuIn) gpuIn.value = String(clamp(item.compute != null ? item.compute : 10, 1, 250));
            updateSimOutputs(allNow);
            var simSec = $('#simulator');
            if (simSec) simSec.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }
          return;
        }
        var row = e.target.closest('tr.lb-row');
        if (!row) return;
        var rid = row.dataset.id;
        state.expandedId = state.expandedId === rid ? null : rid;
        renderTable(getEffective());
      });
    }

    $$('.preset-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var p = PRESETS.find(function (x) { return x.id === btn.dataset.preset; });
        if (!p) return;
        if (presetActive(p)) {
          state.overrides = {};
        } else {
          state.overrides = {};
          state.overrides[p.target] = { aa: p.aa, compute: p.compute };
        }
        refreshAll({ animate: true });
      });
    });

    var resetBtn = $('#simReset');
    if (resetBtn) resetBtn.addEventListener('click', resetSandbox);
    var bannerReset = $('#barBannerReset');
    if (bannerReset) bannerReset.addEventListener('click', resetSandbox);

    ['#simAa', '#simGpu', '#simName'].forEach(function (sel) {
      var el = $(sel);
      if (el) el.addEventListener('input', function () { updateSimOutputs(getEffective()); });
    });

    $$('.qchip[data-set-aa]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var el = $('#simAa');
        if (!el) return;
        el.value = btn.dataset.setAa;
        updateSimOutputs(getEffective());
      });
    });
    $$('.qchip[data-set-gpu]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var el = $('#simGpu');
        if (!el) return;
        el.value = btn.dataset.setGpu;
        updateSimOutputs(getEffective());
      });
    });

    $$('.step-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var el = document.getElementById(btn.dataset.stepTarget);
        if (!el) return;
        var delta = Number(btn.dataset.stepDelta) || 0;
        var min = Number(el.min), max = Number(el.max);
        var next = clamp((Number(el.value) || 0) + delta, min, max);
        el.value = String(Math.round(next * 2) / 2);
        updateSimOutputs(getEffective());
      });
    });

    $$('.cswatch').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var c = btn.dataset.color;
        if (!c) return;
        state.customColor = c;
        $$('.cswatch').forEach(function (s) {
          var on = s === btn;
          s.classList.toggle('active', on);
          s.setAttribute('aria-checked', on ? 'true' : 'false');
        });
        updateSimOutputs(getEffective());
      });
    });

    var addBtn = $('#simAdd');
    if (addBtn) addBtn.addEventListener('click', addCustom);
    var nameInput = $('#simName');
    if (nameInput) {
      nameInput.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') { e.preventDefault(); addCustom(); }
      });
    }

    var listEl = $('#simList');
    if (listEl) {
      listEl.addEventListener('click', function (e) {
        var btn = e.target.closest('[data-remove]');
        if (!btn) return;
        var id = btn.dataset.remove;
        state.customs = state.customs.filter(function (c) { return c.id !== id; });
        refreshAll({ animate: true });
      });
    }

    var thead = $('.leaderboard thead');
    if (thead) {
      thead.addEventListener('click', function (e) {
        var btn = e.target.closest('.th-btn');
        if (!btn) return;
        var key = btn.dataset.sort;
        if (!key) return;
        if (state.sort.key === key) {
          state.sort.dir = state.sort.dir === 'asc' ? 'desc' : 'asc';
        } else {
          state.sort = { key: key, dir: (key === 'rank' || key === 'lab') ? 'asc' : 'desc' };
        }
        renderTable(getEffective());
      });
    }

    var langBtn = $('#langBtn');
    if (langBtn) {
      langBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        toggleLangMenu();
      });
    }
    $$('#langMenu .lang-item').forEach(function (item) {
      item.addEventListener('click', function (e) {
        e.stopPropagation();
        if (item.dataset.lang) setLang(item.dataset.lang, true);
      });
    });
    var langAutoBtn = $('#langAutoBtn');
    if (langAutoBtn) {
      langAutoBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        resetLangAuto();
      });
    }

    var shareBtn = $('#shareBtn');
    if (shareBtn) shareBtn.addEventListener('click', copyShare);

    document.addEventListener('click', function (e) {
      if (!e.target.closest('#langMenuWrap')) closeLangMenu();
      if (state.pinnedId && !e.target.closest('.bar-col, .logo-cell, .label-cell, .dot-g, .pt-label, .creator-chip')) unpinTip();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        closeLangMenu();
        unpinTip();
      }
    });

    window.addEventListener('scroll', scheduleScrollSpy, { passive: true });
    window.addEventListener('resize', function () {
      scheduleScrollSpy();
      if (resizeTimer) clearTimeout(resizeTimer);
      resizeTimer = setTimeout(function () { placeScatterLabels(); }, 120);
    });
  }

  function init() {
    var queryLang = null;
    try {
      var params = new URLSearchParams(window.location.search);
      var q = (params.get('lang') || '').toLowerCase();
      if (q === 'en' || q === 'zh') queryLang = q;
    } catch (e) { /* ignore */ }

    var saved = null;
    try {
      var s = localStorage.getItem('zkb-lang-pref');
      if (s === 'en' || s === 'zh') saved = s;
    } catch (e) { /* ignore */ }

    if (queryLang) {
      state.lang = queryLang;
      state.langAuto = false;
    } else if (saved) {
      state.lang = saved;
      state.langAuto = false;
    } else {
      state.lang = detectBrowserLang();
      state.langAuto = true;
    }

    applyStatic();
    syncControlStates();
    bindEvents();
    refreshAll({ animate: false });

    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(function () {
        placeScatterLabels();
        updateScrollSpy();
      });
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
