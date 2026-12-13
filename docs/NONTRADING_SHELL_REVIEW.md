# Render audit & isolated non-trading shell — review package

**Decision: LOCAL VERIFICATION ONLY. Not deployed.** Work remains on `arena/a3c9e72d-shelrickteck-analysis`, with existing HEAD `91ce012e921c64ad4a025771f1ccc9c0058cf017`. No shell commit, push, merge, real migration, cloud project creation, Render setting change or deployment was performed. The approval covered local implementation and isolated tests only.

Existing target: Render service `srv-dcctfdui0phs7389fat0`, `https://shelrickteck-analysis.onrender.com`, intended release branch `main`. This session did not authenticate to Render; its connector was unsupported and the public health fetch returned no usable HTTP result. **LIVE/DOWN, deployed SHA, actual environment, service settings, health configuration and runtime logs remain UNKNOWN.** A local pass or Railway/Cloudflare check is not Render evidence.

## 1. Observed causes and limits

| Observed source/configuration issue | Consequence / resolution |
| --- | --- |
| Ordinary `npm start` selects `scripts/start.mjs`, which selects `scripts/start-hybrid.mjs` on Render. That launcher statically imports the read-only market worker. | Read-only financial monitoring is still outside the requested administration-only scope. Added a separate, explicit `build:shell` / `start:shell` path; did NOT change local/trading startup defaults. The existing service would need an authorized start-command change. |
| Existing hybrid serves the full trading frontend and market adapters. Hiding UI buttons does not remove APIs or bundled modules. | The new shell has its own UI, server, output directory and dependency graph. No proxy, legacy SPA fallback, WebSocket endpoint, broker module, financial-order route or market-data adapter is mounted. |
| Existing dirty `render.yaml` prepares a staging web service, analysis worker and PostgreSQL resource. | Applying it is not a fix for the approved existing-service, no-new-project task. It is preserved. `render.shell.yaml` is a **review template**, not an applied Blueprint or instruction to create a service. |
| Historical local-server binding/health problems were addressed in the separate unpushed port hotfix. | They explain historical source risks, **not a proven diagnosis of the currently inaccessible Render deployment**. The new shell binds the assigned port publicly before readiness checks and exits on configuration/schema failures or port collisions. |
| Existing monitoring schemas contain market/financial tables; no approved target/grants/backup evidence exists for them. | Added new namespace-only SQL **plans**, never applied to any owner/managed database. No startup migration or memory/SQLite fallback. |
| Existing workflows verify/deploy broader trading/Cloudflare code, not this isolated shell. Historical broad test runs have known failures. | Workflows remain unchanged. Shell checks were run locally; they are not an all-project green release or a deploy authorization. Wire reviewed shell checks into protected release gates only in a separately approved publication step. |

Missing environment settings, provider registration, incompatible schemas or an incorrect dashboard command are **possible blockers to verify**, not observed remote root causes. No claim is made about Render account plans, prices or current Blueprint API validity.

## 2. Implementation and scope

New source:
- `server/shell/security.js`: opaque session IDs, hashing/HMAC CSRF, context-bound AES-GCM token storage, strict host cookie parsing, safe error codes.
- `server/shell/config.js`: production-only, public assigned-port binding, exact HTTPS origin, hosted Auth URL, publishable/anon-only Auth key, distinct strong session keys, mandatory verified PostgreSQL TLS, no debug/inspector mode.
- `server/shell/identity.js`: isolated server-side Auth REST login/user verification/refresh; logout is provider-local scope, not global sign-out of other applications. No provider tokens are returned to the browser.
- `server/shell/store.js`: parameterized PostgreSQL operations for memberships, profiles, preferences, sessions, rate limits and ordinary audit; authorization rechecked in mutations; readiness checks columns, role/privileges, namespace version and forced profile/preference RLS.
- `server/shell/app.js`: explicit route/file allowlists, same-origin and CSRF protections, security headers, request-size bounds, redacted errors, no trading imports.
- `server/shell/server.js`, `entry.js`: early `0.0.0.0` bind, readiness barrier, bounded shutdown/pool cleanup, no fallback.
- `server/shell/migrations/001_application.sql`, `002_runtime_role.sql`: unexecuted schema and restricted-role proposals, fail on namespace/role collision. No destructive DDL/DML, broad historical migration reuse or automatic grants/bootstrap.
- `src/shell/{index.html,style.css,app.js}`: standalone responsive navy/gold account/admin interface; profile, saved preferences, current status, admin memberships and recent ordinary audit. No third-party frames/fonts/assets, token web storage or trading frontend. Language preference is durable; the initial UI is English, not a claim of full translation.
- `scripts/build-shell.mjs`: bundles only the shell and ordinary Express/pg closure into ignored `artifacts/nontrading/`; emits input/package inventory, content hashes, release ID and third-party notices. No env-file ingestion. Rebuild refuses to replace an unrecognized output directory.
- `scripts/check-shell-db.mjs`: read-only readiness check, never a migration.
- `tests/nontrading-shell.test.mjs`, `tests/fixtures/nontrading-shell-process.mjs`: isolated security, SQL, HTTP, UI and lifecycle fixtures.
- `render.shell.yaml`: manual-review settings template for the existing service; no database/analysis-worker declaration and no auto-deploy.

