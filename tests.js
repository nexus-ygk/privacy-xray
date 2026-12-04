/*
 * Privacy X-Ray — offline test suite for the classifier, analysis and grade.
 * Run: node tests.js   (Node 18+, no dependencies)
 */
'use strict';
const assert = require('assert');
const T = require('./trackers.js');
const A = require('./analysis.js');

let passed = 0;
let failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ok   ' + name); }
  catch (e) { failed++; console.log('  FAIL ' + name + '\n       ' + e.message); }
}

function run(pageUrl, urls) {
  const st = A.newTabState(pageUrl);
  A.recordRequest(st, pageUrl, 'main_frame');
  for (const u of urls) {
    const [url, type] = Array.isArray(u) ? u : [u, 'script'];
    A.recordRequest(st, url, type);
  }
  return st;
}

console.log('Privacy X-Ray tests');
console.log(`  tracker list: ${T.listSize} domains (${T.trackerListSize} trackers)`);

// ---------- list sanity ----------
test('tracker list has ~150+ entries, unique, valid categories', () => {
  assert.ok(T.listSize >= 150, 'list too small: ' + T.listSize);
  const seen = new Set();
  for (const [d, c, co] of T.LIST) {
    assert.ok(!seen.has(d), 'duplicate ' + d); seen.add(d);
    assert.ok(T.CATEGORIES[c], 'bad category ' + c);
    assert.ok(co && typeof co === 'string', 'missing company for ' + d);
    assert.strictEqual(d, d.toLowerCase());
  }
});

// ---------- registrable domain ----------
test('registrableDomain handles subdomains, multi-part suffixes, IPs', () => {
  assert.strictEqual(T.registrableDomain('www.example.com'), 'example.com');
  assert.strictEqual(T.registrableDomain('news.bbc.co.uk'), 'bbc.co.uk');
  assert.strictEqual(T.registrableDomain('a.b.c.example.com.au'), 'example.com.au');
  assert.strictEqual(T.registrableDomain('nexus-ygk.github.io'), 'nexus-ygk.github.io');
  assert.strictEqual(T.registrableDomain('192.168.1.10'), '192.168.1.10');
  assert.strictEqual(T.registrableDomain('localhost'), 'localhost');
  assert.strictEqual(T.registrableDomain('WWW.Example.COM.'), 'example.com');
});

// ---------- classifier ----------
test('classifyHost: subdomain match + company', () => {
  const c = T.classifyHost('stats.g.doubleclick.net');
  assert.strictEqual(c.category, 'advertising');
  assert.strictEqual(c.company, 'Google');
  assert.strictEqual(c.matched, 'doubleclick.net');
  assert.strictEqual(c.tracker, true);
});
test('classifyHost: most specific entry wins', () => {
  assert.strictEqual(T.classifyHost('snap.licdn.com').category, 'advertising');
  assert.strictEqual(T.classifyHost('media.licdn.com').category, 'social');
  assert.strictEqual(T.classifyHost('connect.facebook.net').category, 'advertising');
  assert.strictEqual(T.classifyHost('www.facebook.com').category, 'social');
  assert.strictEqual(T.classifyHost('analytics.tiktok.com').company, 'TikTok / ByteDance');
});
test('classifyHost: session replay vendors', () => {
  for (const h of ['static.hotjar.com', 'edge.fullstory.com', 'cdn.mouseflow.com', 'www.clarity.ms']) {
    assert.strictEqual(T.classifyHost(h).category, 'session_replay', h);
  }
  assert.strictEqual(T.classifyHost('www.clarity.ms').company, 'Microsoft');
});
test('classifyHost: fingerprinting vendors', () => {
  assert.strictEqual(T.classifyHost('fpnpmcdn.fpjs.io').category, 'fingerprinting');
  assert.strictEqual(T.classifyHost('h.online-metrix.net').company, 'LexisNexis Risk');
});
test('classifyHost: CDN is known but not a tracker', () => {
  const c = T.classifyHost('cdn.jsdelivr.net');
  assert.strictEqual(c.category, 'cdn');
  assert.strictEqual(c.tracker, false);
});
test('classifyHost: unknown domains + tracker-like heuristic', () => {
  const a = T.classifyHost('static.somecdn-example.org');
  assert.strictEqual(a.category, 'unknown'); assert.strictEqual(a.suspected, false);
  const b = T.classifyHost('pixel.shady-example.io');
  assert.strictEqual(b.category, 'unknown'); assert.strictEqual(b.suspected, true);
  const c = T.classifyHost('metrics.example.net');
  assert.strictEqual(c.suspected, true);
  assert.strictEqual(T.classifyHost('roads.example.com').suspected, false, 'ads inside a word must not match');
});
test('look-alike domains do not match (notdoubleclick.net)', () => {
  assert.strictEqual(T.classifyHost('notdoubleclick.net').category, 'unknown');
  assert.strictEqual(T.classifyHost('doubleclick.net.evil.com').category, 'unknown');
});

