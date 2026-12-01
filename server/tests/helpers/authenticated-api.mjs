/* Explicit credentials for existing mocked API regression suites.
   Legacy execution-engine suites explicitly use an isolated hypothetical release with mocked brokers; production-policy tests import the real app/fetch directly instead. */
import { createApp as realCreateApp, configFromEnv as realConfig } from '../../app.js';
const TOKEN = 'mock-local-api-test-credential-not-a-live-secret';
export function configFromEnv(env = process.env) { return { ...realConfig(env), localApiToken: TOKEN }; }
export function createApp(options) { return realCreateApp({ ...options, releasePolicy: { executionAvailable: true }, config: { ...options.config, localApiToken: TOKEN } }); }
export function authenticatedFetch(url, init = {}) {
  const parsed = new URL(url);
  if (!['127.0.0.1','localhost','[::1]'].includes(parsed.hostname)) throw new Error('Test API helper only authorizes loopback mocks');
  const headers = new Headers(init.headers || {});
  headers.set('x-aurum-local-api-token', TOKEN);
  return globalThis.fetch(url, { ...init, headers });
}