Existing files changed **by this task**: `package.json` adds four shell scripts only; `.gitignore` excludes isolated generated output. All previous dirty changes are preserved. No dependency or lockfile changes were needed: Express, pg, esbuild, PGlite, jsdom and yaml were already present in the approved local baseline. The Git diff against HEAD also includes substantial earlier work; do not mistake it for this task's patch.

Inspected but unchanged by this task: original `render.yaml`, package lock, `server/lib/listenaddress.js`, legacy/hybrid launchers and apps, historical migrations, Vite/build scripts, `.env.example`, `.github/workflows/ci.yml`, `.github/workflows/deploy-cloudflare-staging.yml`, previous Render reports and verification evidence.

### Session/access behavior
- Secure, HttpOnly, SameSite Strict host cookie. PostgreSQL stores only the session hash; provider access/refresh tokens are encrypted server-side. No browser local/session storage.
- Fifteen-minute request-idle expiry and eight-hour absolute expiry; visible-tab polling counts as activity. Provider identity revalidated at least every minute during active use and refreshed near expiry. Explicit provider rejection revokes the local session; transient identity errors fail closed without extending it.
- Login alone does not provision membership. Only a pre-approved UUID in the configured identity project can enter; no signup endpoint, password-reset token handling, default admin, first-user promotion or local password database. Recovery/invitation uses the approved provider's existing administration process. Provider MFA/challenge UX is not implemented; production identity-policy compatibility needs review.
- Admin/member/viewer roles. All can manage their own general profile/preferences. Only admins can list/manage memberships or read ordinary audit. No admin can alter its own membership through the API. Role/suspension changes increment membership version and revoke existing application sessions.
- User-management UUIDs must be verified against the approved identity project by the administrator; the shell does not create provider users or use a provider service-role key. Listing is bounded to 200 members; the audit screen shows the latest 100 events, not an export/archive system.
- Audit is append-only through the API and restricted runtime role, not tamper-proof against a database owner. Existing historical records are not imported or modified. Session/rate-limit/audit retention is deliberately non-destructive; capacity/retention policy needs separate approval.
- Health/status is observed state, not deployment proof. The UI withdraws stale/failed status. Release ID is an artifact hash identifier; deployment SHA is reported only when supplied in the host environment and is not independently authenticated by the UI.

## 3. Environment names (no credentials)

Required at runtime:
`NODE_ENV`, `PORT`, `APP_ENVIRONMENT`, `APP_PUBLIC_ORIGIN`, `APP_AUTH_URL`, `APP_AUTH_PUBLISHABLE_KEY`, `APP_DATABASE_URL`, `APP_SESSION_SIGNING_KEY`, `APP_SESSION_ENCRYPTION_KEY`.

Conditional/host metadata:
`APP_PRODUCTION_APPROVED`, `APP_DATABASE_CA_PEM`, `RENDER_GIT_COMMIT`, `NODE_VERSION`.

Rejected debug/inspector settings:
`DEBUG`, `APP_DEBUG`, `NODE_DEBUG`, `NODE_TLS_REJECT_UNAUTHORIZED`, inspector options in `NODE_OPTIONS`.

