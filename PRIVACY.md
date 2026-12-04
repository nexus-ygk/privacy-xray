# Privacy Policy: Privacy X-Ray

_Last updated: December 2026 · Author: w8eyzzz (github.com/nexus-ygk)_

Privacy X-Ray is built to show you what websites collect. It collects nothing itself.

## What the extension processes

While you browse, and only inside your browser, Privacy X-Ray looks at:

- **Network request URLs** for each tab (to count requests and match hostnames against the built-in tracker list). Request bodies and headers are not read.
- **Cookie metadata** for the current site and the third parties it contacted: name, domain, Secure / HttpOnly / SameSite flags and expiry. Cookie values are not stored or shown.
- **Calls to fingerprinting-prone browser APIs** (canvas, WebGL, audio, plugins), with the URL of the script that made them.
- **Page structure**: number of iframes, where forms submit to, and whether password fields exist. What you type into fields is never read.

## Where it goes

Nowhere. Privacy X-Ray:

- makes **no network requests** of its own,
- has **no analytics, telemetry, ads or remote configuration**,
- loads **no remote code** (all code ships inside the extension package),
- does **not** sell, share or transfer any data.

Per-tab results are kept in `chrome.storage.session`, which lives in memory and is wiped when the tab closes or the browser exits. Nothing is written to disk unless you click **Export report (JSON)**, which saves a file to a location you choose.

## Permissions

See the "Permissions and why each is needed" table in README.md. Every permission is used only for the local analysis described above.

## Contact

Questions or issues: open an issue at https://github.com/nexus-ygk.
