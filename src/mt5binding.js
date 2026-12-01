/* Read-only recovery guidance. No credentials, storage, restart or switch actions. */
export function formatMt5Binding(binding, {mismatch=false}={}) {
  const b=binding;
  if(!b||typeof b.bound!=='boolean')return 'Bridge identity: UNKNOWN. No account switch authorized.';
  if(!b.bound)return 'Bridge identity: not bound to a verified account in this snapshot. Explicit authentication is still required.';
  // Reject a full/unmasked id even if an older/malformed bridge supplies one.
  const masked=typeof b.account_masked==='string'&&/^[•*x]{3,}\d{0,4}$/.test(b.account_masked)?b.account_masked:'UNKNOWN';
  const server=typeof b.server==='string'?b.server.replace(/[\r\n\x00-\x1f]/g,' ').slice(0,128):'UNKNOWN';
  const lines=['Bridge bound identity (local snapshot): '+masked+' · server '+server];
  if(mismatch){
    lines.push('Requested account matches: '+(typeof b.requested_account_matches==='boolean'?(b.requested_account_matches?'YES':'NO'):'UNKNOWN'));
    lines.push('Requested server matches: '+(typeof b.requested_server_matches==='boolean'?(b.requested_server_matches?'YES':'NO'):'UNKNOWN'));
  }
  const yn=value=>typeof value==='boolean'?(value?'YES':'NO'):'UNKNOWN';
  lines.push('Comparisons above are against the bridge process binding, not the current MT5 terminal.');
  lines.push('Fresh read-only terminal snapshot: '+(b.terminal_freshness||'UNKNOWN'));
  lines.push('Terminal account matches binding: '+yn(b.terminal_account_matches_bound));
  lines.push('Terminal server matches binding: '+yn(b.terminal_server_matches_bound));
  if(mismatch){
    lines.push('Submitted account matches terminal: '+yn(b.requested_account_matches_terminal));
    lines.push('Submitted server matches terminal: '+yn(b.requested_server_matches_terminal));
  }
  lines.push('Configured terminal installation matches: '+yn(b.configured_terminal_matches));
  lines.push('UNKNOWN is not verification. Diagnose duplicate processes and paths locally before restarting.');
  lines.push('Compare these details locally with MT5 and your broker Personal Area. Do not share account details or passwords.');
  lines.push('To keep this account: enter its matching login and exact server on every PC/phone; do not guess another server.');
  lines.push('If you intentionally need another account: first inspect/manage existing positions in MT5, disconnect all app clients, then stop the old bridge and restart one bridge in auth-test mode. Browser disconnect alone does not clear the binding. Re-authenticate explicitly; no automatic retry or account switch.');
  lines.push('App automated entries and automatic position management remain repair-locked OFF.');
  return lines.join('\n');
}
