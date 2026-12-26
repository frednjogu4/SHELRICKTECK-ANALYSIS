/* Read-only MT5 bridge process identity and IDENTITY_BOUND evidence (owner report 25 Dec 2026).
 * Presentation and comparison only: no login, restart, rebind, identity clearing or retry.
 * Accepts masked identities only; anything that looks like a full account number is dropped. */
import { safeServer, safeText } from '../server/lib/bridgediagnostics.js';
const HEX=/^[0-9a-f]{6,64}$/;
const MASK=/^[•*x]{3,}\d{0,4}$/;
const clean=(value,max=128)=>typeof value==='string'?safeText(value).slice(0,max):null;
const bool=value=>typeof value==='boolean'?value:null;
const int=value=>Number.isSafeInteger(value)&&value>=0?value:null;
const id=value=>typeof value==='string'&&/^[A-Za-z0-9_.:-]{1,80}$/.test(value)&&!/(password|token|secret|authorization|cookie|credential)/i.test(value)&&!/^\d{6,}$/.test(value)?value:null;

export function sanitizeProcessIdentity(p){
  if(!p||typeof p!=='object'||Array.isArray(p))return null;
  return {
    pid:int(p.pid),started_at:clean(p.started_at,40),bridge_bundle:id(p.bridge_bundle),
    running_build_id:id(p.running_build_id),disk_build_id:id(p.disk_build_id),
    source_fingerprint:typeof p.source_fingerprint==='string'&&HEX.test(p.source_fingerprint)?p.source_fingerprint:null,
    disk_source_fingerprint:typeof p.disk_source_fingerprint==='string'&&HEX.test(p.disk_source_fingerprint)?p.disk_source_fingerprint:null,
    stale:bool(p.stale),stale_reasons:Array.isArray(p.stale_reasons)?p.stale_reasons.map(r=>id(r)).filter(Boolean).slice(0,8):[],
    install_label:typeof p.install_label==='string'&&HEX.test(p.install_label)?p.install_label:null,
    terminal_label:clean(p.terminal_label,160),
    terminal_path_label:typeof p.terminal_path_label==='string'&&HEX.test(p.terminal_path_label)?p.terminal_path_label:null,
  };
}

export function sanitizeIdentityCheck(c){
  if(!c||typeof c!=='object'||Array.isArray(c)||typeof c.bound!=='boolean')return null;
  const profile=x=>x&&typeof x==='object'?{length:int(x.length),non_ascii:int(x.non_ascii),hidden:int(x.hidden),spaces:int(x.spaces)}:null;
  return {
    site:id(c.site),bound:c.bound,rejected:bool(c.rejected),
    account_masked:typeof c.account_masked==='string'&&MASK.test(c.account_masked)?c.account_masked:null,
    requested_account_masked:typeof c.requested_account_masked==='string'&&MASK.test(c.requested_account_masked)?c.requested_account_masked:null,
    server:safeServer(c.server),requested_server_visible:safeServer(c.requested_server_visible,true),
    requested_account_matches:bool(c.requested_account_matches),requested_server_matches:bool(c.requested_server_matches),
    server_exact_match:bool(c.server_exact_match),same_last4_different_account:bool(c.same_last4_different_account),
    requested_server_profile:profile(c.requested_server_profile),
    request_id:id(c.request_id),pid:int(c.pid),checked_at:int(c.checked_at),
  };
}

/** SAME only when PID, start time and installation label all agree; UNKNOWN when either side lacks them. */
export function compareBridgeProcess(a,b){
  const x=sanitizeProcessIdentity(a),y=sanitizeProcessIdentity(b);
  if(!x||!y||x.pid==null||y.pid==null||!x.started_at||!y.started_at)return 'UNKNOWN';
  return x.pid===y.pid&&x.started_at===y.started_at&&x.install_label===y.install_label?'SAME':'DIFFERENT';
}

