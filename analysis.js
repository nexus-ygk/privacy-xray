/*
 * Privacy X-Ray — per-tab analysis, cookie summary and privacy grade.
 * by w8eyzzz (github.com/nexus-ygk) · MIT
 *
 * Pure functions over plain objects, so the exact same code runs in the
 * service worker and in the Node test suite (node tests.js).
 */
(function (root) {
  'use strict';

  const T = (typeof module !== 'undefined' && module.exports)
    ? require('./trackers.js')
    : root.PXTrackers;

  const MAX_DOMAINS = 600;
  const MAX_FP_DETAILS = 60;
  const FP_KINDS = ['canvas', 'webgl', 'audio', 'plugins'];
  const FP_LABELS = {
    canvas: 'Canvas fingerprinting',
    webgl: 'WebGL renderer probing',
    audio: 'AudioContext fingerprinting',
    plugins: 'Plugin / MIME enumeration'
  };
  const DAY = 86400;

  function parseUrl(url) {
    try { return new URL(url); } catch (e) { return null; }
  }

  function hostOf(url) {
    const u = parseUrl(url);
    return u ? T.normalizeHost(u.hostname) : '';
  }

  function newTabState(pageUrl) {
    const host = hostOf(pageUrl);
    const u = parseUrl(pageUrl);
    return {
      v: 1,
      pageUrl: pageUrl || '',
      pageHost: host,
      pageSite: host ? T.registrableDomain(host) : '',
      pageProtocol: u ? u.protocol : '',
      startedAt: Date.now(),
      partial: false,
      requests: { total: 0, firstParty: 0, thirdParty: 0, byType: {} },
      domains: {},
      fingerprint: { counts: { canvas: 0, webgl: 0, audio: 0, plugins: 0 }, details: [], sources: {} },
      dom: null
    };
  }

  /** Count one network request. Returns the domain entry for third-party requests, else null. */
  function recordRequest(state, url, type) {
    const u = parseUrl(url);
    if (!u || !/^(https?|wss?):$/.test(u.protocol)) return null;
    const host = T.normalizeHost(u.hostname);
    if (!host) return null;
    type = type || 'other';
    state.requests.total++;
    state.requests.byType[type] = (state.requests.byType[type] || 0) + 1;

    const site = T.registrableDomain(host);
    if (!state.pageSite || site === state.pageSite) {
      state.requests.firstParty++;
      return null;
    }
    state.requests.thirdParty++;
    let d = state.domains[host];
    if (!d) {
      if (Object.keys(state.domains).length >= MAX_DOMAINS) return null;
      const c = T.classifyHost(host);
      d = state.domains[host] = {
        host,
        site,
        matched: c.matched,
        category: c.category,
        company: c.company,
        tracker: c.tracker,
        suspected: c.suspected,
        count: 0,
        types: {}
      };
    }
    d.count++;
    d.types[type] = (d.types[type] || 0) + 1;
    return d;
  }

  /** events: [{kind, detail, source, count}] aggregated by the page-world hook. */
  function recordFingerprint(state, events, frameId) {
    if (!Array.isArray(events)) return;
    const fp = state.fingerprint;
    for (const ev of events.slice(0, 200)) {
      if (!ev || !FP_KINDS.includes(ev.kind)) continue;
      const n = Math.max(1, Math.min(10000, Number(ev.count) || 1));
      fp.counts[ev.kind] += n;
      const detail = String(ev.detail || '').slice(0, 160);
      const srcHost = hostOf(ev.source || '') || 'inline / unknown';
      fp.sources[srcHost] = (fp.sources[srcHost] || 0) + n;
      const key = ev.kind + '|' + detail + '|' + srcHost;
      const existing = fp.details.find(x => x.key === key);
      if (existing) existing.count += n;
      else if (fp.details.length < MAX_FP_DETAILS) {
        fp.details.push({
          key,
          kind: ev.kind,
          detail,
          source: srcHost,
          thirdPartySource: srcHost !== 'inline / unknown' && !!state.pageSite && T.registrableDomain(srcHost) !== state.pageSite,
          frame: frameId === 0 ? 'top' : 'subframe',
          count: n
        });
      }
    }
  }

  /** dom: {url, protocol, iframeCount, iframeSrcs[], forms[{action, method, hasPassword}], passwordFields} */
  function recordDom(state, dom) {
    if (!dom) return;
    const pageSite = state.pageSite || T.registrableDomain(hostOf(dom.url));
    const iframeHosts = {};
    let thirdPartyIframes = 0;
    for (const src of (dom.iframeSrcs || []).slice(0, 200)) {
      const h = hostOf(src);
      if (!h) continue;
      if (T.registrableDomain(h) !== pageSite) {
        thirdPartyIframes++;
        iframeHosts[h] = (iframeHosts[h] || 0) + 1;
      }
    }
    const thirdPartyForms = [];
    let insecurePassword = false;
    const pageIsHttp = (dom.protocol || state.pageProtocol) === 'http:';
    for (const f of (dom.forms || []).slice(0, 200)) {
      const u = parseUrl(f.action || '');
      const h = u ? T.normalizeHost(u.hostname) : '';
      if (f.hasPassword && (pageIsHttp || (u && u.protocol === 'http:'))) insecurePassword = true;
      if (h && T.registrableDomain(h) !== pageSite) {
        thirdPartyForms.push({ host: h, method: (f.method || 'get').toLowerCase(), hasPassword: !!f.hasPassword });
      }
    }
    const passwordFields = Math.max(0, Number(dom.passwordFields) || 0);
    if (pageIsHttp && passwordFields > 0) insecurePassword = true;
    state.dom = {
      iframes: Math.max(0, Number(dom.iframeCount) || 0),
      thirdPartyIframes,
      thirdPartyIframeHosts: Object.entries(iframeHosts).map(([host, count]) => ({ host, count })).sort((a, b) => b.count - a.count),
      forms: (dom.forms || []).length,
      thirdPartyForms,
      passwordFields,
      insecurePassword
    };
  }

  /** Cookie metadata only (never values). cookies: chrome.cookies.Cookie[] */
  function summarizeCookies(cookies, pageSite, nowSec) {
    nowSec = nowSec || Date.now() / 1000;
    const out = {
      total: 0, firstParty: 0, thirdParty: 0,
      secure: 0, httpOnly: 0, session: 0, persistent: 0, partitioned: 0,
      sameSite: { strict: 0, lax: 0, none: 0, unspecified: 0 },
      longLived: 0,
      longest: null,
      thirdPartyByDomain: []
    };
    const byDomain = {};
    for (const c of cookies || []) {
      out.total++;
      const domain = T.normalizeHost(String(c.domain || '').replace(/^\./, ''));
      const site = T.registrableDomain(domain);
      if (pageSite && site === pageSite) out.firstParty++;
      else {
        out.thirdParty++;
        byDomain[site] = (byDomain[site] || 0) + 1;
      }
      if (c.secure) out.secure++;
      if (c.httpOnly) out.httpOnly++;
      if (c.partitionKey) out.partitioned++;
      const ss = c.sameSite === 'strict' ? 'strict' : c.sameSite === 'lax' ? 'lax'
        : c.sameSite === 'no_restriction' ? 'none' : 'unspecified';
      out.sameSite[ss]++;
      if (c.session || !c.expirationDate) { out.session++; continue; }
      out.persistent++;
      const days = (c.expirationDate - nowSec) / DAY;
      if (days > 365) out.longLived++;
      if (!out.longest || c.expirationDate > out.longest.expirationDate) {
        out.longest = {
          name: String(c.name || '').slice(0, 80),
          domain,
          firstParty: !!pageSite && site === pageSite,
          expirationDate: c.expirationDate,
          expires: new Date(c.expirationDate * 1000).toISOString(),
          days: Math.round(days)
        };
      }
    }
    out.thirdPartyByDomain = Object.entries(byDomain)
      .map(([domain, count]) => ({ domain, count }))
      .sort((a, b) => b.count - a.count);
    return out;
  }

  /** Distinct trackers = distinct matched list entries (stats.g.doubleclick.net & ad.doubleclick.net = 1). */
  function trackersOf(state) {
    const map = {};
    for (const d of Object.values(state.domains)) {
      if (!d.tracker) continue;
      const key = d.matched || d.host;
      const t = map[key] || (map[key] = { domain: key, category: d.category, company: d.company, requests: 0, hosts: [] });
      t.requests += d.count;
      t.hosts.push(d.host);
    }
    return Object.values(map).sort((a, b) => b.requests - a.requests);
  }

  function countTrackers(state) {
    return trackersOf(state).length;
  }

  /**
   * Privacy grade. Starts at 100 and subtracts capped penalties.
   * input: {trackers:[{category}], suspected, unknownThirdParty, companies,
   *         fingerprint:{canvas,webgl,audio,plugins},
 *         dom:{thirdPartyForms, thirdPartyPasswordForms, insecurePassword, thirdPartyIframes},
   *         cookies:{thirdParty, longLived}}
   */
  function computeGrade(input) {
    input = input || {};
    const items = [];
    const add = (reason, pts) => { if (pts > 0) items.push({ reason, points: Math.round(pts * 10) / 10 }); };
    const C = T.CATEGORIES;

    // Trackers by category (combined cap 55).
    const perCat = {};
    for (const t of input.trackers || []) perCat[t.category] = (perCat[t.category] || 0) + 1;
    let trackerPts = 0;
    const trackerItems = [];
    for (const id of T.CATEGORY_ORDER) {
      if (!perCat[id] || !C[id] || !C[id].tracker) continue;
      const pts = perCat[id] * C[id].weight;
      trackerPts += pts;
      trackerItems.push([`${perCat[id]} ${C[id].label.toLowerCase()} tracker${perCat[id] > 1 ? 's' : ''}`, pts]);
    }
    const scale = trackerPts > 55 ? 55 / trackerPts : 1;
    for (const [r, p] of trackerItems) add(r + (scale < 1 ? ' (capped)' : ''), p * scale);

    if (input.suspected) add(`${input.suspected} unlisted tracker-like domain${input.suspected > 1 ? 's' : ''}`, Math.min(8, input.suspected * 2));
    if (input.unknownThirdParty) add(`${input.unknownThirdParty} other third-party domain${input.unknownThirdParty > 1 ? 's' : ''}`, Math.min(8, input.unknownThirdParty * 0.5));
    if (input.companies >= 10) add(`Data shared with ${input.companies} tracking companies`, 8);
    else if (input.companies >= 5) add(`Data shared with ${input.companies} tracking companies`, 5);

    // Fingerprinting (cap 35).
    const fp = input.fingerprint || {};
    const fpWeights = { canvas: 12, webgl: 8, audio: 12, plugins: 4 };
    let fpPts = 0; let kinds = 0;
    const fpItems = [];
    for (const k of FP_KINDS) {
      if (fp[k] > 0) { kinds++; fpPts += fpWeights[k]; fpItems.push([FP_LABELS[k] + ' detected', fpWeights[k]]); }
    }
    if (kinds >= 3) { fpPts += 6; fpItems.push(['Multiple fingerprinting techniques combined', 6]); }
    const fpScale = fpPts > 35 ? 35 / fpPts : 1;
    for (const [r, p] of fpItems) add(r, p * fpScale);

    const dom = input.dom || {};
    if (dom.insecurePassword) add('Password field on an unencrypted (HTTP) page or form', 25);
    if (dom.thirdPartyPasswordForms) add(`${dom.thirdPartyPasswordForms} login form${dom.thirdPartyPasswordForms > 1 ? 's' : ''} sending passwords to a third party`, Math.min(15, dom.thirdPartyPasswordForms * 10));
    const otherForms = (dom.thirdPartyForms || 0) - (dom.thirdPartyPasswordForms || 0);
    if (otherForms > 0) add(`${otherForms} form${otherForms > 1 ? 's' : ''} posting to a third-party domain`, Math.min(10, otherForms * 5));
    if (dom.thirdPartyIframes) add(`${dom.thirdPartyIframes} third-party iframe${dom.thirdPartyIframes > 1 ? 's' : ''}`, Math.min(5, dom.thirdPartyIframes));

    const ck = input.cookies || {};
    if (ck.thirdParty) add(`${ck.thirdParty} third-party cookie${ck.thirdParty > 1 ? 's' : ''}`, Math.min(10, ck.thirdParty * 0.5));
    if (ck.longLived) add(`${ck.longLived} cookie${ck.longLived > 1 ? 's' : ''} lasting over a year`, Math.min(5, ck.longLived * 0.5));

    const penalty = items.reduce((s, i) => s + i.points, 0);
    let score = Math.max(0, Math.min(100, Math.round(100 - penalty)));
    // Hard cap: passwords over plain HTTP can never earn better than a D.
    if (dom.insecurePassword) score = Math.min(score, 59);
    const grade = score >= 90 ? 'A' : score >= 75 ? 'B' : score >= 60 ? 'C' : score >= 45 ? 'D' : 'F';
    items.sort((a, b) => b.points - a.points);
    return { score, grade, penalties: items };
  }

  /** Build the full report object shown in the popup and exported as JSON. */
  function summarize(state, cookieSummary) {
    const domains = Object.values(state.domains).sort((a, b) => b.count - a.count);
    const trackers = trackersOf(state);

    const groups = {};
    for (const d of domains) {
      const g = groups[d.category] || (groups[d.category] = {
        id: d.category, label: T.CATEGORIES[d.category].label, requests: 0, domains: []
      });
      g.requests += d.count;
      g.domains.push({ host: d.host, company: d.company, requests: d.count, suspected: !!d.suspected, types: d.types });
    }
    const categories = T.CATEGORY_ORDER.filter(id => groups[id]).map(id => groups[id]);

    const companiesMap = {};
    for (const t of trackers) {
      const name = t.company || 'Unknown';
      const c = companiesMap[name] || (companiesMap[name] = { company: name, trackers: 0, requests: 0, categories: [], domains: [] });
      c.trackers++;
      c.requests += t.requests;
      c.domains.push(t.domain);
      if (!c.categories.includes(t.category)) c.categories.push(t.category);
    }
    const companies = Object.values(companiesMap).sort((a, b) => b.requests - a.requests || b.trackers - a.trackers);

    const suspected = domains.filter(d => d.category === 'unknown' && d.suspected).length;
    const unknownThirdParty = domains.filter(d => d.category === 'unknown' && !d.suspected).length;
    const fpCounts = state.fingerprint.counts;
    const dom = state.dom;
    const cookies = cookieSummary || null;

    const grade = computeGrade({
      trackers,
      suspected,
      unknownThirdParty,
      companies: companies.length,
      fingerprint: fpCounts,
      dom: dom ? { thirdPartyForms: dom.thirdPartyForms.length, thirdPartyPasswordForms: dom.thirdPartyForms.filter(f => f.hasPassword).length, insecurePassword: dom.insecurePassword, thirdPartyIframes: dom.thirdPartyIframes } : {},
      cookies: cookies ? { thirdParty: cookies.thirdParty, longLived: cookies.longLived } : {}
    });

    return {
      page: { url: state.pageUrl, host: state.pageHost, site: state.pageSite, protocol: state.pageProtocol, observedSince: new Date(state.startedAt).toISOString(), partial: !!state.partial },
      grade,
      requests: state.requests,
      stats: {
        thirdPartyDomains: domains.length,
        trackers: trackers.length,
        companies: companies.length,
        fingerprintKinds: FP_KINDS.filter(k => fpCounts[k] > 0).length
      },
      trackers,
      companies,
      categories,
      fingerprint: {
        signals: FP_KINDS.map(k => ({ kind: k, label: FP_LABELS[k], detected: fpCounts[k] > 0, calls: fpCounts[k] })),
        details: state.fingerprint.details.map(({ key, ...rest }) => rest),
        sources: Object.entries(state.fingerprint.sources).map(([host, calls]) => ({ host, calls })).sort((a, b) => b.calls - a.calls)
      },
      dom,
      cookies
    };
  }

  const api = {
    FP_KINDS, FP_LABELS,
    hostOf, newTabState, recordRequest, recordFingerprint, recordDom,
    summarizeCookies, trackersOf, countTrackers, computeGrade, summarize
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PXAnalysis = api;
})(typeof self !== 'undefined' ? self : this);
