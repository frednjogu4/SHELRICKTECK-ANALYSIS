# Settings & Control Centre

`src/controlcentre` rebuilds the Settings view into one control centre: an overview dashboard,
a searchable left navigation with 18 sections, staged editing (Save / Cancel / Reset section /
Restore previous), validated import / export, verified restore points and a hash-chained audit
trail. It is analysis and education software only — no control in the centre can place, modify
or close an order, and it imports no broker, bridge or execution module.

## Where every setting lives (one source of truth each)

| Section | Stored in / owned by |
|---|---|
| General, Appearance (accessibility), Notifications, Automation schedules, Signal list filter, Risk calculators, Logs size | `shelricktech-control-centre-v1` (`ControlRuntime`, validated by `sanitizeControl` / `controlErrors`) |
| Scanner, Strategy, Signals thresholds, MTF, SL/TP simulation, paper automation | paper `SettingsService` (`src/paper/config.ts`) through a draft `ScStore` |
| AI Market Intelligence | `shelricktech-intel-settings-v1` through `IntelStore.updateSettings` (live) or the same sanitizer (closed) |
| Chart & Indicator | the active Chart Desk workspace (`src/chartdesk`), through `DeskStore` when the desk is open |
| System Updates | the existing local updater (`src/updates`, `/api/system/updates`) — unchanged |
| Theme, brand, connections, cloud sync, AI keys, legacy ticket defaults | the existing cards, re-hosted unchanged inside their sections (same element ids) |

Nothing is duplicated: the centre edits each module's own settings and re-hosts the existing cards.

## Behaviour

* **Staged edits.** Every edit is validated when it is made; invalid values are refused. The
  pending preview lists each change (before → after). Nothing changes until **Save**.
* **Save** first writes a restore point and reads it back; if that verification fails nothing is
  saved. Each part is then committed through its owner and recorded in the audit trail.
* **Restore** (restore points, *Restore previous*) needs a second click to confirm, is refused
  while changes are pending, and takes a safety point of the current settings first. Restoring
  never switches the scanner or paper automation on.
* **Import** is limited to 400 KB, must be a Control Centre export of the same schema, refuses any
  credential fields, and is staged for review — never saved directly.
* **Notifications.** `setNotificationPolicy` lets the centre hold back pop-ups, sounds and browser
  notifications by category, frequency and quiet hours. The notification-centre history always
  records the event.
* **Health checks** are read-only GET requests (`/api/health`, `/api/platform/status`,
  `/api/release-policy`, `/api/system/updates` [local only], `/api/news/intel/health`,
  `/api/wa/status`). Secrets are redacted from every stored detail.
* **Honest states.** Market data shows LIVE only within 15 s of an observed tick, then DELAYED /
  STALE / UNAVAILABLE. The scanner computes D1, H4, H2, M15, M5, M1; **1H is shown as NOT
  AVAILABLE** (it is never substituted). Missing values show N/A.
* **Unsaved-changes warning** when leaving Settings or closing the tab.

## Deployment

1. Merge to `main` after CI passes. Local installations pick the release up through the verified
   automatic update (verification → backup → install → health checks → rollback on failure).
2. Cloudflare staging / Render: deploy `dist/` as usual; there is no new server endpoint, secret
   or environment variable. The centre's settings live in each browser's local storage; existing
   settings are read as they are, and invalid stored values fall back to defaults with a note.
3. Rollback: System Updates › Roll back (local), or redeploy the previous build. The centre's
   keys are additive and are ignored by older builds.
