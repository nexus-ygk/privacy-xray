/*
 * Privacy X-Ray — page-world fingerprinting detector.
 * by w8eyzzz (github.com/nexus-ygk) · MIT
 *
 * Registered by the service worker with chrome.scripting.registerContentScripts
 * ({world: 'MAIN', runAt: 'document_start'}) so it runs before page scripts.
 * It wraps a few APIs commonly abused for fingerprinting, never changes their
 * results, and posts aggregated counts to the isolated content script, which
 * relays them to the extension. Nothing leaves the browser.
 */
(() => {
  'use strict';
  const TAG = '__privacy_xray_fp_v1__';
  const MAX_PER_KEY = 5000;
  const counts = new Map();   // key -> {kind, detail, source, count, sent}
  let timer = 0;

  const post = window.postMessage.bind(window);
  const setT = window.setTimeout.bind(window);
  const ErrorCtor = Error;

  function sourceOf() {
    let stack = '';
    try { stack = new ErrorCtor().stack || ''; } catch (e) { return ''; }
    const lines = stack.split('\n');
    for (let i = 1; i < lines.length; i++) {
      const m = lines[i].match(/(https?:\/\/[^\s()]+?):\d+:\d+/);
      if (m) return m[1].split(/[?#]/)[0];
    }
    return '';
  }

  function flush() {
    timer = 0;
    const events = [];
    for (const e of counts.values()) {
      const delta = e.count - e.sent;
      if (delta > 0) { events.push({ kind: e.kind, detail: e.detail, source: e.source, count: delta }); e.sent = e.count; }
    }
    if (events.length) {
      try { post({ [TAG]: true, events }, '*'); } catch (e) { /* ignore */ }
    }
  }

  function report(kind, detail) {
    const source = sourceOf();
    const key = kind + '|' + detail + '|' + source;
    let e = counts.get(key);
    if (!e) { e = { kind, detail, source, count: 0, sent: 0 }; counts.set(key, e); }
    if (e.count >= MAX_PER_KEY) return;
    e.count++;
    if (!timer) timer = setT(flush, 300);
  }

  function wrapMethod(proto, name, before) {
    if (!proto) return;
    const desc = Object.getOwnPropertyDescriptor(proto, name);
    if (!desc || typeof desc.value !== 'function') return;
    const orig = desc.value;
    const wrapped = {
      [name](...args) {
        try { before.call(this, args); } catch (e) { /* never break the page */ }
        return orig.apply(this, args);
      }
    }[name];
    try { Object.defineProperty(wrapped, 'length', { value: orig.length }); } catch (e) { /* ignore */ }
    Object.defineProperty(proto, name, { ...desc, value: wrapped });
  }

  function wrapGetter(proto, name, before) {
    if (!proto) return;
    const desc = Object.getOwnPropertyDescriptor(proto, name);
    if (!desc || typeof desc.get !== 'function') return;
    const orig = desc.get;
    const get = {
      get [name]() {
        try { before.call(this); } catch (e) { /* ignore */ }
        return orig.call(this);
      }
    };
    Object.defineProperty(proto, name, { ...desc, get: Object.getOwnPropertyDescriptor(get, name).get });
  }

  // ---------- Canvas ----------
  const textCanvases = new WeakSet();
  const markText = function () { try { if (this && this.canvas) textCanvases.add(this.canvas); } catch (e) { /* ignore */ } };
  if (window.CanvasRenderingContext2D) {
    wrapMethod(CanvasRenderingContext2D.prototype, 'fillText', markText);
    wrapMethod(CanvasRenderingContext2D.prototype, 'strokeText', markText);
  }
  if (window.OffscreenCanvasRenderingContext2D) {
    wrapMethod(OffscreenCanvasRenderingContext2D.prototype, 'fillText', markText);
    wrapMethod(OffscreenCanvasRenderingContext2D.prototype, 'strokeText', markText);
  }
  const canvasDetail = (canvas, api) => {
    const w = canvas && canvas.width, h = canvas && canvas.height;
    const text = canvas && textCanvases.has(canvas) ? ', after drawing text (high confidence)' : '';
    return `${api} on ${w}x${h} canvas${text}`;
  };
  const canvasRead = (api) => function () {
    if (!this || !this.width || !this.height) return;
    report('canvas', canvasDetail(this, api));
  };
  if (window.HTMLCanvasElement) {
    wrapMethod(HTMLCanvasElement.prototype, 'toDataURL', canvasRead('toDataURL'));
    wrapMethod(HTMLCanvasElement.prototype, 'toBlob', canvasRead('toBlob'));
  }
  if (window.OffscreenCanvas) wrapMethod(OffscreenCanvas.prototype, 'convertToBlob', canvasRead('convertToBlob'));
  const ctxRead = function () { if (this && this.canvas) report('canvas', canvasDetail(this.canvas, 'getImageData')); };
  if (window.CanvasRenderingContext2D) wrapMethod(CanvasRenderingContext2D.prototype, 'getImageData', ctxRead);
  if (window.OffscreenCanvasRenderingContext2D) wrapMethod(OffscreenCanvasRenderingContext2D.prototype, 'getImageData', ctxRead);

  // ---------- WebGL ----------
  const UNMASKED_VENDOR = 0x9245;
  const UNMASKED_RENDERER = 0x9246;
  for (const C of [window.WebGLRenderingContext, window.WebGL2RenderingContext]) {
    if (!C) continue;
    wrapMethod(C.prototype, 'getExtension', function (args) {
      if (args[0] === 'WEBGL_debug_renderer_info') report('webgl', 'getExtension("WEBGL_debug_renderer_info")');
    });
    wrapMethod(C.prototype, 'getParameter', function (args) {
      if (args[0] === UNMASKED_VENDOR) report('webgl', 'getParameter(UNMASKED_VENDOR_WEBGL)');
      else if (args[0] === UNMASKED_RENDERER) report('webgl', 'getParameter(UNMASKED_RENDERER_WEBGL)');
    });
  }

  // ---------- AudioContext ----------
  let offlineAudioUsed = false;
  for (const name of ['OfflineAudioContext', 'webkitOfflineAudioContext']) {
    const Orig = window[name];
    if (typeof Orig !== 'function') continue;
    const proxied = new Proxy(Orig, {
      construct(target, args, newTarget) {
        offlineAudioUsed = true;
        try { report('audio', `new ${name}()`); } catch (e) { /* ignore */ }
        return Reflect.construct(target, args, newTarget === proxied ? target : newTarget);
      }
    });
    try {
      const desc = Object.getOwnPropertyDescriptor(window, name);
      Object.defineProperty(window, name, { ...desc, value: proxied });
    } catch (e) { /* ignore */ }
  }
  const BaseAC = window.BaseAudioContext || window.AudioContext;
  if (BaseAC) {
    wrapMethod(BaseAC.prototype, 'createDynamicsCompressor', function () {
      report('audio', 'createDynamicsCompressor()');
    });
  }
  if (window.AudioBuffer) {
    wrapMethod(AudioBuffer.prototype, 'getChannelData', function () {
      if (offlineAudioUsed) report('audio', 'AudioBuffer.getChannelData() after offline rendering');
    });
  }
  if (window.AnalyserNode) {
    wrapMethod(AnalyserNode.prototype, 'getFloatFrequencyData', function () {
      report('audio', 'AnalyserNode.getFloatFrequencyData()');
    });
  }

  // ---------- Plugins / MIME types ----------
  if (window.Navigator) {
    wrapGetter(Navigator.prototype, 'plugins', function () { report('plugins', 'navigator.plugins read'); });
    wrapGetter(Navigator.prototype, 'mimeTypes', function () { report('plugins', 'navigator.mimeTypes read'); });
  }
  if (window.PluginArray) {
    wrapGetter(PluginArray.prototype, 'length', function () { report('plugins', 'navigator.plugins enumerated (length)'); });
  }
  if (window.MimeTypeArray) {
    wrapGetter(MimeTypeArray.prototype, 'length', function () { report('plugins', 'navigator.mimeTypes enumerated (length)'); });
  }
})();