// ---------- request recording ----------
test('first-party requests (incl. subdomains) are not third-party', () => {
  const st = run('https://www.example.com/article', [
    'https://cdn.example.com/app.js', 'https://img.example.com/a.png', 'https://example.com/api'
  ]);
  assert.strictEqual(st.requests.total, 4);
  assert.strictEqual(st.requests.firstParty, 4);
  assert.strictEqual(st.requests.thirdParty, 0);
  assert.strictEqual(A.countTrackers(st), 0);
});
test('non-http URLs are ignored', () => {
  const st = run('https://example.com/', ['data:image/png;base64,AAA', 'blob:https://example.com/x', 'chrome-extension://abc/x.js']);
  assert.strictEqual(st.requests.total, 1);
});
test('distinct trackers collapse subdomains of one list entry', () => {
  const st = run('https://example.com/', [
    'https://stats.g.doubleclick.net/j/collect', 'https://googleads.g.doubleclick.net/pagead', 'https://ad.doubleclick.net/x',
    'https://www.google-analytics.com/g/collect', 'https://www.google-analytics.com/g/collect'
  ]);
  const trackers = A.trackersOf(st);
  assert.strictEqual(trackers.length, 2);
  assert.strictEqual(trackers.find(t => t.domain === 'doubleclick.net').hosts.length, 3);
  assert.strictEqual(trackers.find(t => t.domain === 'google-analytics.com').requests, 2);
});

// ---------- grades on sample request sets ----------
const CLEAN = run('https://blog.example.org/post', [
  'https://blog.example.org/style.css', 'https://cdn.jsdelivr.net/npm/x.js', 'https://fonts.gstatic.com/s/inter.woff2'
]);
const LIGHT = run('https://shop.example.com/', [
  'https://www.googletagmanager.com/gtag/js?id=G-1', 'https://www.google-analytics.com/g/collect',
  'https://cdn.shopify.com/s/x.js'
]);
const MEDIUM = run('https://store.example.com/', [
  'https://connect.facebook.net/en_US/fbevents.js', ['https://www.facebook.com/tr?id=1', 'image'],
  'https://www.googletagmanager.com/gtag/js', 'https://static.hotjar.com/c/hotjar.js',
  'https://cdn.jsdelivr.net/x.js'
]);
const HEAVY = run('https://news.example.co.uk/story', [
  'https://securepubads.g.doubleclick.net/tag/js/gpt.js', 'https://pagead2.googlesyndication.com/x',
  'https://c.amazon-adsystem.com/aax2/apstag.js', 'https://ib.adnxs.com/ut/v3', 'https://bidder.criteo.com/cdb',
  'https://cdn.taboola.com/libtrc/x.js', 'https://widgets.outbrain.com/outbrain.js', 'https://match.adsrvr.org/track',
  'https://fastlane.rubiconproject.com/a', 'https://hbopenbid.pubmatic.com/x', 'https://sb.scorecardresearch.com/b',
  'https://connect.facebook.net/signals', 'https://analytics.tiktok.com/i18n/pixel/events.js',
  'https://www.clarity.ms/tag/x', 'https://fpnpmcdn.net.fpjs.io/agent', 'https://pixel.unknown-adnet.io/p',
  'https://img.news.example.co.uk/hero.jpg'
]);

