# Local document navigation rejection — focused repair

## Observation and diagnosis

The owner reported `{"error":"untrusted_host_or_origin"}` after being directed to localhost build information. That response is emitted by `bridge/mt5_bridge.py` before route handling for an untrusted Host, Origin, or `Sec-Fetch-Site: cross-site`. It does not establish which check failed on the owner's PC or what build is installed.

A reproducible cause is clicking a localhost link in an external chat: a browser can send cross-site **top-level navigation** metadata, without Origin. The previous blanket check rejected this together with cross-site API calls. Typing the full localhost URL directly into Chrome's address bar is the immediate non-mutating diagnostic workaround; it does not require weakening browser security or bridge configuration.

## Source repair (not yet installed/published)

`bridge/mt5_bridge.py` permits the cross-site navigation exception only when **all** conditions hold:

- GET method; no Origin header and no Upgrade header.
- Both peer and Host are loopback.
- Fetch mode `navigate`, destination `document`.
- Path exactly `/app`, `/app/`, `/index.html`, or `/build.json` (query stripped for routing).

Other API/config/command/recovery/worker paths, frames, fetch subresources, explicit untrusted/opaque Origins and WebSocket upgrades remain denied. The exception does not grant CORS, authentication, broker identity, session authority or execution permission. Multiple Host/Origin headers are now rejected to avoid ambiguous routing/security interpretation.

Changed source: `bridge/mt5_bridge.py`. Tests: two added cases with multiple public-route/denied-route and header subcases in `tests/test_mt5_bridge_page.py`. Both canonical ZIPs had their bridge source member refreshed; no frontend rebuild or new UI build ID was needed. Existing dashboard build remains `b0f9f60c9484d`; that ID alone does not attest bridge Python source parity.

## Evidence

- First targeted run: 16 tests, one failure for a duplicate Host header. The test helper emitted a default trusted Host followed by a supplied untrusted Host; this exposed ambiguous-header acceptance. The handler was tightened to reject duplicates, not the test weakened. Log retained: `/tmp/local-navigation-regression.log`.
- Final full Python run: **228 tests, successful with 2 skips** (226 passed). `/tmp/local-navigation-python-final.log`. Fake MT5 and loopback HTTP only, no broker actions.
- Targeted Node PWA/local-security/release-policy tests: **17 passed**. `/tmp/local-navigation-node-final.log`.
- Both package parity checks and `git diff --check`: passed.
- No full Node rebuild/verify repeated for this Python-only change; no broker, owner Windows, merge or deployment acceptance claimed.

The patch is preserved with the local automatic-scanner review checkpoint. It has not been pushed, merged, deployed or installed on the owner's PC in this step. No tokens, origin allowlists, trading permissions, STOP state or private runtime were changed. No instruction to disable security, set permissive LAN access or terminate unknown processes is required.
