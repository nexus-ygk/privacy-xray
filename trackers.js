/*
 * Privacy X-Ray — built-in tracker list and domain classifier.
 * by w8eyzzz (github.com/nexus-ygk) · MIT
 *
 * Pure data + pure functions. No network access, no remote lists.
 * Works in the extension service worker (self.PXTrackers) and in Node (module.exports) for tests.
 */
(function (root) {
  'use strict';

  const CATEGORIES = {
    advertising:    { id: 'advertising',    label: 'Advertising',     weight: 6,  tracker: true },
    analytics:      { id: 'analytics',      label: 'Analytics',       weight: 3,  tracker: true },
    social:         { id: 'social',         label: 'Social',          weight: 4,  tracker: true },
    fingerprinting: { id: 'fingerprinting', label: 'Fingerprinting',  weight: 10, tracker: true },
    session_replay: { id: 'session_replay', label: 'Session replay',  weight: 10, tracker: true },
    cdn:            { id: 'cdn',            label: 'CDN / other',     weight: 0,  tracker: false },
    unknown:        { id: 'unknown',        label: 'Unclassified',    weight: 0,  tracker: false }
  };

  // Order used when displaying groups.
  const CATEGORY_ORDER = ['fingerprinting', 'session_replay', 'advertising', 'social', 'analytics', 'cdn', 'unknown'];

  // [domain, category, company]. A domain matches itself and every subdomain.
  // The most specific entry wins (e.g. snap.licdn.com before licdn.com).
  const LIST = [
    // ---- Advertising ----
    ['doubleclick.net', 'advertising', 'Google'],
    ['googlesyndication.com', 'advertising', 'Google'],
    ['googleadservices.com', 'advertising', 'Google'],
    ['googletagservices.com', 'advertising', 'Google'],
    ['adservice.google.com', 'advertising', 'Google'],
    ['2mdn.net', 'advertising', 'Google'],
    ['admob.com', 'advertising', 'Google'],
    ['connect.facebook.net', 'advertising', 'Meta'],
    ['bat.bing.com', 'advertising', 'Microsoft'],
    ['adnxs.com', 'advertising', 'Microsoft'],
    ['adnxs-simple.com', 'advertising', 'Microsoft'],
    ['px.ads.linkedin.com', 'advertising', 'Microsoft'],
    ['ads.linkedin.com', 'advertising', 'Microsoft'],
    ['snap.licdn.com', 'advertising', 'Microsoft'],
    ['amazon-adsystem.com', 'advertising', 'Amazon'],
    ['assoc-amazon.com', 'advertising', 'Amazon'],
    ['serving-sys.com', 'advertising', 'Amazon'],
    ['analytics.tiktok.com', 'advertising', 'TikTok / ByteDance'],
    ['ads.tiktok.com', 'advertising', 'TikTok / ByteDance'],
    ['business-api.tiktok.com', 'advertising', 'TikTok / ByteDance'],
    ['ads-twitter.com', 'advertising', 'X Corp'],
    ['ads-api.twitter.com', 'advertising', 'X Corp'],
    ['tr.snapchat.com', 'advertising', 'Snap'],
    ['sc-static.net', 'advertising', 'Snap'],
    ['ct.pinterest.com', 'advertising', 'Pinterest'],
    ['alb.reddit.com', 'advertising', 'Reddit'],
    ['q.quora.com', 'advertising', 'Quora'],
    ['an.yandex.ru', 'advertising', 'Yandex'],
    ['criteo.com', 'advertising', 'Criteo'],
    ['criteo.net', 'advertising', 'Criteo'],
    ['taboola.com', 'advertising', 'Taboola'],
    ['outbrain.com', 'advertising', 'Outbrain'],
    ['zemanta.com', 'advertising', 'Outbrain'],
    ['adsrvr.org', 'advertising', 'The Trade Desk'],
    ['rubiconproject.com', 'advertising', 'Magnite'],
    ['spotxchange.com', 'advertising', 'Magnite'],
    ['pubmatic.com', 'advertising', 'PubMatic'],
    ['openx.net', 'advertising', 'OpenX'],
    ['casalemedia.com', 'advertising', 'Index Exchange'],
    ['indexww.com', 'advertising', 'Index Exchange'],
    ['advertising.com', 'advertising', 'Yahoo'],
    ['ads.yahoo.com', 'advertising', 'Yahoo'],
    ['adform.net', 'advertising', 'Adform'],
    ['smartadserver.com', 'advertising', 'Equativ'],
    ['media.net', 'advertising', 'Media.net'],
    ['mathtag.com', 'advertising', 'MediaMath'],
    ['bidswitch.net', 'advertising', 'IPONWEB'],
    ['sharethrough.com', 'advertising', 'Sharethrough'],
    ['teads.tv', 'advertising', 'Teads'],
    ['3lift.com', 'advertising', 'TripleLift'],
    ['yieldmo.com', 'advertising', 'Yieldmo'],
    ['contextweb.com', 'advertising', 'PulsePoint'],
    ['tremorhub.com', 'advertising', 'Nexxen'],
    ['unrulymedia.com', 'advertising', 'Nexxen'],
    ['lijit.com', 'advertising', 'Sovrn'],
    ['gumgum.com', 'advertising', 'GumGum'],
    ['moatads.com', 'advertising', 'Oracle'],
    ['bluekai.com', 'advertising', 'Oracle'],
    ['krxd.net', 'advertising', 'Salesforce'],
    ['demdex.net', 'advertising', 'Adobe'],
    ['everesttech.net', 'advertising', 'Adobe'],
    ['mgid.com', 'advertising', 'MGID'],
    ['revcontent.com', 'advertising', 'Revcontent'],
    ['popads.net', 'advertising', 'PopAds'],
    ['adroll.com', 'advertising', 'AdRoll'],
    ['quantserve.com', 'advertising', 'Quantcast'],
    ['quantcount.com', 'advertising', 'Quantcast'],
    ['liadm.com', 'advertising', 'LiveIntent'],
    ['rlcdn.com', 'advertising', 'LiveRamp'],
    ['id5-sync.com', 'advertising', 'ID5'],
    ['tapad.com', 'advertising', 'Experian'],
    ['eyeota.net', 'advertising', 'Dun & Bradstreet'],
    ['exelator.com', 'advertising', 'Nielsen'],
    ['flashtalking.com', 'advertising', 'Mediaocean'],
    ['doubleverify.com', 'advertising', 'DoubleVerify'],
    ['adsafeprotected.com', 'advertising', 'Integral Ad Science'],
    ['hsadspixel.net', 'advertising', 'HubSpot'],

    // ---- Analytics ----
    ['google-analytics.com', 'analytics', 'Google'],
    ['googletagmanager.com', 'analytics', 'Google'],
    ['analytics.google.com', 'analytics', 'Google'],
    ['scorecardresearch.com', 'analytics', 'Comscore'],
    ['omtrdc.net', 'analytics', 'Adobe'],
    ['2o7.net', 'analytics', 'Adobe'],
    ['adobedtm.com', 'analytics', 'Adobe'],
    ['munchkin.marketo.net', 'analytics', 'Adobe'],
    ['segment.com', 'analytics', 'Twilio'],
    ['segment.io', 'analytics', 'Twilio'],
    ['mixpanel.com', 'analytics', 'Mixpanel'],
    ['mxpnl.com', 'analytics', 'Mixpanel'],
    ['amplitude.com', 'analytics', 'Amplitude'],
    ['heapanalytics.com', 'analytics', 'Heap'],
    ['heap.io', 'analytics', 'Heap'],
    ['chartbeat.com', 'analytics', 'Chartbeat'],
    ['chartbeat.net', 'analytics', 'Chartbeat'],
    ['nr-data.net', 'analytics', 'New Relic'],
    ['js-agent.newrelic.com', 'analytics', 'New Relic'],
    ['parsely.com', 'analytics', 'Parse.ly'],
    ['parse.ly', 'analytics', 'Parse.ly'],
    ['statcounter.com', 'analytics', 'StatCounter'],
    ['optimizely.com', 'analytics', 'Optimizely'],
    ['branch.io', 'analytics', 'Branch'],
    ['app.link', 'analytics', 'Branch'],
    ['appsflyer.com', 'analytics', 'AppsFlyer'],
    ['adjust.com', 'analytics', 'Adjust'],
    ['kochava.com', 'analytics', 'Kochava'],
    ['hs-analytics.net', 'analytics', 'HubSpot'],
    ['hs-scripts.com', 'analytics', 'HubSpot'],
    ['pardot.com', 'analytics', 'Salesforce'],
    ['getclicky.com', 'analytics', 'Clicky'],
    ['mc.yandex.ru', 'analytics', 'Yandex'],
    ['hm.baidu.com', 'analytics', 'Baidu'],
    ['cloudflareinsights.com', 'analytics', 'Cloudflare'],
    ['plausible.io', 'analytics', 'Plausible'],
    ['posthog.com', 'analytics', 'PostHog'],
    ['sentry.io', 'analytics', 'Sentry'],
    ['browser-intake-datadoghq.com', 'analytics', 'Datadog'],
    ['datadoghq-browser-agent.com', 'analytics', 'Datadog'],
    ['bugsnag.com', 'analytics', 'SmartBear'],
    ['kissmetrics.io', 'analytics', 'Kissmetrics'],
    ['woopra.com', 'analytics', 'Woopra'],
    ['matomo.cloud', 'analytics', 'Matomo'],
    ['pingdom.net', 'analytics', 'SolarWinds'],
    ['vercel-insights.com', 'analytics', 'Vercel'],
    ['analytics.twitter.com', 'analytics', 'X Corp'],
    ['analytics.yahoo.com', 'analytics', 'Yahoo'],
    ['tealiumiq.com', 'analytics', 'Tealium'],
    ['tiqcdn.com', 'analytics', 'Tealium'],
    ['ensighten.com', 'analytics', 'Ensighten'],
    ['imrworldwide.com', 'analytics', 'Nielsen'],

    // ---- Social ----
    ['facebook.com', 'social', 'Meta'],
    ['facebook.net', 'social', 'Meta'],
    ['fbcdn.net', 'social', 'Meta'],
    ['instagram.com', 'social', 'Meta'],
    ['twitter.com', 'social', 'X Corp'],
    ['x.com', 'social', 'X Corp'],
    ['twimg.com', 'social', 'X Corp'],
    ['linkedin.com', 'social', 'Microsoft'],
    ['licdn.com', 'social', 'Microsoft'],
    ['pinterest.com', 'social', 'Pinterest'],
    ['pinimg.com', 'social', 'Pinterest'],
    ['sharethis.com', 'social', 'ShareThis'],
    ['addthis.com', 'social', 'Oracle'],
    ['disqus.com', 'social', 'Disqus'],
    ['disquscdn.com', 'social', 'Disqus'],
    ['tiktok.com', 'social', 'TikTok / ByteDance'],
    ['tiktokcdn.com', 'social', 'TikTok / ByteDance'],
    ['youtube.com', 'social', 'Google'],
    ['youtube-nocookie.com', 'social', 'Google'],
    ['vk.com', 'social', 'VK'],
    ['reddit.com', 'social', 'Reddit'],
    ['redditstatic.com', 'social', 'Reddit'],
    ['snapchat.com', 'social', 'Snap'],

    // ---- Fingerprinting / device identification ----
    ['fingerprintjs.com', 'fingerprinting', 'FingerprintJS'],
    ['fpjs.io', 'fingerprinting', 'FingerprintJS'],
    ['fpcdn.io', 'fingerprinting', 'FingerprintJS'],
    ['fpapi.io', 'fingerprinting', 'FingerprintJS'],
    ['iovation.com', 'fingerprinting', 'TransUnion'],
    ['iesnare.com', 'fingerprinting', 'TransUnion'],
    ['online-metrix.net', 'fingerprinting', 'LexisNexis Risk'],
    ['threatmetrix.com', 'fingerprinting', 'LexisNexis Risk'],
    ['perimeterx.net', 'fingerprinting', 'HUMAN'],
    ['px-cdn.net', 'fingerprinting', 'HUMAN'],
    ['px-cloud.net', 'fingerprinting', 'HUMAN'],
    ['siftscience.com', 'fingerprinting', 'Sift'],
    ['sift.com', 'fingerprinting', 'Sift'],
    ['forter.com', 'fingerprinting', 'Forter'],
    ['kount.net', 'fingerprinting', 'Equifax (Kount)'],
    ['datadome.co', 'fingerprinting', 'DataDome'],
    ['seon.io', 'fingerprinting', 'SEON'],
    ['castle.io', 'fingerprinting', 'Castle'],
    ['arkoselabs.com', 'fingerprinting', 'Arkose Labs'],
    ['sardine.ai', 'fingerprinting', 'Sardine'],
    ['nudatasecurity.com', 'fingerprinting', 'Mastercard'],
    ['maxmind.com', 'fingerprinting', 'MaxMind'],

    // ---- Session replay ----
    ['hotjar.com', 'session_replay', 'Contentsquare (Hotjar)'],
    ['hotjar.io', 'session_replay', 'Contentsquare (Hotjar)'],
    ['contentsquare.net', 'session_replay', 'Contentsquare'],
    ['contentsquare.com', 'session_replay', 'Contentsquare'],
    ['clicktale.net', 'session_replay', 'Contentsquare'],
    ['fullstory.com', 'session_replay', 'FullStory'],
    ['mouseflow.com', 'session_replay', 'Mouseflow'],
    ['clarity.ms', 'session_replay', 'Microsoft'],
    ['logrocket.io', 'session_replay', 'LogRocket'],
    ['lr-ingest.io', 'session_replay', 'LogRocket'],
    ['smartlook.com', 'session_replay', 'Smartlook (Cisco)'],
    ['inspectlet.com', 'session_replay', 'Inspectlet'],
    ['luckyorange.com', 'session_replay', 'Lucky Orange'],
    ['luckyorange.net', 'session_replay', 'Lucky Orange'],
    ['quantummetric.com', 'session_replay', 'Quantum Metric'],
    ['decibelinsight.net', 'session_replay', 'Medallia'],
    ['sessioncam.com', 'session_replay', 'Glassbox'],
    ['glassboxdigital.io', 'session_replay', 'Glassbox'],
    ['crazyegg.com', 'session_replay', 'Crazy Egg'],

    // ---- CDN / other (known third parties, not counted as trackers) ----
    ['gstatic.com', 'cdn', 'Google'],
    ['googleapis.com', 'cdn', 'Google'],
    ['googleusercontent.com', 'cdn', 'Google'],
    ['ytimg.com', 'cdn', 'Google'],
    ['recaptcha.net', 'cdn', 'Google'],
    ['cloudflare.com', 'cdn', 'Cloudflare'],
    ['jsdelivr.net', 'cdn', 'jsDelivr'],
    ['unpkg.com', 'cdn', 'unpkg'],
    ['akamaihd.net', 'cdn', 'Akamai'],
    ['akamaized.net', 'cdn', 'Akamai'],
    ['fastly.net', 'cdn', 'Fastly'],
    ['cloudfront.net', 'cdn', 'Amazon'],
    ['amazonaws.com', 'cdn', 'Amazon'],
    ['azureedge.net', 'cdn', 'Microsoft'],
    ['bootstrapcdn.com', 'cdn', 'BootstrapCDN'],
    ['jquery.com', 'cdn', 'OpenJS Foundation'],
    ['typekit.net', 'cdn', 'Adobe'],
    ['fontawesome.com', 'cdn', 'Fonticons'],
    ['stripe.com', 'cdn', 'Stripe'],
    ['paypal.com', 'cdn', 'PayPal'],
    ['shopify.com', 'cdn', 'Shopify'],
    ['hcaptcha.com', 'cdn', 'hCaptcha'],
    ['vimeocdn.com', 'cdn', 'Vimeo'],
    ['intercom.io', 'cdn', 'Intercom'],
    ['zendesk.com', 'cdn', 'Zendesk']
  ];

  const MAP = Object.create(null);
  for (const [domain, category, company] of LIST) MAP[domain] = { category, company };

  // Two-label public suffixes (and a few private hosting suffixes) so that
  // "news.bbc.co.uk" -> "bbc.co.uk" and "a.github.io" stays its own site.
  // Intentionally small; not the full Public Suffix List.
  const MULTI_SUFFIX = new Set([
    'co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'me.uk', 'net.uk', 'ltd.uk', 'plc.uk',
    'com.au', 'net.au', 'org.au', 'edu.au', 'gov.au',
    'co.nz', 'org.nz', 'co.jp', 'ne.jp', 'or.jp', 'ac.jp', 'co.kr', 'or.kr',
    'com.br', 'net.br', 'org.br', 'com.mx', 'org.mx', 'com.ar', 'com.co', 'com.pe',
    'co.in', 'net.in', 'org.in', 'com.cn', 'net.cn', 'org.cn', 'com.tw', 'com.hk',
    'com.sg', 'com.my', 'com.ph', 'co.id', 'co.th', 'com.vn', 'com.tr', 'co.za',
    'co.il', 'com.ua', 'com.pl', 'com.es', 'com.pt', 'co.at', 'com.eg', 'com.sa',
    'github.io', 'gitlab.io', 'herokuapp.com', 'vercel.app', 'netlify.app', 'pages.dev',
    'workers.dev', 'web.app', 'firebaseapp.com', 'appspot.com', 'blogspot.com',
    'azurewebsites.net', 'cloudfront.net', 'glitch.me', 'onrender.com', 'fly.dev'
  ]);

  const SUSPECT_RE = /(^|[.\-])(ads?|adserver|adsrv|adtech|track|tracker|tracking|trk|pixel|analytics|metrics|telemetry|beacons?|stats|collect|collector)([.\-0-9]|$)/;

  function normalizeHost(host) {
    if (!host) return '';
    host = String(host).trim().toLowerCase();
    if (host.endsWith('.')) host = host.slice(0, -1);
    if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1);
    return host;
  }

  function isIp(host) {
    return /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':');
  }

  /** eTLD+1 approximation: "a.b.example.co.uk" -> "example.co.uk". */
  function registrableDomain(host) {
    host = normalizeHost(host);
    if (!host) return '';
    if (isIp(host) || !host.includes('.')) return host;
    const labels = host.split('.');
    if (labels.length <= 2) return host;
    const last2 = labels.slice(-2).join('.');
    if (MULTI_SUFFIX.has(last2)) return labels.slice(-3).join('.');
    return last2;
  }

  function isThirdParty(host, pageHost) {
    const a = registrableDomain(host);
    const b = registrableDomain(pageHost);
    if (!a || !b) return false;
    return a !== b;
  }

  /** Classify a hostname against the built-in list. Most specific match wins. */
  function classifyHost(host) {
    host = normalizeHost(host);
    const labels = host ? host.split('.') : [];
    for (let i = 0; i < labels.length; i++) {
      const candidate = labels.slice(i).join('.');
      const hit = MAP[candidate];
      if (hit) {
        const cat = CATEGORIES[hit.category];
        return {
          host,
          matched: candidate,
          category: hit.category,
          categoryLabel: cat.label,
          company: hit.company,
          tracker: cat.tracker,
          suspected: false
        };
      }
    }
    return {
      host,
      matched: null,
      category: 'unknown',
      categoryLabel: CATEGORIES.unknown.label,
      company: null,
      tracker: false,
      suspected: SUSPECT_RE.test(host)
    };
  }

  const api = {
    CATEGORIES,
    CATEGORY_ORDER,
    LIST,
    listSize: LIST.length,
    trackerListSize: LIST.filter(([, c]) => CATEGORIES[c].tracker).length,
    normalizeHost,
    registrableDomain,
    isThirdParty,
    classifyHost
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PXTrackers = api;
})(typeof self !== 'undefined' ? self : this);