function gradeOf(st, extras) {
  return A.summarize(st, extras && extras.cookies ? extras.cookies : null).grade;
}

test('sample: clean blog -> A', () => {
  const g = gradeOf(CLEAN);
  assert.strictEqual(g.grade, 'A', JSON.stringify(g));
  assert.strictEqual(A.summarize(CLEAN).stats.trackers, 0);
});
test('sample: GA + GTM shop -> A (minor analytics only)', () => {
  const g = gradeOf(LIGHT);
  assert.strictEqual(g.grade, 'A', JSON.stringify(g));
  assert.ok(g.score < 100);
});
test('sample: Meta pixel + GTM + Hotjar -> B', () => {
  const g = gradeOf(MEDIUM);
  assert.strictEqual(g.grade, 'B', JSON.stringify(g));
});
test('sample: ad-heavy news site -> F', () => {
  const r = A.summarize(HEAVY);
  assert.strictEqual(r.grade.grade, 'F', JSON.stringify(r.grade));
  assert.ok(r.stats.trackers >= 14, 'trackers ' + r.stats.trackers);
  assert.ok(r.companies.find(c => c.company === 'Google'));
  assert.ok(r.companies.find(c => c.company === 'TikTok / ByteDance'));
  assert.ok(r.categories.find(c => c.id === 'fingerprinting'));
  assert.ok(r.categories.find(c => c.id === 'unknown').domains[0].suspected);
  assert.strictEqual(r.page.site, 'example.co.uk');
});
test('fingerprinting signals lower the grade', () => {
  const st = run('https://quiet.example.com/', []);
  assert.strictEqual(gradeOf(st).grade, 'A');
  A.recordFingerprint(st, [
    { kind: 'canvas', detail: 'toDataURL on 220x30 canvas, after drawing text (high confidence)', source: 'https://cdn.fp-vendor.io/fp.js?x=1', count: 2 },
    { kind: 'webgl', detail: 'getParameter(UNMASKED_RENDERER_WEBGL)', source: 'https://cdn.fp-vendor.io/fp.js', count: 1 },
    { kind: 'audio', detail: 'new OfflineAudioContext()', source: '', count: 1 },
    { kind: 'bogus', detail: 'ignored', count: 99 }
  ], 0);
  const r = A.summarize(st);
  assert.strictEqual(r.stats.fingerprintKinds, 3);
  assert.strictEqual(r.fingerprint.signals.find(s => s.kind === 'canvas').calls, 2);
  assert.strictEqual(r.fingerprint.details[0].thirdPartySource, true);
  assert.ok(['C', 'D'].includes(r.grade.grade), JSON.stringify(r.grade));
});
test('DOM: insecure password + third-party form posting', () => {
  const st = run('http://login.example.com/', []);
  A.recordDom(st, {
    url: 'http://login.example.com/', protocol: 'http:', iframeCount: 3,
    iframeSrcs: ['https://www.youtube.com/embed/x', 'http://login.example.com/frame', 'https://ads.adnet.example/x'],
    forms: [{ action: 'https://collect.other-site.com/submit', method: 'POST', hasPassword: true },
            { action: 'http://login.example.com/search', method: 'get', hasPassword: false }],
    passwordFields: 1
  });
  assert.strictEqual(st.dom.insecurePassword, true);
  assert.strictEqual(st.dom.thirdPartyForms.length, 1);
  assert.strictEqual(st.dom.thirdPartyForms[0].method, 'post');
  assert.strictEqual(st.dom.thirdPartyIframes, 2);
  const g = gradeOf(st);
  assert.ok(g.penalties.some(p => /HTTP/.test(p.reason)));
  assert.ok(g.penalties.some(p => /passwords to a third party/.test(p.reason)));
  assert.ok(['D', 'F'].includes(g.grade), 'grade ' + g.grade + ' score ' + g.score);
  assert.ok(g.score <= 59, 'HTTP password cap not applied: ' + g.score);
});

