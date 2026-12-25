# Sniper Auto DEMO Status Diagnostic — 25 December 2026

Owner screenshot state: **Account DEMO (connected) · Mode Auto DEMO · Auto state OFF ·
Status IDLE · "Automation is switched OFF"**, with the Enable click apparently doing nothing.

**Safety envelope for this task:** analysis-only. No broker execution was activated, no order
was submitted, no broker setting was changed, and no DEMO bridge connection was touched.
The fix changes only *visibility* (what the pane claims and explains) and *transport budgets*
(how long the desk waits for the bridge). The enable flow itself — typed phrase, bridge gates,
confirmations — is byte-for-byte the gated flow that already existed.

---

## 1. Verdict in one paragraph

The screenshot is the bridge **truthfully reporting automation OFF**. Nothing was running, and
the pane said so. What was broken was the *explanation layer*: (1) the pane displayed the
**connected account's** environment as if it were the automation account ("DEMO (connected)")
while the automation had no account bound at all; (2) the Enable button could be **disabled
before any request** (most plausibly because the per-account trading cost is unset — the exact
`FEE_UNCONFIGURED` history recorded in bridge/ownerfees.py and desk test D9) with the reason
hidden in a mouse `title` tooltip, so a click literally did nothing and said nothing;
(3) when a request *was* sent and refused, the refusal appeared only in the Signal card's
status line, far from the button the owner had just pressed; and (4) the bridge frame budget
for `autotrade_*` commands was **8 s on both transports while the desk waited 15 s**, so a
slow-but-valid enable (journal lock + MT5 re-checks) could time out in the transport while the
bridge went on to enable automation — the worst of both messages. The sandbox cannot read the
owner PC's bridge journal, `owner_fees.jsonl`, or live MT5, so *which* gate fired on that PC is
not proven here; the fee gate is the only one that produces exactly this screenshot (greyed
button, no prompt, calm OFF/IDLE pane). The corrected pane now names the blocker inline in
every case, which is what makes the next occurrence self-diagnosing.

## 2. Trace: Auto DEMO button → backend

| Step | Where | Behaviour |
|---|---|---|
| Button | `src/sniperdesk/desk.ts` `autoPane()` | "Enable automatic DEMO execution"; rendered `disabled` when `!canAuto() \|\| busy \|\| feeMissing()` |
| Pre-flight | `enableAuto()` | Needs PC-local app + verified account env; reads `confirm_phrases.demo` **from the bridge snapshot**; exact typed phrase checked locally before anything is sent |
| Command | `autoCmd('enable', {environment, confirmed:true, acknowledge_risk:true, confirm_phrase, origin:'sniper'})` | `st.busy` duplicate guard; 15 s timeout (now 35 s, §5) |
| Transport | `src/main.js` deps → `bridge.autotradeCommand` (`src/bridge.js`) | Frame `autotrade_enable`; auth-required (`bridge/mt5_bridge.py` `_NEED_AUTH`) |
| Bridge gate | `bridge/autotrader.py` `enable()` | Policy/env → local-app peer → confirmed+ack → exact phrase → emergency STOP → auth-test mode → previous uncertain outcome → journal error → already-on → **fee configured** (`FEE_UNCONFIGURED`) → slippage reserve → MT5 manual account gate → MT5 API permission → journal lock |
| Reply | `refuse()` / success snapshot | `{ok:false, code, message + " Automation stays OFF.", snapshot}` or full ON snapshot |
| Desk surface | `replyError()` → `setStatus('BLOCKED', …)`; transport error → `EXECUTION FAILED … state unverified` | Shown in the Signal card status line; `finally` reloads `autotrade('log')`. `loadAuto()` never touches `st.status`, so the refusal was **not** clobbered — it was just in another card |

**Backend rejection vs frontend update failure:** sent requests always surfaced (refusal code in
status line; timeout/error as EXECUTION FAILED + snapshot refresh). The silent paths were the
two that never sent: a *disabled* button (fee/local/identity) and a *successful-looking* pane
whose Account row substituted the connected account for the (absent) automation binding.

**Refresh restore:** `loadAuto()` runs on show, every 10 s in AUTO mode, and after every
command (`finally`). It replaces `st.auto` wholesale from the bridge snapshot, so the pane
restores the backend's actual state — verified in test AD5 in both directions (OFF→ON→OFF).

