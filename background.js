/*
 * Privacy X-Ray — background service worker.
 * by w8eyzzz (github.com/nexus-ygk) · MIT
 *
 * Observes network requests (never blocks or modifies them), keeps per-tab
 * state in chrome.storage.session (memory only, cleared when the browser
 * closes), updates the badge, and answers report requests from the popup.
 * Nothing is ever sent off the device.
 */
'use strict';

importScripts('trackers.js', 'analysis.js');

const A = self.PXAnalysis;
const BADGE_COLOR = '#C8102E';
const MAIN_SCRIPT_ID = 'pxray-main-world';

/** tabId -> state */
const tabs = new Map();
/** tabId -> Promise<state> while we look up a tab we have not seen navigate yet */
const pending = new Map();
const dirty = new Set();
let saveTimer = null;
const badgeTimers = new Map();

// Restore state after the service worker was suspended.
const ready = (async () => {
  try {
    const all = await chrome.storage.session.get(null);
    for (const [k, v] of Object.entries(all)) {
      if (k.startsWith('tab:') && v && v.v === 1) tabs.set(Number(k.slice(4)), v);
    }
  } catch (e) {
    console.warn('[Privacy X-Ray] could not restore session state', e);
  }
})();

// ---------- page-world fingerprint hook ----------
async function ensureMainWorldScript() {
  try {
    const existing = await chrome.scripting.getRegisteredContentScripts({ ids: [MAIN_SCRIPT_ID] });
    if (existing.length) return;
    await chrome.scripting.registerContentScripts([{
      id: MAIN_SCRIPT_ID,
      js: ['inject.js'],
      matches: ['<all_urls>'],
      runAt: 'document_start',
      allFrames: true,
      world: 'MAIN',
      persistAcrossSessions: true
    }]);
  } catch (e) {
    console.warn('[Privacy X-Ray] could not register page-world script', e);
  }
}
ensureMainWorldScript();
chrome.runtime.onInstalled.addListener(() => {
  ensureMainWorldScript();
  chrome.action.setBadgeBackgroundColor({ color: BADGE_COLOR });
  if (chrome.action.setBadgeTextColor) chrome.action.setBadgeTextColor({ color: '#FFFFFF' });
});
chrome.runtime.onStartup.addListener(ensureMainWorldScript);

// ---------- persistence ----------
function markDirty(tabId) {
  dirty.add(tabId);
  scheduleBadge(tabId);
  if (saveTimer) return;
  saveTimer = setTimeout(async () => {
    saveTimer = null;
    const batch = {};
    for (const id of dirty) {
      const st = tabs.get(id);
      if (st) batch['tab:' + id] = st;
    }
    dirty.clear();
    try { await chrome.storage.session.set(batch); } catch (e) { /* quota or shutdown; in-memory copy still valid */ }
  }, 1000);
}

function dropTab(tabId) {
  tabs.delete(tabId);
  pending.delete(tabId);
  dirty.delete(tabId);
  chrome.storage.session.remove('tab:' + tabId).catch(() => {});
}

// ---------- badge ----------
function scheduleBadge(tabId) {
  if (badgeTimers.has(tabId)) return;
  badgeTimers.set(tabId, setTimeout(() => {
    badgeTimers.delete(tabId);
    const st = tabs.get(tabId);
    const n = st ? A.countTrackers(st) : 0;
    const text = n === 0 ? '' : n > 999 ? '999+' : String(n);
    chrome.action.setBadgeText({ tabId, text }).catch(() => {});
    chrome.action.setBadgeBackgroundColor({ tabId, color: BADGE_COLOR }).catch(() => {});
    chrome.action.setTitle({ tabId, title: n ? `Privacy X-Ray: ${n} tracker${n > 1 ? 's' : ''} on this page` : 'Privacy X-Ray' }).catch(() => {});
  }, 400));
}

// ---------- state helpers ----------
async function getOrCreate(tabId) {
  await ready;
  if (tabs.has(tabId)) return tabs.get(tabId);
  if (pending.has(tabId)) return pending.get(tabId);
  const p = chrome.tabs.get(tabId).then(tab => {
    if (tabs.has(tabId)) return tabs.get(tabId);
    const st = A.newTabState(tab.url || tab.pendingUrl || '');
    st.partial = true; // we joined mid-page (e.g. extension just installed)
    tabs.set(tabId, st);
    return st;
  }).catch(() => null).finally(() => pending.delete(tabId));
  pending.set(tabId, p);
  return p;
}