// ---------- cookies ----------
test('cookie summary: party split, flags, SameSite, longest expiry, no values', () => {
  const now = 1_800_000_000;
  const cookies = [
    { name: 'sid', value: 'SECRET', domain: 'www.example.com', secure: true, httpOnly: true, sameSite: 'lax', session: true },
    { name: '_ga', value: 'SECRET', domain: '.example.com', secure: false, httpOnly: false, sameSite: 'unspecified', session: false, expirationDate: now + 400 * 86400 },
    { name: 'IDE', value: 'SECRET', domain: '.doubleclick.net', secure: true, httpOnly: true, sameSite: 'no_restriction', session: false, expirationDate: now + 390 * 86400 },
    { name: 'fr', value: 'SECRET', domain: '.facebook.com', secure: true, httpOnly: true, sameSite: 'no_restriction', session: false, expirationDate: now + 90 * 86400 },
    { name: 'pref', value: 'SECRET', domain: 'www.example.com', secure: true, httpOnly: false, sameSite: 'strict', session: false, expirationDate: now + 10 * 86400 }
  ];
  const c = A.summarizeCookies(cookies, 'example.com', now);
  assert.strictEqual(c.total, 5);
  assert.strictEqual(c.firstParty, 3);
  assert.strictEqual(c.thirdParty, 2);
  assert.strictEqual(c.secure, 4);
  assert.strictEqual(c.httpOnly, 3);
  assert.deepStrictEqual(c.sameSite, { strict: 1, lax: 1, none: 2, unspecified: 1 });
  assert.strictEqual(c.session, 1);
  assert.strictEqual(c.longLived, 2);
  assert.strictEqual(c.longest.name, '_ga');
  assert.strictEqual(c.longest.days, 400);
  assert.ok(!JSON.stringify(c).includes('SECRET'), 'cookie values must never be in the summary');
  const g = A.summarize(run('https://www.example.com/', []), c).grade;
  assert.ok(g.penalties.some(p => /third-party cookie/.test(p.reason)));
});

// ---------- report shape ----------
test('report is JSON-serialisable and has expected sections', () => {
  const r = A.summarize(HEAVY, A.summarizeCookies([], HEAVY.pageSite));
  const back = JSON.parse(JSON.stringify(r));
  for (const k of ['page', 'grade', 'requests', 'stats', 'trackers', 'companies', 'categories', 'fingerprint', 'cookies']) {
    assert.ok(k in back, 'missing ' + k);
  }
  assert.ok(/^[ABCDF]$/.test(back.grade.grade));
});
test('grade boundaries and clamping', () => {
  assert.deepStrictEqual(A.computeGrade({}).grade, 'A');
  assert.strictEqual(A.computeGrade({}).score, 100);
  const worst = A.computeGrade({
    trackers: Array.from({ length: 50 }, () => ({ category: 'advertising' })),
    suspected: 20, unknownThirdParty: 50, companies: 30,
    fingerprint: { canvas: 1, webgl: 1, audio: 1, plugins: 1 },
    dom: { thirdPartyForms: 3, insecurePassword: true, thirdPartyIframes: 9 },
    cookies: { thirdParty: 100, longLived: 50 }
  });
  assert.strictEqual(worst.score, 0);
  assert.strictEqual(worst.grade, 'F');
});

// ---------- sample output ----------
console.log('\n  sample grades:');
for (const [name, st] of [['clean blog', CLEAN], ['GA shop', LIGHT], ['pixel+hotjar store', MEDIUM], ['ad-heavy news', HEAVY]]) {
  const r = A.summarize(st);
  console.log(`    ${name.padEnd(20)} ${r.grade.grade}  ${String(r.grade.score).padStart(3)}/100  ` +
    `${r.stats.thirdPartyDomains} 3P domains, ${r.stats.trackers} trackers, ${r.stats.companies} companies`);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
