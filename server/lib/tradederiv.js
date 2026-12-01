/* Legacy Classic read-only contract-status compatibility. Stateless buy/sell
 * are disabled; verified session workflows own any manual DEMO execution.
 * Tokens are caller-supplied transient memory, never persisted here.
 */

import { derivRequest } from './derivfeed.js';
import { DEFAULT_SPEC_WS } from './derivconn.js';

/* Account-level calls MUST use the official spec endpoint; the public feed
   socket rejects authorize ("no recognized method in request").
   App ID precedence: user's connect form (per session) -> server env. */
function specUrl(appId) {
  const a = String(appId || '').trim();
  if (!/^\d{1,10}$/.test(a)) {
    throw new Error('Your Deriv App ID is required to sign in — enter it in Settings (free: api.deriv.com → Register app).');
  }
  return DEFAULT_SPEC_WS(a);
}

/* Real Deriv API tokens are created at app.deriv.com -> Settings -> API token.
   Formats seen in the wild: "a1-xxxxxxxxxxxx", plain alphanumeric (often 15-32
   chars). The old pat_-prefix requirement rejected every REAL token. */
const DERIV_TOKEN_RE = /^[A-Za-z0-9_-]{6,64}$/;

/** Authorize and return account summary (validates the token). */
export async function derivAuthorize(pat, appId) {
  const tok = String(pat || '').trim();
  if (!DERIV_TOKEN_RE.test(tok)) throw new Error('A valid Deriv API token is required — create one at app.deriv.com (Settings → API token, scopes: read + trade).');
  const auth = await derivRequest({ authorize: tok }, 12000, specUrl(appId));
  if (!auth || !auth.authorize) throw new Error('Deriv rejected the token');
  return {
    loginid: auth.loginid,
    fullname: auth.fullname || '',
    currency: auth.currency,
    balance: auth.balance,
    is_virtual: !!auth.is_virtual
  };
}

/**
 * Propose + buy a contract on Deriv.
 * @param {object} p { pat, symbol, amount, side:'BUY'|'SELL', duration, duration_unit }
 * amount = stake in account currency; side maps CALL/PUT.
 */
export async function derivBuy() {
  throw Object.assign(new Error('Legacy stateless broker execution is disabled; use the verified session workflow.'),{code:'execution_disabled'});
}

/** Obsolete stateless close is disabled, including direct module callers. */
export async function derivSell() {
  throw Object.assign(new Error('Legacy stateless broker execution is disabled; use the verified session workflow.'),{code:'execution_disabled'});
}

/** Current contract status (for SL/TP-style monitoring of open contracts). */
export async function derivContractStatus(pat, appId, contractId) {
  await derivAuthorize(pat, appId);
  const res = await derivRequest({ proposal_open_contract: 1, contract_id: Number(contractId) }, 10000, specUrl(appId));
  const pc = res && res.proposal_open_contract;
  if (!pc) throw new Error('contract status unavailable');
  return {
    contract_id: pc.contract_id,
    is_sold: !!pc.is_sold,
    is_settled: !!pc.is_settled,
    profit: Number(pc.profit || 0),
    current_spot: Number(pc.current_spot || 0),
    entry_spot: Number(pc.entry_spot || 0),
    status: pc.status
  };
}
