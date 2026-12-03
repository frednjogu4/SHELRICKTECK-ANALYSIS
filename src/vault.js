/* ================================================================
 * Shelricktech — AI key vault (tab memory only).
 * Keys are entered in Settings, expire when the page closes, and ride along
 * API calls as x-ai-* headers. Server env keys also work (header then
 * simply omitted). Never logged, never exported.
 * ================================================================ */

// Deliberately memory-only. Remove old plaintext copies without copying them
// into another persistent store. Re-enter transient keys or prefer server env.
const KEY = 'aurum_aikeys';
let keys = { claude: '', openai: '', perplexity: '' };
try { localStorage.removeItem(KEY); } catch { /* storage unavailable */ }
export function getKeys() { return { ...keys }; }
export function setKeys(input) {
  keys = Object.fromEntries(['claude','openai','perplexity'].map(k => [k, String(input?.[k] || '').trim()]));
  try { localStorage.removeItem(KEY); } catch { /* storage unavailable */ }
  return getKeys();
}
export function clearKeys() { keys = { claude:'',openai:'',perplexity:'' }; try { localStorage.removeItem(KEY); } catch {} }
export function hasAnyKey() { return Object.values(keys).some(Boolean); }

/** Headers for fetch() — only include keys that exist. */
export function keyHeaders() {
  const k = getKeys();
  const h = {};
  if (k.claude) h['x-ai-claude'] = k.claude;
  if (k.openai) h['x-ai-openai'] = k.openai;
  if (k.perplexity) h['x-ai-perplexity'] = k.perplexity;
  return h;
}
