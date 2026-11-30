import { readFileSync } from 'node:fs';
// Same numeric policy used by the independent Python broker boundary.
export const ENTRY_POLICY = Object.freeze(JSON.parse(readFileSync(new URL('../../bridge/entry_policy.json', import.meta.url), 'utf8')));
