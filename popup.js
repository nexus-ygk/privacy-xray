/*
 * Privacy X-Ray — popup.
 * by w8eyzzz (github.com/nexus-ygk) · MIT
 * Renders the report with DOM APIs only (no innerHTML of page-derived strings).
 */
'use strict';

const $ = (id) => document.getElementById(id);
const CAT_LABEL = {
  advertising: 'Advertising', analytics: 'Analytics', social: 'Social',
  fingerprinting: 'Fingerprinting', session_replay: 'Session replay', cdn: 'CDN / other', unknown: 'Unclassified'
};
const DEFAULT_OPEN = new Set(['why', 'companies', 'fp']);
const openState = new Map();
let tabId = null;
let lastReport = null;
let lastSig = '';

function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : String(v));
    }
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

function section(id, title, count, hot, ...content) {
  const open = openState.has(id) ? openState.get(id) : DEFAULT_OPEN.has(id);
  const d = h('details', { open },
    h('summary', null, title, h('span', { class: 'count' + (hot ? ' hot' : ''), text: count })),
    h('div', { class: 'body' }, ...content)
  );
  d.addEventListener('toggle', () => openState.set(id, d.open));
  return d;
}

const chip = (cat, text) => h('span', { class: 'chip ' + cat, text: text || CAT_LABEL[cat] || cat });
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

function setGrade(g) {
  const el = $('grade');
  el.className = 'grade' + (g ? ' g-' + g.grade : '');
  $('gradeLetter').textContent = g ? g.grade : '–';
  $('gradeScore').textContent = g ? `${g.score}/100` : '';
}

function renderEmpty(msg, withReload) {
  setGrade(null);
  $('export').disabled = true;
  const main = $('main');
  main.replaceChildren(h('div', { class: 'empty' }, msg,
    withReload ? h('div', { style: 'margin-top:10px' },
      h('button', { class: 'btn primary', text: 'Reload page', onclick: () => { chrome.tabs.reload(tabId); setTimeout(load, 1200); } })) : null));
}

function renderWhy(r) {
  const items = r.grade.penalties;
  if (!items.length) return section('why', 'Why this grade', 'clean', false, h('div', { class: 'muted', style: 'padding:6px 0' }, 'Nothing suspicious observed so far.'));
  return section('why', 'Why this grade', `-${Math.round(items.reduce((s, i) => s + i.points, 0))}`, true,
    items.map(i => h('div', { class: 'row' }, h('div', { class: 'main' }, h('div', { class: 'title', text: i.reason })), h('span', { class: 'pts', text: `-${i.points}` }))));
}

function renderCompanies(r) {
  const rows = r.companies.map(c => h('div', { class: 'row' },
    h('div', { class: 'main' },
      h('div', { class: 'title', text: c.company }),
      h('div', { class: 'sub' }, c.categories.map(cat => chip(cat)), ' ', c.domains.join(', '))),
    h('span', { class: 'num', title: 'trackers / requests', text: `${c.trackers} · ${c.requests} req` })));
  return section('companies', 'Trackers by company', String(r.companies.length), r.companies.length > 0,
    rows.length ? rows : h('div', { class: 'muted', style: 'padding:6px 0' }, 'No known trackers seen on this page.'));
}

function renderDomains(r) {
  const content = [];
  for (const g of r.categories) {
    content.push(h('div', { class: 'group-h' }, h('span', null, chip(g.id), ` ${plural(g.domains.length, 'domain')}`), h('span', { text: `${g.requests} req` })));
    for (const d of g.domains) {
      content.push(h('div', { class: 'row' },
        h('div', { class: 'main' },
          h('div', { class: 'title mono', text: d.host, title: d.host }),
          (d.company || d.suspected) ? h('div', { class: 'sub' }, d.company || '', d.suspected ? chip('warn', 'tracker-like name') : null) : null),
        h('span', { class: 'num', text: String(d.requests) })));
    }
  }
  return section('domains', 'Third-party domains', String(r.stats.thirdPartyDomains), false,
    content.length ? content : h('div', { class: 'muted', style: 'padding:6px 0' }, 'Only first-party requests so far.'));
}