// ---------- network observation (read-only) ----------
chrome.webRequest.onBeforeRequest.addListener(
  (d) => {
    if (d.tabId < 0) return; // service workers, extensions, prefetch without a tab
    ready.then(async () => {
      if (d.type === 'main_frame' && d.frameId === 0) {
        tabs.set(d.tabId, A.newTabState(d.url));
      }
      const st = tabs.get(d.tabId) || await getOrCreate(d.tabId);
      if (!st) return;
      A.recordRequest(st, d.url, d.type);
      markDirty(d.tabId);
    });
  },
  { urls: ['<all_urls>'] }
  // no extraInfoSpec: observe only, nothing is blocked or modified
);

chrome.tabs.onRemoved.addListener(dropTab);
chrome.tabs.onReplaced.addListener((addedTabId, removedTabId) => {
  ready.then(() => {
    const st = tabs.get(removedTabId);
    if (st && !tabs.has(addedTabId)) { tabs.set(addedTabId, st); markDirty(addedTabId); }
    dropTab(removedTabId);
  });
});

// ---------- messages ----------
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg.type !== 'string') return;

  // From content scripts (page-world fingerprint hook, relayed).
  if (msg.type === 'px:fp' && sender.tab && sender.tab.id >= 0) {
    getOrCreate(sender.tab.id).then(st => {
      if (!st) return;
      A.recordFingerprint(st, msg.events, sender.frameId);
      markDirty(sender.tab.id);
    });
    return;
  }
  // From the top-frame content script (DOM scan).
  if (msg.type === 'px:dom' && sender.tab && sender.tab.id >= 0 && sender.frameId === 0) {
    getOrCreate(sender.tab.id).then(st => {
      if (!st) return;
      A.recordDom(st, msg.data);
      markDirty(sender.tab.id);
    });
    return;
  }
  // From the popup (an extension page — never from a web page).
  if (msg.type === 'px:report' && !sender.tab && sender.id === chrome.runtime.id) {
    buildReport(msg.tabId).then(sendResponse, e => sendResponse({ status: 'error', error: String(e && e.message || e) }));
    return true; // async response
  }
});

// ---------- cookies ----------
async function collectCookies(st, tabId) {
  if (!st.pageSite) return null;
  let storeId;
  try {
    const stores = await chrome.cookies.getAllCookieStores();
    const store = stores.find(s => s.tabIds.includes(tabId));
    if (store) storeId = store.id;
  } catch (e) { /* default store */ }

  const sites = new Set([st.pageSite]);
  for (const d of Object.values(st.domains)) {
    if (sites.size >= 80) break;
    sites.add(d.site);
  }

  const seen = new Map();
  const add = list => {
    for (const c of list || []) {
      const key = [c.storeId, c.domain, c.path, c.name, c.partitionKey ? JSON.stringify(c.partitionKey) : ''].join('|');
      if (!seen.has(key)) seen.set(key, c);
    }
  };
  const base = storeId ? { storeId } : {};
  await Promise.all([...sites].map(domain =>
    chrome.cookies.getAll({ ...base, domain }).then(add).catch(() => {})
  ));
  // Partitioned (CHIPS) cookies under this top-level site, where supported (Chrome 119+).
  if (st.pageProtocol === 'https:') {
    try {
      add(await chrome.cookies.getAll({ ...base, partitionKey: { topLevelSite: 'https://' + st.pageSite } }));
    } catch (e) { /* older browser: no partition API */ }
  }
  return A.summarizeCookies([...seen.values()], st.pageSite);
}

async function buildReport(tabId) {
  await ready;
  const tab = await chrome.tabs.get(tabId);
  const url = tab.url || tab.pendingUrl || '';
  const analyzable = /^https?:/i.test(url);
  const st = tabs.get(tabId);
  const meta = {
    tool: 'Privacy X-Ray',
    version: chrome.runtime.getManifest().version,
    author: 'w8eyzzz',
    generatedAt: new Date().toISOString(),
    note: 'Generated locally. No data left this device.',
    tab: { url, title: tab.title || '' }
  };
  if (!analyzable) return { status: 'unsupported', meta };
  if (!st || !st.pageSite) return { status: 'no-data', meta };
  const cookies = await collectCookies(st, tabId);
  return { status: 'ok', meta, report: A.summarize(st, cookies) };
}
