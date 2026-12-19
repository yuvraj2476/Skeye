# Skeye technical notes

Skeye is a Chrome Manifest V3 extension. It can change selected values a page reads, but it cannot make the browser anonymous or replace the browser's networking stack.

## Protection modes

| Mode | What it changes |
| --- | --- |
| Compatibility | Canvas and audio readbacks. |
| Balanced | Adds WebGL, hardware and battery readings, screen-area and window metrics, and some font handling. Browser and OS persona is optional. |
| Strict | Adds more fixed values for language, timezone, display, client hints and network information. The automatic persona reports Firefox on Linux. Some sites may behave differently. |
| Off | No page protection or header overrides for that site. The browser-wide WebRTC policy still follows the global mode. |

The most specific site rule wins. Document requests use the destination hostname; other network requests use the initiating document's hostname. The WebRTC policy follows the default mode, not individual site rules.

The browser engine, page-layout font measurements, viewport, worker contexts, public IP, TLS/HTTP fingerprints, OffscreenCanvas and WebGPU are not fully masked. A page can detect some modifications, and changing a reported browser identity does not change the browser itself. The lab reports observed differences, not an anonymity or uniqueness score.

## How it works

- `extension/background.js` registers protection scripts at `document_start`, updates header rules, and manages settings, session state, and activity counters.
- `extension/inject.js` modifies selected browser API readings in the page's main world. A session key and top-level origin keep covered noise stable for repeated readings while allowing it to vary across sites or sessions.
- `extension/bridge.js` relays API-use counters back to the extension. `extension/fp.js` collects and compares browser signals.
- `extension/dashboard.js` runs the local lab through an extension frame and manages site rules and reports. The lab changes its inputs without changing live tabs or making requests to other sites.

Skeye needs broad host access to run the protection code before site scripts and to scan the active page on demand. `storage` keeps settings and reports locally and the session key in memory. `scripting` registers scripts and runs the live scan. The request-rule permission applies the header settings; `privacy` configures Chrome's WebRTC policy.

## Browser tests

The unpacked extension has no runtime dependencies. To run the Chromium suite in PowerShell, install the test dependency outside the repository:

```powershell
$testTools = Join-Path $env:TEMP 'skeye-browser-test'
npm install --prefix $testTools --no-audit --no-fund playwright-core@1.66.1
node "$testTools/node_modules/playwright-core/cli.js" install chromium
node test/e2e.js "$testTools/node_modules/playwright-core"
```

The test uses a temporary browser profile and local test pages. It covers protection modes, iframe consistency, nested rules and headers, key rotation and failure feedback, lab comparisons, and report export. Set `PF_CHROME` to use a different Chromium executable.
