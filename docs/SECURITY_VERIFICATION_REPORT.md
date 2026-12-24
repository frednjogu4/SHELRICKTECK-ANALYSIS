# Security verification

Date: 24 December 2026. Base: `main` at `5362a42007151113bd5e41d3678961689dc9ae62` (build `bf027725c0d7d`, version 1.0.0). Work branch: `arena/832af18d-shelrickteck-analysis`.

Defensive review of this repository only. It is not a penetration test or a certificate.

## Confirmed and corrected

| Finding | Correction | Evidence |
|---|---|---|
| R-03: symbols, sides, ticket numbers, prices, saved names and a restored logo address went into page markup unescaped. A changed backup or a hostile broker value could have run script in the page | All pass through `escHtml`, which now also escapes `'` | `page-markup-escape.test.mjs` runs an attack string through the real function |

## Confirmed and left open

**R-09, hosted API reads answer 401.** With Railway's variables, `/api/health`, `/healthz` and `/build.json` answer; `/api/release-policy`, `/api/platform/status`, `/api/markets/deriv` and `/api/news/feed` answer 401 because a visitor has no local token. The page then uses Deriv's public feed directly and shows the rest as unavailable. This is safe, but incomplete. Opening routes to the public loosens a security boundary, so it was not done without the owner. The Cloudflare copy already has its own public read-only API and is the better public address.

**R-10, one request budget for all hosted visitors.** Limits count the socket address and ignore forwarded addresses on purpose. Behind a load balancer that is one address for everyone. Decide together with R-09.

**R-11, inline scripts allowed.** `index.html` permits `'unsafe-inline'` because the app is one file. Escaping is therefore the main protection, which is why R-03 was treated as P1.

## Checked, no defect found

| Area | Result | Evidence |
|---|---|---|
| Secrets in the whole git history | only placeholders and test values | pattern scan |
| Dependencies | 0 high or critical | `npm audit --audit-level=high` |
| Website order paths | every changing request refused by name unless listed as analysis; broker routes refused entirely | source, tests, real server process |
| Public price socket | only listed public requests may be sent | source, tests |
| Local API | token, origin and host checks; session only for the PC itself | source, tests |
| PC listener | loopback only | real server process |
| Backups | credential fields refused, bytes read back | source, tests |
| Updater | CI-passed descendant commits only, hashes, rollback; rejects new dependencies, hooks and destructive SQL | source, tests |
| Stop control | allowed everywhere, can only reduce activity | source, tests |

## Not verified

Windows firewall and file permissions, Supabase row policies on a live project, Railway's own settings, and anything with a real broker account.
