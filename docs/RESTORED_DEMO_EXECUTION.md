> **Superseded release scope:** The current system-wide repair is ANALYSIS ONLY. DEMO and REAL execution, pending-order mutations and position closures are unavailable. The historical protected-engine design below is retained for regression context, not authorization or current installation guidance. See `MASTER_REPAIR_VERIFICATION.md`. Restart does not clear a durable STOP.

# Protected DEMO execution behind the restored interface

## Scope

The owner selected the attachment-matching `c35c8ba6dc2f3dbcb040282bbd74b80f9342ef76` interface, then explicitly authorized DEMO execution/status repair without replacing that layout. This update retains the restored workspace and adds small DEMO action/evidence/ticket controls in its existing Sniper card. It is no longer an exact eight-file attachment rollback.

- **REAL stays read-only**, independently guarded at the MT5 execution boundary and existing Deriv execution boundaries.
- The legacy analysis timer and client-authored automatic entry/close paths remain locked. Turning on analysis never places an order.
- Protected execution is local authenticated MT5 DEMO only, through a persistent WebSocket. HTTP fallback, hosted mode and Deriv are not supported execution paths for this coordinator.
- Arm is ephemeral (up to 30 minutes), account/server-bound and tied to the socket. Reload/disconnect requires fresh authorization. Arming does not send an order.
- Each entry requires **Review DEMO setup**, a fresh backend-approved preview, and **Execute approved DEMO** with a distinct confirmation. The browser submits an opaque intent, not an executable signal or risk override. No automatic retry/reconnect/replay after submission.
- Broker SL/TP remain attached. Optional net targets authorize only a specifically selected, broker-acknowledged owned DEMO ticket, not arbitrary/manual positions. Disabling its switch revokes its target; it does not close the position. Editing an amount does not silently amend an existing target: disable, then explicitly reauthorize it.
- The restored rule panel controls analysis scope and sizing. Execution uses independent protected backend limits and mandatory trusted-news verification; browser settings cannot relax those guards.

## Local Windows handoff

1. Inspect positions and history in MT5. Back up the existing installation and keep credentials, environment files, server data, private journals and terminal configuration private.
2. Stop old AURUM API and bridge windows. Extract the **entire matching update package** into the intended installation without replacing private data. Do not combine a new frontend with the old bridge/API. The main-branch updater does not install this unmerged branch.
3. Privately configure an entitled Trading Economics calendar API key, shared HMAC news-signing key and verified USD round-trip fees per lot (zero only when genuinely verified). The optional Windows helper stores provider/signing keys using current-user DPAPI outside the repository:
   ```powershell
   .\scripts\start-demo-sniper.ps1 -Configure
   # Subsequent launches:
   .\scripts\start-demo-sniper.ps1
   ```
   This launches the existing local stack with matching process configuration. It never changes MT5 permissions or places an order. If script execution is restricted, have the owner/admin review and run it under the local security policy; do not disable system security globally. Do not enter secrets in chat or commit them.
4. Open `http://127.0.0.1:8788/app`, authenticate **DEMO**, and refresh account/permissions. Check matching `/build.json` metadata. Connected is not armed. Missing evidence stays visibly blocked.
5. Select a market in the restored chart/alert controls and save sizing/scope. Review the backend result. `NEWS_*`, no confirmed setup, excessive spread, stale quote, insufficient margin, unverifiable costs, minimum-volume/risk conflicts or uncertain prior orders are valid rejections—not locks to remove.
6. Only if you independently choose to test: explicitly arm DEMO, review, inspect the preview and confirm one entry. Check the broker deal/ticket and history. No order was executed by the sandbox as proof of this step.
7. For a net target, refresh owned DEMO positions, select the acknowledged ticket, set the amount and separately confirm its target. The backend watches about every two seconds while the authenticated socket/arm remain valid. Targets are estimates, not guaranteed final proceeds; fresh news/cost checks can block a close, and SL/TP may close first. Inspect final deals before claiming realized net profit.

### STOP and uncertain outcomes

STOP invalidates browser authorization and requests both bridge emergency halt and API killswitch. A network failure can prevent delivery and cannot recall a request already sent to the broker: inspect MT5 directly. No forced liquidation occurs. The bridge halt cannot be cleared by an arm toggle or request flag.

After resolving outcomes, explicitly restart **both** local processes. The browser's **Acknowledge owner restart** action verifies fresh DEMO evidence, a non-halted bridge and a non-killed API before clearing only the local indicator. It never clears a backend stop, arms execution, authorizes a target or sends an order. Re-arming and per-entry confirmations remain separate. An environment-seeded API killswitch must be handled privately by the owner; it is not bypassed here.

Timeouts, disconnects, partial or mismatched acknowledgements must not be treated as successful fills. The durable private execution journal prevents replay across restarts/processes; preserve it and any lock file. Review backend history and broker deals before further action; never delete the journal or clear an uncertainty latch simply to retry.

## Verification boundaries

Automated tests use mocks and local-only network guards. They cover fresh/stale identity, REAL rejection, authorization/STOP races, news signing/coverage/freshness, broker/risk/fee validation, durable deduplication, unknown outcomes, owned-ticket targets and target revocation. Separate adapter tests exercise the actual restored HTML controls and main-file adapter.

The owner-only Windows integration tests are opt-in and skipped here; a skip is **not broker acceptance**. This sandbox cannot prove Windows startup/DPAPI, an actual MT5 login, provider entitlement/completeness, broker fills or realized returns. No remote-PC modification, main merge or staging/production deployment is included.

## Connection screenshot follow-up

The reported screenshots show an older Sniper card without the repaired review/execute/history controls, conflicting broker/Sniper status, and a later REAL-mode sign-in with generic bridge-down advice. They do not reveal the underlying MT5 error or prove which folder owns port 8788.

The connection follow-up removes keyword-based error replacement (e.g. `blocked`, `closed`, `timeout`), preserves typed backend codes/stages, distinguishes submitted-login uncertainty from transport failure and requires a real health `pong`. Sign-in now exposes the page build and a **Check local connection (no login)** button. This button sends health pings only, never filled-in credentials, broker login or orders. Health success does not authenticate MT5 or authorize Sniper. REAL verification remains read-only; DEMO must match the terminal's actual DEMO account.

Use the downloaded repair ZIP explicitly, not the default main-branch updater. `START_HERE_LOCAL_PACKAGE.txt` includes PowerShell commands selecting the local ZIP via `AURUM_UPDATE_ZIP_URL`, an explicit existing installation target, a dry-run, and installation without automatic restart. Preserve the owner's data/journal and verify `/build.json` against the ZIP manifest after starting the intended installation. Do not clear all site data, kill unrelated processes or change terminal permissions to mask the problem. A hard refresh does not replace an old process running from a different folder.

If owner-PC connection still fails, the next needed evidence is only the build ID and reviewed exact error code/message. Never request or publish account credentials or unredacted screenshots. Actual Windows connectivity remains unverified in this sandbox.
