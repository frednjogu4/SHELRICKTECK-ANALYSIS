# Deployment verification

Date: 24 December 2026. Base: `main` at `5362a42007151113bd5e41d3678961689dc9ae62` (build `bf027725c0d7d`, version 1.0.0). Work branch: `arena/832af18d-shelrickteck-analysis`.

| Target | What publishes it | Observed | Verified? |
|---|---|---|---|
| Cloudflare staging | Cloudflare's own "Workers Builds" on each push to `main` | build `bf027725c0d7d`, `ok: true`, `cloudflare-readonly`, `ANALYSIS_ONLY`, `execution: false`, 20 markets | Build and read-only policy: yes (runtime). Commit SHA: **no**, the page reports `deploymentSha: null` |
| Cloudflare staging through GitHub | `deploy-cloudflare-staging.yml` after CI | fails before publishing | **Blocked** |
| Railway | Railway on each push to `main` | GitHub shows deployment 8818377573 "success" | **Not verified**: the page cannot be opened from here |
| PC | `UPDATE_LOCAL_APP.bat` | package built and checked | **Not verified** on Windows |

## Why the GitHub staging workflow fails

- **Confirmed cause (Actions log):** the variable `CLOUDFLARE_ACCOUNT_ID` is empty, so the job stops at its configuration check. The same failure occurred on `515b1ba`, `da6582d` and `5362a42`.
- **Consequence:** the Cloudflare build that does publish does not set `AURUM_DEPLOY_SHA`, so the SHA comparison in `staging-safety.mjs verify` cannot pass.
- **Not done:** the check was not bypassed, and no credential was requested.
- **Correction (owner):** GitHub → Settings → Environments → `cloudflare-staging` → Variables → add `CLOUDFLARE_ACCOUNT_ID`. The account ID is shown on the Cloudflare dashboard and is not a secret. Then run the workflow again.
- **After that:** SHA, build ID, health, page files, API and read-only policy are compared by the workflow itself.

## Railway listener

- **Confirmed (runtime, local):** with Railway's variables and no `HOST`, the old server printed `listening on http://127.0.0.1`. Now it prints `0.0.0.0`; health answers 200 and an order request is refused.
- **Assumption:** whether `HOST` is already set in the Railway project is unknown. If it is, nothing changes for that deployment.
- **Limit:** a public listener does not make the hosted page's API reads work. See R-09 in the security report.

## Promotion

Nothing was deployed or promoted by this work. Merging to `main` publishes to both Cloudflare staging and Railway, so the merge itself needs the owner's approval.
