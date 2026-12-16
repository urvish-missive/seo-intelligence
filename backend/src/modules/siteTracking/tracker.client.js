/*! Missive SEO Intelligence — own tracking script. No cookies; no IP stored. */
(function () {
  'use strict';
  var w = window, d = document, nav = navigator;
  if (w.__missiveTracking) return;
  var script = d.currentScript || d.querySelector('script[data-key][src*="/t/m.js"]');
  if (!script) return;
  var KEY = script.getAttribute('data-key');
  var ENDPOINT = script.src.replace(/\/m\.js(\?.*)?$/, '/c');
  if (!KEY) return;
  w.__missiveTracking = true;

  // Skip robots and automated browsers; optionally honour "Do Not Track"
  if (nav.webdriver || /bot|crawl|spider|headless|lighthouse|pagespeed|preview/i.test(nav.userAgent || '')) return;
  if (script.getAttribute('data-respect-dnt') === 'true' && (nav.doNotTrack === '1' || w.doNotTrack === '1')) return;

  // ── small helpers ─────────────────────────────────────────────────────
  function rid() {
    var a = new Uint8Array(12), s = '';
    (w.crypto || w.msCrypto).getRandomValues(a);
    for (var i = 0; i < a.length; i++) s += (a[i] % 36).toString(36);
    return s;
  }
  function lsGet(k) { try { return w.localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { w.localStorage.setItem(k, v); } catch (e) { /* private mode */ } }
  function now() { return Date.now(); }
  function clip(v, n) { return v == null ? '' : String(v).slice(0, n); }
  function describe(el) {
    if (!el || !el.tagName) return '';
    var t = el.tagName.toLowerCase();
    if (el.id) t += '#' + el.id;
    else if (typeof el.className === 'string' && el.className.trim()) t += '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.');
    var text = (el.getAttribute('aria-label') || el.innerText || el.value || el.alt || '').replace(/\s+/g, ' ').trim();
    return clip(t + (text ? ' "' + clip(text, 60) + '"' : ''), 200);
  }

  var started = false;
  var visitorId, session, pv, queue = [], meta = w.missiveTrackMeta || {};
  var SESSION_TIMEOUT = 30 * 60 * 1000;

  function start() {
    if (started) return;
    started = true;

    // Visitor (random id kept in this browser) and session (30 min without activity ends it)
    visitorId = lsGet('mst_vid');
    var newVisitor = false;
    if (!visitorId) { visitorId = rid(); lsSet('mst_vid', visitorId); newVisitor = true; }
    try { session = JSON.parse(lsGet('mst_ses') || 'null'); } catch (e) { session = null; }
    var ref = d.referrer || '';
    var refHost = '';
    try { refHost = ref ? new URL(ref).hostname : ''; } catch (e) { /* ignore */ }
    var external = refHost && refHost.replace(/^www\./, '') !== location.hostname.replace(/^www\./, '');
    var hasCampaign = /[?&](utm_source|gclid|fbclid|msclkid)=/.test(location.search);
    if (!session || now() - session.last > SESSION_TIMEOUT || (external && session.r !== ref) || (hasCampaign && session.q !== location.search)) {
      session = { id: rid(), last: now(), seq: 0, r: external ? ref : '', q: location.search, nv: newVisitor ? 1 : 0, fresh: 1 };
    }
    saveSession();

    newPageview(true);
    hookHistory();
    listen();
    setInterval(tick, 1000);
    setInterval(function () { if (d.visibilityState === 'visible') send(false); }, 30000);
    setInterval(function () { if (queue.length) send(false); }, 5000);

    // Queued calls made before the script loaded, e.g. WooCommerce purchase
    var q = w.missiveTrackQueue || [];
    for (var i = 0; i < q.length; i++) track(q[i][0], q[i][1]);
    w.missiveTrackQueue = { push: function (item) { track(item[0], item[1]); } };
  }

  function saveSession() {
    var copy = { id: session.id, last: session.last, seq: session.seq, r: session.r, q: session.q, nv: session.nv };
    lsSet('mst_ses', JSON.stringify(copy));
  }

  // ── page views ────────────────────────────────────────────────────────
  function newPageview(hard) {
    session.seq += 1;
    session.last = now();
    var entry = !!session.fresh;
    session.fresh = 0;
    saveSession();
    pv = {
      id: rid(), seq: session.seq, entry: entry, hard: hard, startedAt: now(), lastActive: now(), engaged: 0, scroll: 0,
      c: 0, rc: 0, dc: 0, er: 0, ob: 0, fm: 0, dl: 0, ct: 0, cp: 0, perf: {}, url: location.href, title: d.title
    };
    measureScroll();
    if (hard) observePerformance();
    siteSearch();
    send(true);
  }

  function payload(first) {
    var tz = '';
    try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) { /* old browser */ }
    var events = queue.splice(0, 40);
    return {
      k: KEY,
      pv: {
        id: pv.id, vid: visitorId, sid: session.id, nv: session.nv, en: pv.entry ? 1 : 0, sq: pv.seq, st: first ? 1 : 0,
        u: pv.url, t: clip(pv.title, 300), sr: session.r, lq: session.q, lang: nav.language || '', tz: tz,
        sc: (w.screen ? w.screen.width + 'x' + w.screen.height : ''),
        e: pv.engaged, s: pv.scroll, c: pv.c, rc: pv.rc, dc: pv.dc, er: pv.er, ob: pv.ob, fm: pv.fm, dl: pv.dl, ct: pv.ct, cp: pv.cp,
        qe: pv.quick ? 1 : 0, pf: pv.perf, m: meta
      },
      ev: events
    };
  }

  function send(first, leaving) {
    if (!pv) return;
    if (leaving) pv.quick = now() - pv.startedAt < 5000;
    var body = JSON.stringify(payload(first));
    var ok = false;
    try {
      if (nav.sendBeacon) ok = nav.sendBeacon(ENDPOINT, new Blob([body], { type: 'text/plain' }));
    } catch (e) { ok = false; }
    if (!ok && w.fetch) {
      try { fetch(ENDPOINT, { method: 'POST', body: body, keepalive: true, mode: 'cors', credentials: 'omit', headers: { 'Content-Type': 'text/plain' } }); } catch (e) { /* offline */ }
    }
  }

  function push(type, label, target, value, extra) {
    if (queue.length > 200) return;
    var item = { t: type, l: clip(label, 500), g: clip(target, 500), v: value == null ? undefined : value };
    if (extra) { item.sb = extra.sb; item.cb = extra.cb; }
    queue.push(item);
    if (queue.length >= 10) send(false);
  }

  // Public: window.missiveTrack('event name', { label, value })
  var NAMED = { purchase: 1, add_to_cart: 1, lead: 1, signup: 1, video: 1 };
  function track(name, props) {
    props = props || {};
    if (!started) { (w.missiveTrackQueue = w.missiveTrackQueue || []).push([name, props]); return; }
    var n = String(name || '').toLowerCase();
    push(NAMED[n] ? n : 'custom', NAMED[n] ? (props.label || n) : name, props.target || props.label || '', props.value);
  }
  w.missiveTrack = track;

  // ── engagement and scroll ─────────────────────────────────────────────
  function tick() {
    if (!pv) return;
    if (d.visibilityState === 'visible' && now() - pv.lastActive < 30000) pv.engaged += 1000;
  }
  function active() { if (pv) pv.lastActive = now(); session.last = now(); }
  var scrollTimer;
  function measureScroll() {
    var el = d.documentElement, body = d.body;
    var height = Math.max(el.scrollHeight, body ? body.scrollHeight : 0);
    var seen = (w.pageYOffset || el.scrollTop) + w.innerHeight;
    var pct = height > 0 ? Math.min(100, Math.round((seen / height) * 100)) : 100;
    if (pv && pct > pv.scroll) pv.scroll = pct;
  }

  // ── single-page sites: count each address change as a page view ──────
  function hookHistory() {
    var last = location.pathname + location.search;
    function changed() {
      var nowPath = location.pathname + location.search;
      if (nowPath === last) return;
      last = nowPath;
      send(false, true);
      newPageview(false);
    }
    var origPush = history.pushState;
    history.pushState = function () { var r = origPush.apply(this, arguments); setTimeout(changed, 0); return r; };
    w.addEventListener('popstate', function () { setTimeout(changed, 0); });
  }

  // ── site search (?s= in WordPress) ────────────────────────────────────
  function siteSearch() {
    try {
      var p = new URLSearchParams(location.search);
      var term = p.get('s') || p.get('q') || p.get('search') || p.get('query') || p.get('keyword');
      if (term) push('search', clip(term.trim(), 100), location.pathname);
    } catch (e) { /* old browser */ }
  }

  // ── speed: load time and Core Web Vitals (first page view only) ───────
  function observePerformance() {
    try {
      var navEntry = performance.getEntriesByType && performance.getEntriesByType('navigation')[0];
      if (navEntry) {
        pv.perf.ttfb = Math.round(navEntry.responseStart);
        var setLoad = function () { if (navEntry.loadEventEnd > 0) pv.perf.load = Math.round(navEntry.loadEventEnd); };
        if (d.readyState === 'complete') setTimeout(setLoad, 0); else w.addEventListener('load', function () { setTimeout(setLoad, 0); });
      }
      if (!w.PerformanceObserver) return;
      var obs = function (type, fn, opts) {
        try { new PerformanceObserver(function (list) { list.getEntries().forEach(fn); }).observe(Object.assign({ type: type, buffered: true }, opts || {})); } catch (e) { /* unsupported */ }
      };
      var target = pv.perf;
      obs('paint', function (e) { if (e.name === 'first-contentful-paint') target.fcp = Math.round(e.startTime); });
      obs('largest-contentful-paint', function (e) { target.lcp = Math.round(e.startTime); });
      var cls = 0;
      obs('layout-shift', function (e) { if (!e.hadRecentInput) { cls += e.value; target.cls = Math.round(cls * 10000) / 10000; } });
      obs('event', function (e) { if (e.interactionId && (!target.inp || e.duration > target.inp)) target.inp = Math.round(e.duration); }, { durationThreshold: 40 });
    } catch (e) { /* ignore */ }
  }

  // ── clicks, forms, errors, copy ───────────────────────────────────────
  var recentClicks = [];
  var INTERACTIVE = 'a,button,input,select,textarea,label,summary,option,video,audio,iframe,[role=button],[role=link],[role=tab],[role=menuitem],[onclick],[tabindex],[contenteditable]';
  var DOWNLOAD_RE = /\.(pdf|zip|rar|7z|docx?|xlsx?|pptx?|csv|txt|mp3|mp4|mov|avi|dmg|exe|msi|apk|epub|psd|ai|svg)(\?|#|$)/i;

  function onClick(ev) {
    if (!pv) return;
    var el = ev.target && ev.target.nodeType === 1 ? ev.target : ev.target && ev.target.parentElement;
    if (!el) return;
    pv.c += 1;
    active();

    // Rage clicks: 3+ clicks in a small area within a second
    var t = now();
    recentClicks = recentClicks.filter(function (c) { return t - c.t < 1000; });
    recentClicks.push({ t: t, x: ev.clientX, y: ev.clientY });
    var near = recentClicks.filter(function (c) { return Math.abs(c.x - ev.clientX) < 40 && Math.abs(c.y - ev.clientY) < 40; });
    if (near.length === 3) { pv.rc += 1; push('rage', describe(el), location.pathname); }

    var link = el.closest && el.closest('a[href]');
    if (link) {
      var href = link.getAttribute('href') || '';
      if (/^(tel|mailto|sms):/i.test(href) || /(wa\.me|api\.whatsapp\.com|web\.whatsapp\.com)/i.test(href)) {
        pv.ct += 1;
        var kind = /^tel:/i.test(href) ? 'Call' : /^mailto:/i.test(href) ? 'Email' : /^sms:/i.test(href) ? 'SMS' : 'WhatsApp';
        push('contact', kind + ': ' + clip(href.replace(/^(tel|mailto|sms):/i, '').split('?')[0], 120), describe(link));
        return;
      }
      var url;
      try { url = new URL(link.href, location.href); } catch (e) { url = null; }
      if (url && (link.hasAttribute('download') || DOWNLOAD_RE.test(url.pathname))) {
        pv.dl += 1;
        push('download', clip(url.pathname.split('/').pop() || url.href, 200), url.href);
      }
      if (url && /^https?:$/.test(url.protocol) && url.hostname.replace(/^www\./, '') !== location.hostname.replace(/^www\./, '')) {
        pv.ob += 1;
        push('outbound', clip(url.hostname + url.pathname, 300), describe(link));
      }
    }

    // WooCommerce "Add to cart"
    var cart = el.closest && el.closest('.add_to_cart_button,.single_add_to_cart_button,[name="add-to-cart"]');
    if (cart) {
      var product = cart.getAttribute('data-product_name') || cart.getAttribute('aria-label') || (d.querySelector('.product_title') || {}).innerText || d.title;
      push('add_to_cart', clip(product, 200), cart.getAttribute('data-product_id') || '');
    }

    // Dead clicks: a click on something that isn't clickable and nothing changes
    if (!(el.closest && el.closest(INTERACTIVE)) && w.MutationObserver) {
      var changed = false, before = location.href;
      var mo = new MutationObserver(function () { changed = true; });
      mo.observe(d.body, { childList: true, subtree: true, attributes: true, characterData: true });
      setTimeout(function () {
        mo.disconnect();
        if (!changed && location.href === before && pv) { pv.dc += 1; push('dead', describe(el), location.pathname); }
      }, 1000);
    }
  }

  // ── forms: count a form only once it has really been sent ─────────────
  // Known WordPress form plugins report success themselves, so failed checks,
  // spam blocks and double clicks never count. Other forms count once per valid
  // submit. Hidden fields carry the visit and a one-time submission id, so the
  // WordPress plugin can confirm the same submission from the server without
  // counting it twice.
  var FORM_KINDS = [
    ['cf7', 'form.wpcf7-form'],
    ['wpforms', 'form.wpforms-form'],
    ['gravity', 'form[id^="gform_"]'],
    ['elementor', 'form.elementor-form'],
    ['fluent', 'form.frm-fluent-form'],
    ['formidable', 'form.frm-show-form'],
    ['forminator', 'form.forminator-custom-form']
  ];
  var lastForm = {}, lastGeneric = {};
  function subId() { return rid() + rid().slice(0, 8); }
  function formKind(f) {
    for (var i = 0; i < FORM_KINDS.length; i++) {
      try { if (f && f.matches && f.matches(FORM_KINDS[i][1])) return FORM_KINDS[i][0]; } catch (e) { /* old browser */ }
    }
    return '';
  }
  function formName(f) {
    if (!f || !f.getAttribute) return 'form';
    var box = f.closest && f.closest('section,div');
    var heading = box ? (box.querySelector('h1,h2,h3,h4') || {}).innerText : '';
    var name = f.getAttribute('id') || f.getAttribute('name') || f.getAttribute('aria-label') || heading || (f.getAttribute('action') || '').split('?')[0] || 'form';
    return clip(String(name).replace(/\s+/g, ' ').trim(), 200);
  }
  function visitFields(sub) {
    return { _mst_sub: sub, _mst_sid: session ? session.id : '', _mst_pid: pv ? pv.id : '', _mst_path: location.pathname };
  }
  function stamp(f) {
    if (!f._mstSub) f._mstSub = subId();
    var vals = visitFields(f._mstSub);
    for (var k in vals) {
      var input = f.querySelector('input[name="' + k + '"]');
      if (!input) { input = d.createElement('input'); input.type = 'hidden'; input.name = k; f.appendChild(input); }
      input.value = vals[k];
    }
  }
  function onSubmit(ev) {
    if (!pv) return;
    var f = ev.target;
    if (!f || f.tagName !== 'FORM') return;
    if (/(^|\/)(\?s=|search)/i.test(f.getAttribute('action') || '') || f.getAttribute('role') === 'search' || f.querySelector('input[name="s"]')) return; // site search is counted on the results page
    var kind = formKind(f);
    if (kind) {
      // Plugin form: note the attempt; it counts when the plugin confirms it was sent
      stamp(f);
      lastForm[kind] = f;
      if (kind === 'gravity') lastForm['gravity:' + f.id.replace('gform_', '')] = f;
      push('form_attempt', formName(f), location.pathname);
      return;
    }
    // Any other form: a valid submit counts once (repeat clicks within 5 s are ignored)
    if (f.checkValidity && !f.noValidate && !f.checkValidity()) return;
    var name = formName(f);
    if (lastGeneric[name] && now() - lastGeneric[name] < 5000) return;
    lastGeneric[name] = now();
    pv.fm += 1;
    push('form', name, location.pathname, null, { sb: subId(), cb: 'submit' });
  }
  // A plugin said the form was sent
  function formDone(f, kind, label) {
    if (!pv) return;
    // Some plugins announce one success more than once: count it once
    var last = f ? f._mstDone : lastForm[kind + ':done'];
    if (last && now() - last < 3000) return;
    if (f) f._mstDone = now(); else lastForm[kind + ':done'] = now();
    var sub = (f && f._mstSub) || (!f && lastForm[kind + ':sub']) || subId();
    if (f) f._mstSub = null; // the next submission gets a new id
    lastForm[kind + ':sub'] = null;
    pv.fm += 1;
    push('form', label || formName(f), location.pathname, null, { sb: sub, cb: 'browser' });
    send(false);
  }
  function hookFormPlugins() {
    // Contact Form 7
    d.addEventListener('wpcf7mailsent', function (e) {
      var t = e.target;
      formDone(t && t.tagName === 'FORM' ? t : (t && t.querySelector && t.querySelector('form')) || lastForm.cf7, 'cf7');
    }, true);
    // HubSpot embedded forms
    w.addEventListener('message', function (e) {
      var m = e && e.data;
      if (m && m.type === 'hsFormCallback' && m.eventName === 'onFormSubmitted') formDone(null, 'hubspot', 'HubSpot form ' + clip(m.id, 60));
    });
    // Plugins that announce success with jQuery events
    var jqTries = 0;
    (function jq() {
      var $ = w.jQuery;
      if (!$ || !$.fn || !$.fn.on) { if (jqTries++ < 20) setTimeout(jq, 500); return; }
      var $d = $(d);
      var own = function (kind) {
        return function (e) { var t = e.target; formDone(formKind(t) === kind ? t : lastForm[kind], kind); };
      };
      $d.on('wpformsAjaxSubmitSuccess', own('wpforms'));
      $d.on('submit_success', function (e) { if (formKind(e.target) === 'elementor') formDone(e.target, 'elementor'); });
      $d.on('fluentform_submission_success', own('fluent'));
      $d.on('forminator:form:submit:success', own('forminator'));
      $d.on('frmFormComplete', function (e, form) { var t = form && form.tagName ? form : form && form[0]; formDone(t || lastForm.formidable, 'formidable'); });
      $d.on('gform_confirmation_loaded', function (e, id) { formDone(lastForm['gravity:' + id] || lastForm.gravity, 'gravity'); });
      // Ninja Forms sends its own data, so add the visit fields to its request
      if ($.ajaxPrefilter) {
        $.ajaxPrefilter(function (o) {
          if (typeof o.data === 'string' && o.data.indexOf('action=nf_ajax_submit') !== -1) {
            var sub = subId(), vals = visitFields(sub), extra = [];
            lastForm['ninja:sub'] = sub;
            for (var k in vals) extra.push(k + '=' + encodeURIComponent(vals[k]));
            o.data += '&' + extra.join('&');
            push('form_attempt', 'Ninja form', location.pathname);
          }
        });
      }
    })();
    // Ninja Forms success
    var nfTries = 0;
    (function nf() {
      if (!w.nfRadio || !w.nfRadio.channel) { if (nfTries++ < 20) setTimeout(nf, 500); return; }
      w.nfRadio.channel('forms').on('submit:response', function (res) {
        var errs = res && res.errors;
        var failed = errs && (Array.isArray(errs) ? errs.length : Object.keys(errs).length);
        if (res && !failed) formDone(null, 'ninja', (res.data && res.data.settings && res.data.settings.title) || 'Ninja form');
      });
    })();
  }

  var errorsThisPage = 0;
  function onError(message, source) {
    if (!pv || errorsThisPage >= 10) return;
    errorsThisPage += 1;
    pv.er += 1;
    push('error', clip(message, 300), clip(source, 300));
  }

  function listen() {
    d.addEventListener('click', onClick, true);
    d.addEventListener('submit', onSubmit, true);
    hookFormPlugins();
    d.addEventListener('copy', function () { if (pv) { pv.cp += 1; push('copy', 'Copied text', location.pathname, String(w.getSelection ? w.getSelection() : '').length); } }, true);
    ['mousemove', 'keydown', 'touchstart', 'wheel'].forEach(function (t) { d.addEventListener(t, active, { passive: true, capture: true }); });
    w.addEventListener('scroll', function () { active(); clearTimeout(scrollTimer); scrollTimer = setTimeout(measureScroll, 150); }, { passive: true });
    w.addEventListener('error', function (e) { if (e && e.message) onError(e.message, (e.filename || '') + (e.lineno ? ':' + e.lineno : '')); });
    w.addEventListener('unhandledrejection', function (e) { var r = e && e.reason; onError('Unhandled promise: ' + (r && r.message ? r.message : r), ''); });
    d.addEventListener('visibilitychange', function () { if (d.visibilityState === 'hidden') { measureScroll(); send(false, true); } });
    w.addEventListener('pagehide', function () { measureScroll(); send(false, true); });
    // Video plays (HTML5 video)
    d.addEventListener('play', function (e) { if (e.target && e.target.tagName === 'VIDEO') push('video', clip(e.target.currentSrc || e.target.getAttribute('title') || 'video', 300), location.pathname); }, true);
  }

  // Wait for consent when the site asks for it: <script ... data-consent="wait">, then call window.missiveTrackConsent()
  w.missiveTrackConsent = start;
  if (script.getAttribute('data-consent') !== 'wait') {
    if (d.readyState === 'loading') d.addEventListener('DOMContentLoaded', start); else start();
  }
})();
