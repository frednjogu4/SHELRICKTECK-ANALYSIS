# Sniper v1 archive / migration boundary

Source reference before the clean v2 implementation: commit `76ed4bc` on the current Arena branch. Recover historical files using `git show 76ed4bc:<path>`; no owner database or execution history is archived into Git.

The **new standalone v2 runtime** (`npm run sniper:v2`) serves only the new dashboard and `/api/v2`. It imports no old signal, execution or dashboard module. There are no legacy API passthroughs or order adapters.

Legacy UI/API source and launch commands remain in the repository for rollback and existing release compatibility; they have **not** been destructively removed or disabled on an owner's machine. They are not loaded by v2. Making v2 the default owner/Cloudflare application requires a separate accepted migration; this increment does not claim complete legacy retirement or deploy changes to existing installations.

Never delete old databases, financial journals, credentials, STOP files or pending intent evidence as part of teardown. New v2 storage is `server/data/sniper-v2/events.sqlite`; updates preserve all of `server/data/`. v2 reads inherited STOP files without modifying them. An existing/malformed STOP blocks synthetic entries too. There is no reset endpoint.

Content-addressed inventory: `SNIPER_V1_MANIFEST.json` records 23 legacy source files, their Git blob IDs and SHA-256 values at that baseline. Shared application infrastructure is retained, not mislabeled as privately archived data.
