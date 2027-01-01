# Cloudflare setup — SHELRICKTECK-ANALYSIS Worker

The Worker is already fully configured in `wrangler.jsonc`; setup means
account → token → build → deploy → verify. There is nothing to hand-build
in the dashboard.

## What the repo already provides

| Piece | Configuration (`wrangler.jsonc`) |
|---|---|
| Worker | `cloudflare-staging`, entry `cloudflare/worker.js`, `compatibility_date 2026-09-28` |
| UI hosting | `dist/` via Workers Static Assets (`ASSETS` binding); `/api`, `/api/*`, `/build.json` always run the Worker (`run_worker_first`); SPA fallback disabled (`not_found_handling: none`) so missing files 404 honestly |
| Background scanning | Cron `* * * * *` wakes the `SniperMonitor` Durable Object (`SNIPER_MONITOR`, SQLite migration `v1`); dashboard-independent |
| Rate limiting | `AURUM_SIGNAL_LIMITER` 8/60s, `AURUM_MARKET_LIMITER` 60/60s (preview namespaces `2026111401/02` differ from production `41090001/02`; IDs must be unique per account) |
| Deploy gate | `build.command` runs `node scripts/verify-dist.mjs` — deploy stops unless `dist/` is a current `npm run build` |
| Observability | Structured error logs on (`console.error` in `cloudflare/platform.js`); per-request invocation logs off (requests may carry browser-held `x-ai-*` keys the Worker never needs) |

**Secrets policy:** the hosted Worker reads **no secret bindings** (release
policy). Keyed providers (Twelve Data, Finnhub, Alpha Vantage, keyed
calendar) report `NOT_CONFIGURED` on the Worker; keyless Deriv public and
Yahoo work. Provider keys belong in the Render/PC server environment only —
never in the Worker and never in the browser. The only credential needed
here is the deploy token below.

## 1. Prerequisites

- Cloudflare account (free plan is sufficient)
- Node 22+ locally, then in the repo root:

```bash
npm ci
npm run build   # produces dist/ — the deploy gate checks it
```

## 2. Create a scoped API token

Do **not** use the Global API Key. Dashboard → My Profile → API Tokens →
Create Token → Custom token, scoped to your account only:

- `Account` → Workers Scripts → **Edit**
- `Account` → Workers Routes → **Edit** *(only needed later for a custom domain)*

Copy the token once (it is shown only at creation).

## 3. Deploy

From your machine (recommended for the first deploy):

```bash
# Windows (PowerShell):  $env:CLOUDFLARE_API_TOKEN="…"
# Windows (cmd):         setx CLOUDFLARE_API_TOKEN "…"
# macOS/Linux:           export CLOUDFLARE_API_TOKEN="…"
npx wrangler whoami    # confirms the token works
npx wrangler deploy    # verify-dist gate runs first
```

Wrangler prints the URL: `https://cloudflare-staging.<your-subdomain>.workers.dev`

CI (`wrangler deploy --dry-run`) needs no secrets and already validates the
bundle on every PR. Workers Builds preview deployments per PR also run in
CI. Production publish stays manual until a deploy job with the token
secret is wired.

## 4. Verify

```bash
curl https://cloudflare-staging.<subdomain>.workers.dev/api/health
curl https://cloudflare-staging.<subdomain>.workers.dev/build.json
curl https://cloudflare-staging.<subdomain>.workers.dev/api/market/providers
```

- `/api/health` → OK with runtime info in the Worker runtime.
- `/api/market/providers` → Deriv/Yahoo live; keyed providers
  `NOT_CONFIGURED` (expected by policy).
- Dashboard → Workers & Pages → `cloudflare-staging` → Logs: within ~1–2
  minutes the cron wakes `SniperMonitor`; a `NOT_STARTED` snapshot in the
  very first minute is normal (scanning starts on the first alarm tick).

## 5. Optional: custom domain

Dashboard → Workers & Pages → `cloudflare-staging` → Settings → Domains &
Routes → Add custom domain (e.g. `app.yourdomain.com`). The zone must be on
the same Cloudflare account; this is what the Workers Routes permission is for.

## Troubleshooting

| Symptom | Fix |
|---|---|
| Deploy stops at verify-dist | Run `npm run build` in the repo root first (`dist/` must be current) |
| Rate-limit binding rejected | Namespace IDs must be unique in the account — change `41090001/02` in `wrangler.jsonc` |
| Keyed providers `NOT_CONFIGURED` | Expected on the hosted Worker (release policy); put keys in Render/PC env instead |
| Monitor `NOT_STARTED` | Wait 1–2 cron ticks; check Logs for the `scheduled` wake |
| Wrangler version drift | Repo pins 4.156.2 (backlog B6); `npx wrangler@latest` works for one-off deploys |

Related: `docs/MASTER_REBUILD_AUDIT.md` (deployment section), `docs/COMMAND_CENTRE_REDESIGN_REPORT.md` (outstanding owner actions).