function bar(parts) {
  const total = parts.reduce((s, p) => s + p.n, 0) || 1;
  return [
    h('div', { class: 'bar' }, parts.filter(p => p.n).map(p => h('span', { style: `width:${(p.n / total) * 100}%;background:${p.color}`, title: `${p.label}: ${p.n}` }))),
    h('div', { class: 'legend' }, parts.map(p => h('span', null, h('i', { style: `background:${p.color}` }), `${p.label} ${p.n}`)))
  ];
}

function renderCookies(r) {
  const c = r.cookies;
  if (!c) return section('cookies', 'Cookies', '–', false, h('div', { class: 'muted', style: 'padding:6px 0' }, 'Cookies unavailable for this page.'));
  const kv = (k, v, cls) => [h('div', { class: 'k', text: k }), h('div', { class: 'v' + (cls ? ' ' + cls : ''), text: v })];
  const longest = c.longest
    ? `${c.longest.name} @ ${c.longest.domain} · ${c.longest.days}d (${c.longest.expires.slice(0, 10)})`
    : 'none (session only)';
  return section('cookies', 'Cookies', String(c.total), c.thirdParty > 0,
    h('div', { class: 'kv' },
      kv('First-party', String(c.firstParty)),
      kv('Third-party (stored by domains seen here)', String(c.thirdParty), c.thirdParty ? 'bad' : ''),
      kv('Secure', `${c.secure}/${c.total}`),
      kv('HttpOnly', `${c.httpOnly}/${c.total}`),
      kv('Session / persistent', `${c.session} / ${c.persistent}`),
      kv('Lasting > 1 year', String(c.longLived), c.longLived ? 'bad' : ''),
      c.partitioned ? kv('Partitioned (CHIPS)', String(c.partitioned)) : null),
    h('div', { class: 'group-h' }, h('span', { text: 'SameSite' })),
    bar([
      { label: 'Strict', n: c.sameSite.strict, color: '#3ddc84' },
      { label: 'Lax', n: c.sameSite.lax, color: '#9ec5ff' },
      { label: 'None', n: c.sameSite.none, color: '#c8102e' },
      { label: 'Unset', n: c.sameSite.unspecified, color: '#555561' }
    ]),
    h('div', { class: 'group-h' }, h('span', { text: 'Longest expiry' })),
    h('div', { class: 'mono', style: 'word-break:break-all', text: longest }),
    c.thirdPartyByDomain.length ? [
      h('div', { class: 'group-h' }, h('span', { text: 'Third-party cookies by domain' })),
      c.thirdPartyByDomain.slice(0, 12).map(d => h('div', { class: 'row' },
        h('div', { class: 'main' }, h('div', { class: 'title mono', text: d.domain })), h('span', { class: 'num', text: String(d.count) })))
    ] : null);
}

function renderFingerprint(r) {
  const fp = r.fingerprint;
  const n = fp.signals.filter(s => s.detected).length;
  return section('fp', 'Fingerprinting signals', `${n}/4`, n > 0,
    fp.signals.map(s => h('div', { class: 'signal' },
      h('span', { class: 'dot' + (s.detected ? ' on' : '') }),
      h('span', { class: s.detected ? 'bad' : 'muted', text: s.label }),
      h('span', { class: 'num', text: s.detected ? `${s.calls} call${s.calls === 1 ? '' : 's'}` : 'not seen' }))),
    fp.details.length ? [
      h('div', { class: 'group-h' }, h('span', { text: 'Details' })),
      fp.details.slice(0, 20).map(d => h('div', { class: 'row' },
        h('div', { class: 'main' },
          h('div', { class: 'title', text: d.detail, title: d.detail }),
          h('div', { class: 'sub' }, chip(d.kind === 'canvas' || d.kind === 'audio' || d.kind === 'webgl' ? 'fingerprinting' : 'warn', d.kind),
            `by ${d.source}${d.thirdPartySource ? ' (third-party)' : ''}${d.frame === 'subframe' ? ' · in iframe' : ''}`)),
        h('span', { class: 'num', text: `×${d.count}` })))
    ] : null);
}

