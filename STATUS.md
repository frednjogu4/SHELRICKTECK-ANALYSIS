# STATUS — open release gates (nothing here is claimed complete)

**Overall status: NOT PRODUCTION-VERIFIED.** This file lists every open gate
from phases 3–8 of the remediation ledger previously kept in `AUDIT_REPORT.md`
(now archived at `docs/archive/AUDIT_REPORT.md`, where it records itself as a
historical progress record superseded by the owner-selected November 30
restoration). A gate moves to *Verified* only when its exact verification
command has been run and its output recorded against an exact source commit —
never on the strength of code landing, a dry-run, or a passing local subset.

Owners: **Owner** = repo owner (their machine, credentials, authorizations,
live environments; never paste secrets into chat or source). **Maintainer** =
in-repository engineering work that needs no secrets or live access.

## Phase 3 — routing / degraded UI

| Gate | Status | Owner | Exact verification command |
| --- | --- | --- | --- |
| Local/Worker parity and full gating, with browser evidence | OPEN — UNVERIFIED | Maintainer | `node tests/browser/durable-sniper-acceptance.mjs` (and sibling `tests/browser/*-acceptance.mjs`); `npm run verify:local`; `npm run test:worker` — browser parity/gating evidence itself still pending per ledger |
| API-down degraded-UI behaviour (browser evidence) | OPEN — UNVERIFIED | Maintainer | Browser suite above against a stopped API; no accepted recorded evidence yet |

## Phase 4 — staging

| Gate | Status | Owner | Exact verification command |
| --- | --- | --- | --- |
| Owner deployment authentication configured (no secrets in chat/source) | OPEN | Owner | `npx wrangler login` on the owner's machine, or a scoped `CLOUDFLARE_API_TOKEN` via local process/protected CI environment (see `docs/CLOUDFLARE_SETUP.md`) |
| Explicit owner authorization for a staging deployment | OPEN | Owner | Owner approval recorded for the exact commit (`git rev-parse HEAD`) before deploying |
| Deployed staging evidence: commit, `/build.json`, `/api/health`, asset identity vs the actual staging URL | OPEN — UNVERIFIED | Owner | `npm run cf:deploy:staging`, then `npx wrangler deployments list --config wrangler.jsonc`; fetch `/build.json` + `/api/health` from the real staging URL (never assume a branch preview is staging) |

## Phase 5 — security / data / lifecycle / accessibility

| Gate | Status | Owner | Exact verification command |
| --- | --- | --- | --- |
| Full security audit | OPEN — UNVERIFIED | Maintainer | `npm audit --audit-level=high` (dependency part only); full audit report still to be produced and recorded |
| Data-management documentation (`DATA_MANAGEMENT`) | OPEN — document does not exist yet | Maintainer | Documentation deliverable; `docs/DATA_MANAGEMENT.md` absent as of this ledger |
| Automated backup + **actual restore drill** with recorded evidence | OPEN — UNVERIFIED | Maintainer + Owner (private stores) | `python3 scripts/verified_backup.py` for the backup tooling; the restore drill on real stores is owner-machine work — a SHA inventory alone is not a drill |
| Lifecycle + accessibility audit | OPEN — UNVERIFIED | Maintainer | No accepted command/evidence recorded yet |

## Phase 6 — analytical accuracy / providers

| Gate | Status | Owner | Exact verification command |
| --- | --- | --- | --- |
| Three independent historical comparisons reproduced (README historical figures remain UNVERIFIED) | OPEN — UNVERIFIED | Maintainer | `npm run sniper:backtest` / `npm run backtest:v2` exist as starting points; reproduced evidence against the README historical tables still to be recorded |
| Source/timestamp validation of provider data | OPEN — UNVERIFIED | Maintainer | Provider-backed runs only; sandbox has no provider access |
| Chart browser checks | OPEN — UNVERIFIED | Maintainer | `node tests/browser/paper-replay-acceptance.mjs` and siblings (synthetic/intercepted data must be labelled as such) |
| Actual opt-in live provider run | OPEN — UNVERIFIED | Owner | Owner-machine, explicitly opt-in run only; never use order-related opt-ins as a workaround for the release restriction |

## Phase 7 — unified CI / exact commit

| Gate | Status | Owner | Exact verification command |
| --- | --- | --- | --- |
| Full local checklist wired into CI | OPEN (work landed, gate not passed) | Maintainer | `npm run verify` in CI. Note: the 190-file platform suite is now sharded into 5 parallel CI jobs with a coverage guard (Issue 5, 2026-12-25) — this does not by itself pass the phase gate |
| Exact proposed-commit stamping/attestation (release identity bound to the exact commit) | OPEN — UNVERIFIED | Maintainer + Owner (final environment) | `git rev-parse HEAD` recorded with build/test evidence for that exact commit; source-commit timestamps alone are not attestation |
| Per-environment evidence table (local / Worker / owner PC) | OPEN — does not exist yet | Maintainer + Owner | Deliverable table once the rows above produce evidence |

## Phase 8 — final issue ledger / signoff

| Gate | Status | Owner | Exact verification command |
| --- | --- | --- | --- |
| Complete remaining-issue evidence ledger | OPEN — this file is the ledger; entries stay OPEN until evidenced above | Maintainer | Maintain this file; close a gate only with its command output recorded |
| Final independent verification commands | OPEN — UNVERIFIED | Maintainer | `npm ci && npm run verify && python3 -m unittest discover -s tests -p 'test_*.py' && npm run verify:local && python3 scripts/refresh_local_update_packages.py --check && git diff --check` |
| Production signoff | OPEN — blocked until Phases 3–7 pass | Owner | No command; explicit owner signoff after all gates above are Verified |

## Standing boundaries (unchanged by this ledger)

- Canonical release policy: `ANALYSIS_ONLY`, `executionAvailable: false`
  (`server/lib/release_policy.json`). No gate above authorizes broker
  execution, live trading, or deployment by itself.
- Passing automated checks never certifies live broker, provider, staging,
  or owner-PC acceptance. Each environment needs its own recorded evidence.
- Historical evidence snapshots (including `docs/archive/AUDIT_REPORT.md`)
  are not statements about the current tree.