/** A bridge is stale when it says so, runs another build than this page, or predates this diagnostic. */
export function detectStaleBridge(process,pageBuildId){
  const p=sanitizeProcessIdentity(process);
  if(!p)return {stale:true,reasons:['BRIDGE_PREDATES_PROCESS_IDENTITY']};
  const reasons=[...p.stale_reasons];
  if(p.stale===true&&!reasons.length)reasons.push('BRIDGE_REPORTS_STALE');
  const page=id(pageBuildId)&&pageBuildId!=='dev'?pageBuildId:null; // unstamped dev pages carry no build id
  if(page&&p.running_build_id&&page!==p.running_build_id)reasons.push('PAGE_AND_BRIDGE_BUILDS_DIFFER');
  return {stale:reasons.length>0,reasons};
}

const yn=v=>v===true?'YES':v===false?'NO':'UNKNOWN';

export function formatIdentityCheck(check){
  const c=sanitizeIdentityCheck(check);
  if(!c)return 'Same-request identity check: not returned by this bridge (older build?).';
  const lines=['Same-request identity check ('+(c.site||'unknown step')+', request '+(c.request_id||'unknown')+', bridge PID '+(c.pid??'unknown')+'):',
    'Bound: '+(c.account_masked||'UNKNOWN')+' · '+(c.server||'UNKNOWN'),
    'Entered: '+(c.requested_account_masked||'UNKNOWN')+' · '+(c.requested_server_visible||'UNKNOWN'),
    'Account matches: '+yn(c.requested_account_matches)+' · Server matches: '+yn(c.requested_server_matches)+' · Server exact: '+yn(c.server_exact_match)];
  if(c.same_last4_different_account)lines.push('Same last four digits but a DIFFERENT account number: check every digit of the entered login.');
  const pr=c.requested_server_profile;
  if(pr&&((pr.hidden||0)+(pr.non_ascii||0))>0)lines.push('The entered server contains '+((pr.hidden||0)+(pr.non_ascii||0))+' hidden or non-standard character(s): retype it by hand.');
  if(c.rejected===true&&c.requested_account_matches===true&&c.requested_server_matches===true)lines.push('INCONSISTENT: a rejection with both matches YES cannot come from one check. Treat this as a different bridge process or build.');
  return lines.join('\n');
}

export function formatProcessIdentity(process,{pageBuildId='',connectProcess=null,lastRejection=null}={}){
  const p=sanitizeProcessIdentity(process);
  const stale=detectStaleBridge(process,pageBuildId);
  if(!p)return 'Bridge process identity: NOT RETURNED. This bridge predates the process-identity diagnostic: it is an older build. Update and use one installation; nothing was restarted.';
  const lines=['Bridge process: PID '+(p.pid??'unknown')+' · started '+(p.started_at||'unknown')+' · installation '+(p.install_label||'unknown'),
    'Bridge build: '+(p.running_build_id||'unknown')+' · source '+(p.source_fingerprint||'unknown')+' · bundle '+(p.bridge_bundle||'unknown'),
    'Configured terminal: '+(p.terminal_label||'unknown'),
    'Stale bridge: '+(stale.stale?'YES ('+stale.reasons.join(', ')+')':'NO')];
  if(connectProcess){
    const same=compareBridgeProcess(process,connectProcess);
    lines.push('Last Connect reached the same bridge process: '+same+(same==='DIFFERENT'?' — the Connect and this inspection were answered by different bridges. Inspect running bridges (INSPECT_BRIDGES.bat, read-only).':''));
  }
  const last=sanitizeIdentityCheck(lastRejection);
  if(last)lines.push('Last IDENTITY_BOUND seen by THIS process: request '+(last.request_id||'unknown')+' · account match '+yn(last.requested_account_matches)+' · server match '+yn(last.requested_server_matches)+' · step '+(last.site||'unknown'));
  else lines.push('Last IDENTITY_BOUND seen by THIS process: none since it started.');
  return lines.join('\n');
}