function renderPage(r) {
  const d = r.dom;
  if (!d) return section('page', 'Page structure', '…', false, h('div', { class: 'muted', style: 'padding:6px 0' }, 'Waiting for the page to finish loading.'));
  const kv = (k, v, cls) => [h('div', { class: 'k', text: k }), h('div', { class: 'v' + (cls ? ' ' + cls : ''), text: v })];
  const issues = d.thirdPartyForms.length + (d.insecurePassword ? 1 : 0);
  return section('page', 'Page structure', issues ? plural(issues, 'issue') : 'ok', issues > 0,
    h('div', { class: 'kv' },
      kv('Iframes', `${d.iframes} (${d.thirdPartyIframes} third-party)`),
      kv('Forms', String(d.forms)),
      kv('Forms posting to third parties', String(d.thirdPartyForms.length), d.thirdPartyForms.length ? 'bad' : 'good'),
      kv('Password fields', String(d.passwordFields)),
      kv('Password over HTTP', d.insecurePassword ? 'YES' : 'no', d.insecurePassword ? 'bad' : 'good')),
    d.thirdPartyForms.length ? [
      h('div', { class: 'group-h' }, h('span', { text: 'Third-party form targets' })),
      d.thirdPartyForms.map(f => h('div', { class: 'row' },
        h('div', { class: 'main' }, h('div', { class: 'title mono', text: f.host })),
        h('span', { class: 'num', text: f.method.toUpperCase() + (f.hasPassword ? ' · password' : '') })))
    ] : null,
    d.thirdPartyIframeHosts.length ? [
      h('div', { class: 'group-h' }, h('span', { text: 'Third-party iframes' })),
      d.thirdPartyIframeHosts.slice(0, 12).map(f => h('div', { class: 'row' },
        h('div', { class: 'main' }, h('div', { class: 'title mono', text: f.host })), h('span', { class: 'num', text: String(f.count) })))
    ] : null);
}

function render(res) {
  const r = res.report;
  setGrade(r.grade);
  $('export').disabled = false;
  const s = r.stats;
  const stat = (n, l, hot) => h('div', { class: 'stat' + (hot && n > 0 ? ' hot' : '') }, h('div', { class: 'n', text: String(n) }), h('div', { class: 'l', text: l }));
  $('main').replaceChildren(
    r.page.partial ? h('div', { class: 'notice' }, 'Privacy X-Ray started watching after this page loaded, so early requests and fingerprinting may be missing.',
      h('div', null, h('button', { class: 'btn', text: 'Reload for a full scan', onclick: () => { chrome.tabs.reload(tabId); setTimeout(load, 1200); } }))) : null,
    h('div', { class: 'stats' },
      stat(r.requests.total, 'Requests'),
      stat(s.thirdPartyDomains, '3rd-party'),
      stat(s.trackers, 'Trackers', true),
      stat(s.companies, 'Companies', true)),
    renderWhy(r),
    renderCompanies(r),
    renderDomains(r),
    renderCookies(r),
    renderFingerprint(r),
    renderPage(r)
  );
}

async function load() {
  try {
    const res = await chrome.runtime.sendMessage({ type: 'px:report', tabId });
    lastReport = res;
    $('site').textContent = res && res.meta ? (safeHost(res.meta.tab.url) || res.meta.tab.url || '') : '';
    if (!res || res.status === 'error') return renderEmpty('Could not build a report for this tab.');
    if (res.status === 'unsupported') return renderEmpty('This page can’t be analyzed (browser pages, the Web Store and local files are off-limits to extensions).');
    if (res.status === 'no-data') return renderEmpty('No activity recorded for this tab yet. Reload the page to start a scan.', true);
    const sig = JSON.stringify(res.report);
    if (sig === lastSig) return;
    lastSig = sig;
    const y = window.scrollY;
    render(res);
    window.scrollTo(0, y);
  } catch (e) {
    renderEmpty('Could not reach the background worker. Try reopening the popup.');
  }
}

function safeHost(url) {
  try { return new URL(url).hostname; } catch (e) { return ''; }
}

function exportJson() {
  if (!lastReport || lastReport.status !== 'ok') return;
  const blob = new Blob([JSON.stringify({ ...lastReport.meta, ...lastReport.report }, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
  const site = (lastReport.report.page.site || 'page').replace(/[^a-z0-9.-]/gi, '_');
  const a = h('a', { href: url, download: `privacy-xray-${site}-${stamp}.json` });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

document.addEventListener('DOMContentLoaded', async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) return renderEmpty('No active tab.');
  tabId = tab.id;
  $('export').addEventListener('click', exportJson);
  $('refresh').addEventListener('click', () => { lastSig = ''; load(); });
  await load();
  setInterval(load, 2000); // live while the popup is open
});
