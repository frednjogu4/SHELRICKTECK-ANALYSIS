# LIVE MT5 `IDENTITY_BOUND`: same-identity diagnostic (25 Dec 2026)

**What the owner saw:** DEMO connects. LIVE Connect returns `IDENTITY_BOUND`. The read-only *Inspect bound identity* panel shows a LIVE binding whose masked account and server look identical to the LIVE details that were entered.

**Scope:** read-only investigation plus instrumentation. The binding rule, STOP, release policy and execution locks are unchanged. Nothing restarts, rebinds, clears identity, changes the terminal login or retries credentials. Automatic entries, automatic closures and live trading stay off.

## 1. What the code proves

- A bridge process takes **one** identity: the first successful Connect sets the account and server (`_LOCKED_LOGIN` / `_LOCKED_SERVER`, `bridge/mt5_bridge.py`). That identity lasts until the process ends. A browser disconnect does not release it.
- `IDENTITY_BOUND` has exactly **two** emitters, both in `_handle_login`:
  - `pre_attach`: the terminal is not attached yet.
  - `pre_login`: inside `_LOGIN_LOCK`, before `mt5.login`.
  - Both refuse only when `bound_login != entered_login` or `bound_server.casefold() != entered_server.strip().casefold()`.
- No other component emits it:
  - `bridge/auto_bridge.py` is a Flask HTTP service on 127.0.0.1:8787. It has no WebSocket and no login. It cannot answer Connect.
  - `server/` and the Worker never produce it.
  - The frontend never maps another code or a transport failure to it. `responseError` copies the bridge's own code.
- Before this change, the account/server "matches" in a refused reply were **recomputed afterwards**, in a second lock acquisition, from `msg`. They were not taken from the check that refused the request.
- With the same payload, one process cannot produce `IDENTITY_BOUND` together with *account match YES* and *server match YES*. Within one bridge lifetime, a DEMO account and a different LIVE account can also never both connect.

**What this means for the owner's report:** "DEMO connects" + "LIVE refused" + "inspection shows LIVE bound and matching" cannot all be true of one bridge process and one payload. At least one of the following holds:

| # | Cause | How it fits |
|---|-------|-------------|
| A | **Connect and the inspection reached different bridge processes.** Examples: two installation folders; an old bridge still owning 8787 or 8788; Connect fell back to the `localhost` twin or to HTTP. | The bridge that answered Connect was bound to DEMO, so DEMO connects and LIVE is refused. The inspected bridge is bound to LIVE. |
| B | **Same port, different bridge lifetimes.** The bridge was restarted (for example by the updater) between the two observations. | The binding seen later is not the binding that refused the earlier Connect. |
| C | **The entered LIVE identity differs invisibly.** The copied server carries a zero-width, BOM, non-breaking or look-alike hyphen. Or the account shares the same last four digits but is a different number. | The masked inspection (`••••1234 · server`) cannot show either difference. |

## 2. What was added (the verified repair)

1. **Same-request evidence.** `_identity_check()` reads the binding once, under the lock, and both the decision and the evidence come from that single read. A refusal carries, in `diagnostics.binding`:
   - the check site;
   - account match and server match;
   - whether the server matched exactly;
   - masked bound and entered accounts, plus a `same_last4_different_account` flag;
   - the entered server with hidden characters escaped (`\u200b`), plus character counts;
   - the app's `request_id` and the bridge PID.

   The message now says which part differed. The same snapshot is kept as `last_identity_rejection` for later inspection.
2. **Process identity** in every diagnostics reply (`diagnostics.process`):
   - PID and start time;
   - bridge bundle;
   - running app build, and the build now on disk;
   - bridge source fingerprint at start, and now;
   - `stale` and `stale_reasons`;
   - masked installation label and configured terminal label.

   `diagnostics.terminal_identity` adds:
   - the attached terminal versus the configured one;
   - a masked snapshot of the authenticated account and whether it matches the binding.