**Three different "scanners" (not to be conflated):**
1. the durable Node signal worker (`server/lib/snipersignalworker.js`, panel in System Health,
   PR #186) — signals only, `executionEnabled:false`;
2. the in-browser `src/sniperdesk/scanner.ts` — tab-bound, user-started;
3. the **bridge automation thread** (`bridge/autotrader.py`) — the one behind this pane. It is
   the only one that can submit orders, and only when the owner enables it with the typed phrase.

## 3. Stale quotes

`engine.quoteState()` derives LIVE (<15 s, `QUOTE_FRESH_MS`), DELAYED (<5 min), STALE (≥5 min),
UNAVAILABLE (no bid/ask/tick) from the broker tick timestamp; the top bar and scanner card show
it. The bridge snapshot additionally carries `last_tick` and `last_scan.at` (epoch seconds) —
previously unused by the pane. The corrected Market-data row consumes them with the same
thresholds, so a stale bridge tick reads **STALE · bridge tick N ago**, never LIVE.

## 4. Root causes

- **RC1 — connected ≠ bound.** `autoPane()` fell back to the connected account's environment
  when `automation.environment` was null, printing `DEMO (connected)` beside Auto state OFF.
  Connectivity was presented as the automation account.
- **RC2 — silent disabled Enable.** `feeMissing()` (or `!canAuto()`) disabled the button with
  the reason only in `title="Set the trading cost below first"` — invisible on touch, invisible
  to keyboard/screen-reader users, and absent entirely for the non-fee blockers.
- **RC3 — refusal shown in the wrong card.** Send-and-refuse worked, but the message landed in
  the Signal card (`data-sdk="statusDetail"`), while the AUTO pane calmly repeated IDLE/OFF.
- **RC4 — transport budget mismatch.** `frame()` (WS timer) and `httpFrame()` (AbortSignal)
  gave every non-`sniper_`/`login` frame 8 s, including mutating `autotrade_enable/disable/
  settings`; the desk waited 15 s. Slow valid enables could be reported as failures.
- **RC5 — one ambiguous Status word.** `autoStatus()` correctly returns IDLE when
  `automation.on === false`, but IDLE alone doesn't say *which* of account/scanner/data/
  signals/execution is in what state. (Engine semantics unchanged; the pane now explains.)

## 5. Fixes (this change)

**`src/sniperdesk/desk.ts`**
- New five-fact block (`data-sdk="autoDims"`) at the top of the AUTO pane, each row derived
  only from the bridge snapshot / verified account / selected quote:
  1. **Broker account** — CONNECTED + env + masked number + verification age, or NOT CONNECTED /
     identity UNVERIFIED.
  2. **Bridge scanner** — `RUNNING` **only** when `snapshot.automation.on === true`
     (bridge-confirmed ON/PAUSED/BLOCKED/HALTED_DAILY, with last-scan age); otherwise
     `NOT RUNNING — automation is OFF in the bridge`.
  3. **Market data** — LIVE/DELAYED/STALE from `last_tick` when the bridge reports one, else
     the selected-market quote state, else UNAVAILABLE. Age always printed.
  4. **Signal generation** — `ACTIVE` only while bridge-confirmed ON (with last-scan age, market
     count, last-scan-failed error, or explicit `NO SCAN FOR …` warning past 10 min); else
     `INACTIVE`.
  5. **Execution** — AVAILABLE—ON / AVAILABLE—OFF / BLOCKED—trading cost not set /
     UNAVAILABLE with the specific reason (not PC-local, not connected, identity unverified).
- Account row renamed **Automation account**; when unbound it reads `none — automation OFF`.
  The connected account now appears only in row 1, under its own name.
- `st.autoNotice`: every `autoCmd` refusal/timeout, every `enableAuto` early exit, and every
  `saveFee` failure is echoed in the pane itself (`data-sdk="autoNotice"`, `role="alert"`),
  cleared on success. The Signal-card status line is unchanged.
- `autoBlockReason()` (`data-sdk="autoBlock"`): when Enable renders disabled, the exact
  blocker(s) are printed under the buttons — no tooltip archaeology.
- `autoCmd` budget 15 s → 35 s for mutating stages; `enableAuto()` gained the same `st.busy`
  re-entry guard `autoCmd` already had (double-click = one bridge request, test AD4).

**`src/bridge.js`**
- `bridgeFrameTimeoutMs(type)`: `login` 20 s (unchanged), `sniper_*` **and mutating
  `autotrade_enable/disable/settings` 30 s**, everything else 8 s (unchanged). Both the WS
  pending-timer and the HTTP AbortSignal call it. No retries added; an actual timeout still
  surfaces as "outcome unverified" and the desk refreshes the snapshot.

**No Python changes.** `bridge/autotrader.py`'s snapshot already exposed `state`, `reason`,
`on`, `environment`, `last_tick`, `last_scan`; the journal/`refuse()` codes were already
correct. No execution behaviour, gate, or phrase changed anywhere.

## 6. Tests

| Suite | Result |
|---|---|
| `tests/platform/sniper-desk.test.mjs` | **36/36** (5 new: AD1 five facts while OFF — no RUNNING claim; AD2 fee-blocked Enable names its blocker inline and sends nothing; AD3 bridge refusal `FEE_UNCONFIGURED` echoed in pane with code, exactly one request; AD4 double-click = one request; AD5 ON snapshot RUNNING/ACTIVE/LIVE, DELAYED tick + NO SCAN FOR warning, STALE tick, Refresh restores OFF) |
| `tests/platform/bridge-autotrade-timeout.test.mjs` | **2/2 new** (helper budgets per type; both transports call it) |
| `tests/platform/pc-bridge-attach.test.mjs` | auth-budgets pin updated equivalently (helper preserves login/sniper_/default budgets bit-for-bit, adds autotrade mutating) — passes; the file's Python-suite test remains a pre-existing baseline failure |
| Neighbouring suites (autotrade-panel, broker-session-resilience, local-manual-ui, mt5-auth-service, mt5-demo-loss-override, mt5-identity-inspection, mt5-ticket-sizing, order-management-client, sniper-profit-target, sniper-durable-stream, sniper-dashboard, sniper-entry-acceptance) | **106/106** |
| `tsc -p tsconfig.json` | clean |
| `npm run build` | OK |
| Smoke (`tests/smoke.mjs`) | **387/387 PASS** |
| Full platform suite | 2054 tests, 2044 pass, **7 fail — all pre-existing** (see §7) |

Two pins were updated *because they asserted the defects*: D11 asserted the conflated
`AccountDEMO (connected)` label (the RC1 defect itself), and pc-bridge-attach asserted the
literal inline timeout ternary (now the shared helper with identical login/sniper_/default
budgets). Both carry explanatory comments; no assertion was weakened.

## 7. Pre-existing platform failures (not this change)

Full platform run: november30-rollback ×2, pc-bridge-attach Python tests,
supported-architecture README, proscalper-engine indicators ×2
(`atr[2] ≈ 4/3` assertion). The indicators pair was **proven pre-existing this session** by
stashing all source changes and re-running (identical failures on the clean tree); the others
match the established baseline from PRs #183/#184/#186 and touch no file modified here.
(Indicators passing in earlier sessions but failing now is worth a separate look — likely
fixture/environment drift; deliberately out of scope for this diagnostic, and no test was
weakened to hide it.)

## 8. Recommended staging checks (owner PC)

1. Update via the normal verified path; do **not** restart MT5. Existing DEMO bridge
   connection is untouched by this change.
2. Open Sniper desk → Execution → **Auto DEMO**. With automation OFF you should now read:
   Broker account `CONNECTED DEMO …`, Bridge scanner `NOT RUNNING`, Signal generation
   `INACTIVE`, Execution `AVAILABLE — OFF` — or, if the trading cost is unset,
   `BLOCKED — trading cost not set` plus the inline "Enable is blocked: …" line. That line is
   the answer to the original screenshot: set the cost (typed `SET FEE <value>`; enter `0`
   only if the account type is verified commission-free) and Enable unlocks.
3. If Enable is pressed and refused, the pane now shows the bridge code. Map it with
   `bridge/autotrade_journal.jsonl` (event + reason) and check `owner_fees.jsonl` exists for
   the bound account. Codes this pane can now surface verbatim include `FEE_UNCONFIGURED`,
   `ACCOUNT_REJECTED`, `MT5_API_PERMISSION_UNVERIFIED`, `LOCAL_APP_REQUIRED`,
   `CONFIRM_PHRASE_REQUIRED`, `JOURNAL_BUSY`.
4. Turn automation ON only via the existing typed-phrase flow when ready. Healthy ON reads:
   scanner `RUNNING (bridge-confirmed ON …)`, Market data LIVE/DELAYED with a fresh tick age,
   Signal `ACTIVE · last scan …`. `STALE` tick or `NO SCAN FOR …` while ON means check the
   bridge/MT5 connection before trusting anything — the pane will say so rather than show green.
5. Sanity-check the durable Node scanner separately in System Health (PR #186 panel); it is a
   different service from this pane and remains signals-only.

## 9. Limitations

- Sandbox egress cannot reach the owner PC: no live MT5, journal, or `owner_fees.jsonl` was
  inspected, and no screenshot was available as an image — the trace uses the owner-enumerated
  values and the code paths above. Which bridge gate fired on that PC remains **unproven**;
  RC2+fee is the only path matching the observed silence exactly.
- The five-fact block reflects the last successful `autotrade('log')` snapshot (10 s refresh
  in AUTO mode). If the bridge is unreachable, the pane falls back to its existing
  "Automation status: …" + Refresh state rather than inventing values.
- Market-data freshness for the *universe* the bridge scans is represented by its own
  `last_tick`; per-symbol quote age remains visible in the scanner card/top bar as before.