Render must supply its assigned port. Runtime binding ignores a legacy loopback host override. The Auth URL and publishable key must identify the approved existing provider project; the PostgreSQL URL must identify the verified target and restricted runtime login. Database URLs require an explicit user/database and reject all query/fragment overrides, preventing parsed connection options from replacing the verified TLS configuration or target. Global TLS-verification disabling is rejected. Add the reviewed CA only if required by the managed database; never disable verification. Do not paste secrets into chat, commit them, bundle env files or expose runtime config in browser responses. Generate each session key independently from 32 cryptographically random bytes directly into protected secret storage; do not use fixture keys or print secrets. No broker, financial-provider or AI-provider credential is required by the shell.

The exact non-secret acceptance markers/config rules are enforced in `server/shell/config.js` and explained by comments in the review template; choosing them is not proof of human production approval.

## 4. Commands and health contract

```sh
# Proposed clean build on the reviewed checkout; NOT executed as an install in this task:
npm ci --include=dev --no-fund

# Executed locally:
npm run build:shell
npm run test:shell
node --import ./scripts/test-network-guard.mjs --test tests/render-startup.test.mjs
npm audit --omit=dev --json

# With the approved actual runtime environment, only after DB gates:
npm run shell:db:check
npm run start:shell
```

`start:shell` directly executes the isolated bundled server; **do not substitute `npm start`, `npm run build`, `hybrid:start`, `hybrid:worker` or the original Blueprint**. Build needs dev dependencies; the resulting bundle does not need esbuild/PGlite/jsdom/yaml or node_modules at runtime. The bundle's PostgreSQL native/Cloudflare optional imports remain unused under this Node JS-client configuration; package-free load is tested through its missing-config fail-closed path, not a real managed-PostgreSQL startup.

Health path: **`GET /healthz`**. Returns HTTP 503 with only a false boolean while starting/not ready or on schema/DB check failure, and HTTP 200 with only a true boolean after readiness. Binding precedes initial DB readiness; invalid config may fail before binding; failed schema checks shut down rather than pretend healthy. `/api/app/status` requires a valid member session and checks PostgreSQL readiness.

Other allowed paths: `GET /`, `/app`, `/app.js`, `/style.css`; `POST /api/app/login`; `GET /api/app/session`; `POST /api/app/logout`; `GET /api/app/settings`; `POST /api/app/settings`; `POST /api/app/profile`; admin-only `GET`/`POST /api/app/users`, `GET /api/app/audit`. No arbitrary SQL/config/debug route. No WebSocket upgrade is accepted. Static source, env, manifests and server bundle are not served.

## 5. Verification results and boundaries

| Check | Actual outcome |
| --- | --- |
| Isolated build, Node 22.22.3 | PASS; 227 bundled inputs; separate output; no legacy app or financial SDK/WebSocket package in input graph |
| Shell suite, Node 22.22.3 | **20/20 pass**, 0 skipped |
| Same shell suite, Node 24.22.3 | **20/20 pass**, 0 skipped |
| Existing startup regression, Node 22.22.3 | **8/8 pass**, 0 skipped |
| Production dependency audit | PASS; 0 reported vulnerabilities at audit time; not a security certification |
| Missing-config DB-check command | Expected exit 1, redacted error; no connection/migration performed |
| Browser, local self-signed HTTPS, HeadlessChrome 138 | PASS: 9 checks, no page errors or external page requests; real Secure/HttpOnly cookie behavior, forms, reload persistence, admin audit, mobile viewport, loss-of-readiness withdrawal and logout |
| Production Auth and managed PostgreSQL | **NOT TESTED**; Auth mocked, PostgreSQL semantics exercised using temporary PGlite, including restricted role/RLS. Not native network/TLS or backup/restore evidence |
| Render postdeployment health/assets/auth/DB/SHA/logs | **NOT VERIFIED / NOT DEPLOYED** |
| Whole-project tests | Not rerun here; known historical full-suite failures remain release blockers, not silently waived by focused shell passes |

