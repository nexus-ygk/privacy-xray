/*
 * Privacy X-Ray — content script (isolated world).
 * by w8eyzzz (github.com/nexus-ygk) · MIT
 *
 * 1. Relays fingerprinting events posted by inject.js (page world) to the
 *    extension's service worker.
 * 2. In the top frame, scans the DOM for iframes, forms (and where they post)
 *    and password fields. Only hostnames/URLs are sent to the service worker;
 *    no field values are ever read.
 */
(() => {
  'use strict';
  const TAG = '__privacy_xray_fp_v1__';
  let alive = true;

  function send(msg) {
    if (!alive) return;
    try {
      chrome.runtime.sendMessage(msg).catch(() => {});
    } catch (e) {
      alive = false; // extension reloaded/updated: this context is orphaned
    }
  }

  window.addEventListener('message', (e) => {
    if (e.source !== window) return;
    const data = e.data;
    if (!data || typeof data !== 'object' || data[TAG] !== true || !Array.isArray(data.events)) return;
    const events = data.events.slice(0, 100).map(ev => ({
      kind: String(ev && ev.kind || ''),
      detail: String(ev && ev.detail || '').slice(0, 160),
      source: String(ev && ev.source || '').slice(0, 300),
      count: Number(ev && ev.count) || 1
    }));
    send({ type: 'px:fp', events });
  }, false);

  if (window.top !== window) return; // DOM scan only in the top frame

  const getAttr = Element.prototype.getAttribute;
  const qs = Element.prototype.querySelector;
  let last = '';
  let scans = 0;
  let pendingScan = 0;

  function scan() {
    pendingScan = 0;
    if (scans++ > 40) return;
    const frames = Array.from(document.querySelectorAll('iframe, frame'));
    const forms = Array.from(document.forms || []).slice(0, 200).map(f => {
      // Use attributes, not f.action, which a field named "action" can shadow.
      let action = location.href;
      try { action = new URL(getAttr.call(f, 'action') || '', document.baseURI).href; } catch (e) { /* keep page URL */ }
      return {
        action: action.split(/[?#]/)[0],
        method: (getAttr.call(f, 'method') || 'get').toLowerCase(),
        hasPassword: !!qs.call(f, 'input[type="password" i]')
      };
    });
    const data = {
      url: location.href.split('#')[0],
      protocol: location.protocol,
      iframeCount: frames.length,
      iframeSrcs: frames.slice(0, 200).map(f => (f.src || '').split(/[?#]/)[0]).filter(Boolean),
      forms,
      passwordFields: document.querySelectorAll('input[type="password" i]').length
    };
    const sig = JSON.stringify(data);
    if (sig === last) return;
    last = sig;
    send({ type: 'px:dom', data });
  }

  function schedule(delay) {
    if (pendingScan) return;
    pendingScan = setTimeout(scan, delay);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => schedule(50), { once: true });
  } else {
    schedule(50);
  }
  window.addEventListener('load', () => schedule(500), { once: true });

  const start = () => {
    try {
      new MutationObserver(() => schedule(1500))
        .observe(document.documentElement, { childList: true, subtree: true });
    } catch (e) { /* ignore */ }
  };
  if (document.documentElement) start();
  else document.addEventListener('DOMContentLoaded', start, { once: true });
})();
