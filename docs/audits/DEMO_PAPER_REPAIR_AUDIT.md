# OX ALPHA renewed audit — isolated paper replay repair

## Boundary before edits

Current fixed repair branch: `arena/a3c9e72d-shelrickteck-analysis`; source HEAD `2ff75c7`. Prior dirty work/packages backed up in `.arena/demo-paper-repair-before/` with hashes and binary patch before this increment. This is the existing dedicated Arena branch; no branch creation/switch is allowed for this session. No private owner database, credential or Windows terminal was modified.

Read-only GitHub main audit now reports `65ec531c1ffb9f99d50449c30f74ad3821ff323e` (latest commit adds `Ox_Alpha_Local_Cloudflare_Consistency_Audit.md`). Main CI run `47793817564` succeeded for that SHA, **not** the dirty repair branch. No current open GitHub PR for this branch was returned; Arena session status remains pr_open. Any new PR must use this same branch and include its cumulative verified repairs, not silently discard prior work.

Presence-only checks: no configured Deriv app/token, local API token override or Cloudflare deployment token in this shell, and no `server/data` owner runtime. Locally generated API tokens remain available per process but are not printed. A Linux sandbox cannot inspect a private Windows MT5 terminal. External provider/broker/Cloudflare hosts are outside the shell outbound allowlist; credentials alone would not establish acceptance here. Never request passwords in chat.

## Source findings and root causes

| Area | Evidence / verified result | Disposition |
|---|---|---|
| Release / broker execution | Canonical ANALYSIS_ONLY policies and unregistered production loop adapters intentionally deny DEMO/REAL. | Keep policies unchanged. No flag-only activation. |
| MT5 AUTH -6 / Exness logout | Typed bridge errors and strict terminal/account/server/mode checks exist; owner runtime is absent. | Actual owner cause unknown. Do not clear identity binding or retry login/order as a diagnosis. |
| Deriv authorization | Prior increment repaired rejected-auth false-positive, early reads, fallback and secret-bearing log/relay defects. | Retain regressions. Current source still accepts arbitrary custom account WS origins and never increments `reconnects`. Repair these source defects without sending credentials or enabling DEMO. |
| Scanner / analyzer | Existing durable scanner, SSE/SQLite history, M1/M5/M15/H1/H4/D1 closed bars, main analytical MTF engine and many indicators already exist. | Reuse. Do not create another scanner or claim six independent scans are MTF execution confirmation. Missing data remains WAIT. |
| Paper workflow | `scripts/lib/mt5-paper-simulation.mjs` is deliberately CLI-only, fixture-only and volatile; `sniperloop.js` is a tested transport-neutral coordinator. | Add a separate authenticated durable **synthetic PAPER REPLAY** adapter/service around the existing coordinator, not a broker or a second execution coordinator. No arbitrary fixture/identity/endpoint input. |
| Risk | Protected canonical entry 0.25%, daily 1%, minRR2 and one exposure. | Preserve. New paper adapter uses those limits, bounded single-cycle per confirmation, freshness/cost/spread/SL and exposure checks. |
| STOP / restart | Existing backend durable STOP is independent of release/connection. Restart must not clear it. | Paper reads the global STOP and maintains its own durable halt; no reset route. Boot does not replay incomplete runs. |
| UI | Existing Sniper command centre already consolidates chart, scanner, indicators/history/diagnostics in navy/gold. | Add an honest paper review/results panel with presets and risk evidence. Full twelve-section navigation redesign remains separate, not a completed claim. |
| Local update | Prior verified ReadAllBytes-on-live-SQLite defect fixed; automatic task is source/configuration, not owner-PC installation. | Retain. One-time Windows installation and stopped-services maintenance acceptance remain required. |
| Cloudflare | Read-only Worker/static runtime cannot host Windows MT5 or the Node SQLite scanner. Existing staging workflow deploys main only; environment token inventory returned 403 previously. | Do not dispatch old main and call it branch staging. Attempt branch verification/PR; staging publication blocked absent approved matching-code deployment credentials/workflow. |
| Render | Blueprint uses sleeping ephemeral free host and ambiguous trading comment. | No always-on durability assertion. Disable implicit autodeploy in blueprint, pin reproducible install and clarify read-only credentials; no hosting purchase. |

## Paper scope / truthful activation

This increment's safe executable feature is **fixed synthetic replay**, not live-price paper trading, MT5 DEMO, Deriv DEMO, account discovery or profitability evidence. The identity is a reserved PAPER namespace with no broker transport, credential or endpoint setter. Broker DEMO remains OFF. REAL remains independently OFF. The UI must never show `DEMO EXECUTION: ON` from replay success.

Review/confirm challenges are short-lived, single-use and owner-bound; each confirmed run is limited to one synthetic entry/close cycle. The existing coordinator invokes independent checks before every virtual mutation. Durable intent/snapshot journaling precedes virtual sends, SQLite history/audit persists runs, cross-process ownership is exclusive, request IDs prevent replay, startup interrupts pending runs rather than resubmitting, and failed writes stop the simulation. Synthetic quote prices/times/outcomes must be labeled scripted, never published as provider data or actual trades. Targets $2/$3/$4/$5/$10/custom are trigger presets, not a guarantee or forced scripted profit amount.

## Acceptance plan

1. Reproduce/repair endpoint trust and reconnect telemetry in isolated WS tests.
2. Add/test paper storage, authorization, strict input/account isolation, risk/STOP/idempotency/restart and write-before-send behavior, with no financial transport imports.
3. Integrate authenticated API plus responsive paper UI; deny unknown fields/REAL credentials/production endpoints and unsupported runtimes.
4. Run existing/new Node, Python, API/auth, browser, production-package, build/Worker dry-run and policy/parity regressions; preserve failures and exact limitations.
5. Publish only this fixed repair branch and create a PR with rollback/evidence if GitHub permissions permit. No merge or automatic execution activation.
6. Staging/owner-Windows/dedicated broker DEMO remains NOT_ACCEPTED unless actually tested; report exact blockers rather than promote synthetic evidence.

No existing runtime migration is planned: new private paper database/journals only, transactional schema version with rejection of newer/invalid schemas. Back up owner private data consistently before any owner installation; code rollback preserves all newer databases, journals, binding and STOP.