The first shell tests found an SQL reserved-word error, and the DOM test found a malformed theme option; both were corrected before final runs. No failing assertions were removed or skipped. Lifecycle tests use actual child processes/public bind, a gated initial readiness check, an occupied port, SIGTERM exit checks, and temporary disk-backed PGlite restart to verify session/preferences persistence. DOM and Chromium use synthetic identities; no actual users, owner DB, provider orders, broker session or external trading feed was accessed.

Evidence under `docs/verification/nontrading-shell/`: baseline, final summary/preservation checks, build logs, Node test logs, dependency audit, missing-config check, local browser result/screenshots and optional browser runner. Browser screenshots reflect the sandbox clock and synthetic fixture accounts, not a production event timeline. Optional browser runner requires a separately installed local Puppeteer driver/Chromium and generated temporary TLS files via environment paths; it is not part of runtime/build dependencies. The repeatable primary UI test uses the repository's existing jsdom dependency.

## 6. Preservation and release gates — STOP before external changes

The five-file source backup `downloads/nontrading-shell-source-before.tar` was created before implementation, permission-restricted, extracted separately and hash-verified. It is **not an owner/remote DB backup**. Do not restore it wholesale over later user changes. The baseline records 436 existing source hashes plus four protected owner-store hashes. No owner SQLite/JSON/log/settings data was opened or migrated. Final preservation evidence must show only the two intended existing-file changes and unchanged stores/other recorded files.

Before any real schema operation, publication or service reconfiguration, obtain separate approval for each relevant gate:
1. Authenticate to the existing Render service via the owner's supported connection. Capture current service/environment/branch/commit, build/start/health commands, restart behavior, sanitized recent errors and rollback revision. Confirm auto-deploy and external Workers Builds gates **before any push**; no shell-specific CI/publishing authorization exists yet.
2. Verify actual database identity, server/version, database/user/schema/role/grants and auth-project mapping through a read-only approved connection. Inventory existing schemas/records and verify an additive namespace has no collision. Do not reuse monitoring migration scripts or an elevated runtime login.
3. Take an owner-approved logical snapshot/backup securely; include existing schemas/roles/policies as appropriate and confirm managed backups/PITR. Restore into a disposable, isolated target and verify counts/checksums/compatibility. Source tar verification does not satisfy this gate. No real backup, restore or `pg_dump` was available/performed here.
4. Review both SQL plans and restricted role/grants against that target. A dedicated runtime login must be non-owner, non-superuser, not bypass RLS and have no unrelated role memberships/owner-data grants. RLS here is defense in depth for backend mistakes, not protection against someone possessing the backend DB credential; never expose it as a public client role.
5. Separately approve DBA application of the namespace/role plans and a single bootstrap admin subject verified in the approved identity project. There is no automated bootstrap or embedded target/user/password. Existing provider accounts are preserved. Check general login/invitation/recovery/MFA policy requirements before production.
6. Add reviewed shell verification to the publication gate, reconcile unrelated dirty changes and known whole-project failures, then review the exact candidate SHA. Publish only if separately authorized; this session's branch is fixed, and promotion to main is a later reviewed operation. Production needs explicit approval and correct environment identity, not staging relabeling or a bypass marker alone.
7. Change only the existing service's approved build/start/health/env settings; do not Apply a resource-creating Blueprint or enable any analysis worker. Do not terminate or replace owner-installed apps or unrelated processes. Deploy only after separate approval.
8. Postdeploy: confirm assigned-port bind, `/healthz`, shell HTML/CSS/JS, no trading endpoints/assets, secure login/logout/CSRF/RBAC, two-browser preference persistence, session expiry/revocation, PostgreSQL writes and admin audit, deployed commit/release match and redacted clean logs. Verify database backup/restore and a reviewed rollback procedure. A config/readiness error must leave readiness false; never auto-fallback to the trading app.
9. Rollback must preserve all data and the additive namespace, using a preapproved safe shell artifact/configuration. Do not blindly restore the legacy trading deployment, drop tables/roles, reset a database or delete records. If no safe prior shell exists, use an approved maintenance response rather than re-expose financial routes.

**Current handoff: local review ready; external deployment and real schema changes remain blocked pending approval and evidence.**