3. **Connect ↔ inspection comparison.** Connect sends a random `request_id` and remembers which process answered, in memory only. *Inspect bound identity* then prints:
   - `Last Connect reached the same bridge process: SAME / DIFFERENT / UNKNOWN`;
   - whether the last refusal recorded by this process is your Connect;
   - `Stale bridge: YES/NO`. A build that predates this diagnostic counts as stale.
4. **Hidden-character servers are named, not bound.** A server with any non-printable-ASCII character is refused at validation as `SERVER_INVALID_CHARACTERS`. This happens before any binding check or MT5 call, and the escaped text is shown. Exness server names are plain ASCII, so DEMO and correct LIVE servers are unaffected.
5. **`bridge/INSPECT_BRIDGES.bat` (read-only).** It lists:
   - every `mt5_bridge.py`, `auto_bridge.py` and `server.js` process, with its PID and start time;
   - the owners of ports 8788, 8787 and 4100, and whether 8787 and 8788 share one process;
   - the running build and `restartRequired` from `/build.json`;
   - every installation folder with its bundle and build, and which one is running;
   - every open `terminal64.exe`.

   It prints only folder names and the same 12-character installation labels the app shows. It never prints full paths, account numbers, tokens or passwords, and it never stops or starts anything.

## 3. What to do on the PC (owner-run, nothing automatic)

1. Update with `UPDATE_LOCAL_APP.bat`. Open `http://127.0.0.1:8788/app`.
2. Run `bridge\INSPECT_BRIDGES.bat`. Note the bridge PIDs and installation labels.
3. Press LIVE Connect once. Read the error's *Same-request identity check* and *Bridge process* lines.
4. Press **Inspect bound identity**. Read *same bridge process* and *Stale bridge*.

| What you see | Cause | Owner action |
|---|---|---|
| `same bridge process: DIFFERENT`, or two `mt5_bridge.py` in INSPECT_BRIDGES | A | Check positions in MT5. Close the extra bridge window that is not the newest installation, then start the intended installation's `START_ALL_LOCAL.bat`. |
| `Stale bridge: YES` | A/B (old build) | Same as above. Keep only the updated installation running. |
| `Account matches: NO` with `same last four digits` | C | Retype every digit of the LIVE login from the Exness Personal Area. |
| `Server matches: NO` or `SERVER_INVALID_CHARACTERS` | C | Delete the server field. Type it by hand exactly as MT5 shows it. |
| `Account matches: NO`, different last four digits, SAME process | This bridge is bound to another account (for example DEMO first in this lifetime) | Inspect existing positions, disconnect all app clients, then restart the one bridge yourself to change identity. Not automatic. |
| `INCONSISTENT` | A rejection with YES/YES can only come from another process or build | Treat it as cause A. |

## 4. Tests

- `tests/test_mt5_identity_bound_diagnostic.py` (11 tests, Python, fake MT5):
  - same account and exact server pass;
  - a different account is rejected at both sites with same-request evidence;
  - a different server is rejected;
  - same last four digits are named;
  - a rejection never reports YES/YES (property test);
  - hidden or look-alike server characters are named, with no MT5 call;
  - diagnostics and Connect identify the same process (PID, start time, installation, source, build);
  - a stale bridge build is detectable (app build or source replaced on disk);
  - configured terminal identity is masked;
  - DEMO configuration is unchanged;
  - invalid request ids are replaced.
- `tests/platform/mt5-identity-bound-diagnostic.test.mjs` (8 tests, Node):
  - sanitisers drop full accounts and paths;
  - SAME / DIFFERENT / UNKNOWN process comparison;
  - stale detection;
  - evidence formatting, including INCONSISTENT;
  - the Connect error shows the evidence;
  - one login per Connect with a request id, and no replay;
  - the inspector's same-process verdict;
  - `INSPECT_BRIDGES` is read-only.
- The existing `test_mt5_auth_service.py`, the identity-inspection, connection-error, binding, auth-connect and Exness-mode suites all pass unchanged.

**Not verifiable in the sandbox:** this sandbox has no Windows, MT5 or real LIVE account. The cause on the owner's PC is decided by one LIVE Connect plus one inspection with this build (section 3).
