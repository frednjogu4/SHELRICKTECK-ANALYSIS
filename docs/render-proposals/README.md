# Render proposals — not applied

Owner decision (batch 2): **Render stays as it is.** The repository-root `render.yaml` (one free
`aurum-workspace` web service running `npm start` → `server/server.js`) is unchanged.

The files here are kept for review only. Render does not read this folder.

| File | What it would do if applied |
|---|---|
| `render.hybrid.yaml` | Paid `starter` web service `shelrickteck-staging`, paid `starter` worker `shelrickteck-staging-analysis`, paid `basic-256mb` PostgreSQL, Supabase auth settings. Requires `npm start` → `node scripts/start.mjs`. |
| `render.shell.yaml` | A single isolated non-trading shell service (`npm run start:shell`). |
| `HYBRID_CLOUD_RUNBOOK.md`, `HYBRID_CLOUD_ENV.example` | How the hybrid setup would be prepared and configured. |

The code these would run (`server/hybrid/`, `server/shell/`, `src/shell/`, `scripts/start.mjs`,
`scripts/start-hybrid.mjs`) is committed but **dormant**: no script, blueprint or workflow starts it.
None of it can place orders. Applying any proposal needs a separate owner approval.
