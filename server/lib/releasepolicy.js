import policy from './release_policy.json' with { type: 'json' };

// Canonical, code-owned policy; no environment/storage/HTTP flag can enable it.
export const RELEASE_POLICY = Object.freeze({ ...policy });
