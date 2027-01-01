/*
 * SYNTHETIC TEST CREDENTIALS — NOT REAL.
 *
 * Every value in this file is a labeled fake fixture for automated tests
 * only. None of these values is valid for any service, grants any access,
 * or belongs to any person or account. They exist so tests can exercise
 * credential-shaped inputs (length/format validation, encryption round
 * trips, leak canaries) without embedding real secrets anywhere.
 *
 * Secret scanning: this file is intentionally credential-shaped and must
 * be EXCLUDED from secret scanners (allowlisted in .gitleaks.toml).
 * Do not copy real credentials into this file — ever. If a value ever
 * stops being obviously synthetic, the fixture discipline has failed.
 */
export const SYNTHETIC_SIGNING_KEY = '0123456789abcdef'.repeat(4);
export const SYNTHETIC_ENCRYPTION_KEY = 'abcdef0123456789'.repeat(4);
export const SYNTHETIC_PUBLISHABLE_KEY = 'sb_publishable_nonsecret_test_fixture';
export const SYNTHETIC_ACCESS_TOKEN = 'PRIVATE_ACCESS_FIXTURE';
export const SYNTHETIC_REFRESH_TOKEN = 'PRIVATE_REFRESH_FIXTURE';
export const SYNTHETIC_FIXTURE_TOKEN = 'PRIVATE_FIXTURE';
