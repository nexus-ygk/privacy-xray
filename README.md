# Privacy X-Ray

**See what a page is doing behind your back.**
A Manifest V3 extension for Chrome and Brave by **w8eyzzz** ([github.com/nexus-ygk](https://github.com/nexus-ygk)).

Privacy X-Ray watches the page you're on and shows you, in one dark popup, who it talks to, which trackers it loads, which companies get your data, what cookies are stored, and whether it tries to fingerprint your device. Everything runs locally. No data is sent anywhere, there is no remote code, and nothing is blocked or modified.

## Features

- **Privacy grade A–F** for the current tab, with a "Why this grade" breakdown listing every penalty.
- **Request counter**: total, first-party and third-party requests per tab (via `chrome.webRequest`, observe only).
- **Third-party domains grouped by category**: Advertising, Analytics, Social, Fingerprinting, Session replay, CDN / other, and Unclassified, with request counts. Unlisted domains with tracker-like names (`pixel.`, `metrics.`, `track.`…) are flagged.
- **Trackers by company**: Google, Meta, Microsoft, Amazon, TikTok / ByteDance, X, Adobe, Oracle and more, from a built-in list of 218 domains (193 trackers).
- **Cookies** via `chrome.cookies`: count, first-party vs third-party, Secure / HttpOnly, SameSite breakdown (Strict / Lax / None / unset), session vs persistent, cookies lasting over a year, and the longest expiry. Cookie **values are never read into the report**.
- **Fingerprinting detection** (page-world hook):
  - Canvas: `toDataURL`, `toBlob`, `getImageData`, `convertToBlob` (flagged high-confidence when text was drawn first)
  - WebGL: `WEBGL_debug_renderer_info`, `UNMASKED_VENDOR_WEBGL` / `UNMASKED_RENDERER_WEBGL`
  - Audio: `OfflineAudioContext`, `createDynamicsCompressor`, `getChannelData` after offline rendering, `getFloatFrequencyData`
  - Plugins: `navigator.plugins` / `navigator.mimeTypes` reads and enumeration
  - Each signal shows which script called it, and whether that script is third-party.
- **Page structure**: iframes (and third-party iframes), forms posting to third-party domains, password fields, and password fields on plain HTTP.
- **Badge** shows the number of distinct trackers on the tab.
- **Export report (JSON)** saves the full report to a file on your machine.

## Install (Load unpacked)

1. Download and unzip `privacy-xray.zip`.
2. Open `chrome://extensions` (Brave: `brave://extensions`).
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and select the `privacy-xray` folder.
5. Pin Privacy X-Ray, open any website, and click the icon. Tabs that were already open before install: reload them for a full scan.

Requires Chrome / Brave 110 or newer.

## How the grade works

The score starts at 100 and loses capped points for what was observed:

| Signal | Penalty |
|---|---|
| Fingerprinting / session-replay tracker | 10 each |
| Advertising tracker | 6 each |
| Social tracker | 4 each |
| Analytics tracker | 3 each |
| (all trackers combined) | capped at 55 |
| Unlisted tracker-like domain | 2 each (max 8) |
| Other third-party domain | 0.5 each (max 8) |
| Data shared with 5+ / 10+ tracking companies | 5 / 8 |
| Canvas / Audio / WebGL / Plugin fingerprinting | 12 / 12 / 8 / 4, +6 when 3+ combined (max 35) |
| Password field on HTTP | 25, and the grade can't be better than D |
| Login form sending passwords to a third party | 10 each (max 15) |
| Other form posting to a third party | 5 each (max 10) |
| Third-party iframes | 1 each (max 5) |
| Third-party cookies | 0.5 each (max 10) |
| Cookies lasting over a year | 0.5 each (max 5) |

**A** ≥ 90 · **B** ≥ 75 · **C** ≥ 60 · **D** ≥ 45 · **F** below 45.

## Permissions and why each is needed

| Permission | Why |
|---|---|
| `webRequest` | Observe (never block or modify) the requests each tab makes so they can be counted and classified. No `webRequestBlocking`, no request bodies, no headers. |
| `cookies` | Read cookie **metadata** (domain, flags, SameSite, expiry) for the current site and the third parties it contacted, to build the cookie breakdown. Values are not included in the report. |
| `storage` | Keep per-tab results in `chrome.storage.session` (memory only, cleared when the browser closes) so they survive the service worker going idle. |
| `tabs` | Know which tab is active, read its URL and title for the report, and clean up state when a tab closes. |
| `scripting` | Register the small page-world fingerprinting detector (`inject.js`) to run at `document_start`, before the page's own scripts. |
| `host_permissions: <all_urls>` | Needed for `webRequest` and `cookies` to see every site, and for the content scripts to run on the pages you visit. |

## Privacy

Everything stays on your device. Privacy X-Ray makes **no network requests**, has no analytics, no remote configuration and no remote code. The tracker list is built into `trackers.js`. Data is held in session memory only and disappears when the tab or browser closes. The JSON export is created in the popup and saved only where you choose. See [PRIVACY.md](PRIVACY.md).

## Limitations

- **Domain list, not a full blocklist.** 218 hand-picked domains. Unknown trackers show up as "Unclassified" (flagged when the name looks tracker-like). First-party tracking (e.g. analytics proxied through the site's own domain, CNAME cloaking) can't be told apart from normal first-party traffic.
- **Simplified site detection.** First vs third party uses a compact public-suffix approximation, not the full Public Suffix List, so rare suffixes may be grouped wrongly.
- **Requests blocked by Brave Shields or other blockers** may never reach `webRequest`, so on Brave you mostly see what got through. That's working as intended, but the grade then reflects the protected page.
- **Fingerprinting detection is heuristic.** Legitimate canvas or audio apps (image editors, games, music players) also trigger signals. The hook can't see workers, and a determined script can detect or bypass it. Pages can also see that the APIs are wrapped, and can see the relay messages between the hook and the extension.
- **Cookies** listed for third parties are the ones in your browser's cookie jar for domains seen on the page, which may have been set on other sites. Partitioned (CHIPS) cookies are included where the browser supports it (Chrome 119+).
- **Only from install/reload.** Pages loaded before install, the Chrome Web Store, `chrome://` pages and other extensions can't be analyzed. Single-page apps keep counting across in-app navigation until a full reload.
- Requests from service workers and prefetches that aren't tied to a tab aren't counted.

## Development

Plain JavaScript, no build step, no dependencies.

```
node tests.js        # classifier, analysis, cookie summary and grade tests
```

Files: `manifest.json`, `background.js` (service worker), `trackers.js` (list + classifier), `analysis.js` (per-tab analysis + grade), `content.js` (relay + DOM scan), `inject.js` (page-world fingerprint hook), `popup.html/css/js`, icons, `tests.js`.

## License

MIT © 2026 w8eyzzz. See [LICENSE](LICENSE).
