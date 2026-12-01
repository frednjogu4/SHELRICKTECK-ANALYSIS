# Restored interface baseline (historical rollback)

**Current status:** the owner subsequently authorized protected DEMO execution/status repair while retaining this interface and the REAL lock. See `docs/RESTORED_DEMO_EXECUTION.md`. Exact eight-file parity below describes the earlier rollback commit, not the repaired package.

The owner explicitly selected the version matching the attached files, rather than merely undoing the latest Sniper implementation.

Baseline: `c35c8ba6dc2f3dbcb040282bbd74b80f9342ef76`.
All eight supplied source/configuration files match this baseline byte for byte: `index.html`, `LOCAL_HOST_ONLY.txt`, `LOCAL_HOSTING_README.md`, `LOCAL_UPDATE_NOTES.txt`, `package.json`, `package-lock.json`, `START_HERE_LOCAL_PACKAGE.txt`, `vite.config.js`.

The full tracked source tree was restored from that snapshot, removing the newer Sniper coordinator, provider integration, new execution controls and subsequent connection/UI changes. This is an explicit rollback commit on the existing branch, not a reset or history rewrite. The previous implementation remains recoverable in Git history.

Agreed safety exceptions:
- REAL accounts remain read-only. MT5 order/close gates and Deriv buy/sell boundaries reject REAL or unverified account mode. DEMO behavior otherwise comes from the selected snapshot.
- Existing private execution journals remain ignored, excluded from ZIPs and preserved by updaters. No journal, credential, local environment, server data, terminal settings or owner screenshot is intentionally modified by this rollback.

The attached `PACKAGE_MANIFEST.txt` describes a compiled app hash; it is not the application's source. Generated pages/PWA manifests and both update ZIPs are rebuilt together from the restored source instead of mixing the uploaded source with an unrelated old compiled page. Use the final pinned rollback ZIP and inspect `/build.json` after installing.

Windows handoff: back up the installation; inspect existing positions in MT5; stop old AURUM bridge/API windows; extract the entire rollback ZIP to the intended folder while preserving local credentials/configuration/data; run `START_ALL_LOCAL.bat` and refresh `http://127.0.0.1:8788/app`. Keep any private execution journal. The main-branch updater does not fetch an unmerged rollback from this branch.

No owner-PC files or running Windows installation are accessible from this sandbox. Repository restoration/build tests do not prove a genuine broker login. No main merge, stable staging/production deployment, live trade or terminal-permission change is part of this rollback.
