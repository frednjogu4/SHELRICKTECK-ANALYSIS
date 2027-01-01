> SUPERSEDED — archived 2026-12-25 under `docs/archive/` as historical evidence; not current instructions. Current contract: `SUPPORTED_ARCHITECTURE.md` (repo root).

# OX ALPHA — LOCAL VS CLOUDFLARE STAGING CONSISTENCY AUDIT

**Repository:** `frednjogu4/SHELRICKTECK-ANALYSIS`

**Local application:** http://127.0.0.1:8788/app

**Cloudflare staging:** https://cloudflare-staging.frednjogu4.workers.dev/

## Objective

Identify and resolve every material difference between the local application and Cloudflare staging. Do not assume either environment is correct until its code version and runtime state have been verified.

## 1. Establish the actual versions

- Identify the Git branch and commit SHA used locally.
- Identify the exact commit SHA deployed to Cloudflare staging.
- Check for uncommitted local changes.
- Compare build timestamps and frontend asset hashes.
- Identify outdated deployments and deployment configuration drift.
- Record the evidence used to establish each version.

## 2. Compare application configuration

Compare, without exposing secrets:

- API base URLs.
- Environment configuration.
- Feature flags.
- Authentication configuration.
- Database connection configuration.
- Backend API versions.
- Frontend build settings.
- Cloudflare Worker bindings and compatibility settings.

Document intentional differences between local and staging configuration. Never print passwords, tokens, API keys, broker credentials or secret values.

## 3. Compare the actual user interface

Inspect both environments and compare:

- Dashboard layout.
- Navigation and menus.
- Cards and widgets.
- Buttons and controls.
- Charts and market-data displays.
- Responsive layout.
- Loading and error states.
- Available analysis features.

Identify missing, duplicated, outdated or differently rendered components. Capture screenshots or other reproducible evidence where possible.

## 4. Investigate caching and stale assets

Inspect:

- Browser cache.
- Service worker registration and lifecycle.
- Old JavaScript and CSS bundles.
- Asset versioning and cache headers.
- Cloudflare caching rules.
- Stale API responses.

Implement reliable cache invalidation and versioned frontend assets. Ensure a deployment cannot leave users running incompatible HTML and asset bundles.

## 5. Verify backend consistency

Compare:

- API routes and response schemas.
- Database migration versions.
- Background services and scheduled tasks.
- Authentication and session handling.
- API health and runtime exceptions.
- Frontend-to-backend request behavior.
- Environment-specific dependencies.

Do not overwrite, reset, merge or synchronize database contents blindly. Preserve all existing data and keep local and staging databases separate unless a separately reviewed migration requires otherwise.

## 6. Repair and standardize safely

- Create a dedicated repair branch from the correct repository base.
- Identify one verified Git commit as the canonical application version.
- Reconcile required fixes without discarding valid local work.
- Keep local and staging configuration differences explicit.
- Preserve separate database environments and secrets.
- Build and test the application locally.
- Deploy the verified build to Cloudflare staging.
- Confirm the deployed staging commit and asset manifest match the intended build.
- Do not deploy to production as part of this task.

Do not merely change a version label or status indicator. Verify the actual deployed code and runtime behavior.

## 7. Regression testing

Verify both environments independently:

1. Login and authentication.
2. Dashboard rendering.
3. Navigation and routing.
4. API connectivity.
5. Database reads and expected writes in the correct environment.
6. Data persistence after refresh.
7. Charts and analysis displays.
8. Error handling and unavailable-service states.
9. Desktop and mobile responsiveness.
10. Browser refresh and session persistence.
11. Cache invalidation after deployment.
12. No unexpected console errors or failed network requests.

## 8. Trading safety boundary

Keep the system in its currently authorized analysis-only state during this consistency repair.

- Do not activate broker order execution.
- Do not enable DEMO or REAL execution as part of this task.
- Do not change release authorization or execution policy.
- Do not weaken account identity checks, risk controls or emergency-stop behavior.
- Do not send, modify or cancel broker orders.
- Preserve all existing broker credentials and secrets without displaying them.

## 9. Final engineering report

Provide:

- Local Git branch and commit SHA.
- Cloudflare staging deployed commit SHA.
- Exact differences identified.
- Root causes and supporting evidence.
- Files changed and reason for each change.
- Build and test results, including failures.
- Deployment result and staging URL.
- Confirmation of asset/version consistency.
- Remaining discrepancies and blockers.
- Rollback procedure.

## Acceptance criteria

The task is complete only when the local and staging environments run the intended verified application version, their frontend assets and API contracts are compatible, environment-specific settings remain correct, databases remain separate and intact, and regression tests pass.

If a difference cannot be resolved, report its exact cause and the evidence needed to resolve it. Never fabricate results or claim synchronization without verification.
