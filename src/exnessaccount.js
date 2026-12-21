import {BROKER_SCOPE} from '../server/lib/brokerscope.js';
// Deriv is a separate connection in this release; it is never part of the Exness session.
export const DERIV_ACCOUNT_LABEL=BROKER_SCOPE.derivConnectivity?'SEPARATE CONNECTION':'DISABLED';
const fail=code=>{throw Object.assign(new Error('Exness session verification failed. Fresh authentication and consent required.'),{code});};
/** Validate protocol consistency/freshness, never derive mode from account number or UI selection.
 *  PC-local sessions (`persistent`, owner decision 18 Dec 2026) have no fixed 15-minute end: the bridge
 *  slides the window on every verified read and revokes it on logout, disconnect or identity change. */
/*  allowStale (owner report 20 Dec 2026, "Broker: Disconnected"): the bridge module keeps the session while the
 *  page is merely between reads (background tab, MT5 window in front). A stale read still carries no display or
 *  execution authority (verifiedMt5Account / accountPresentation keep the 45 s rule); only a real expiry,
 *  identity, mode or consent failure ends the session. */
export function verifyExnessSnapshot(reply,{expectedMode,previous=null,now=Date.now()/1000,allowStale=false}={}){
  const s=reply?.session;
  if(!['logged','account'].includes(reply?.type)||reply.broker!=='EXNESS'||reply.authentication!=='verified'||reply.identity_verified!==true||reply.terminal_connected!==true)fail('SESSION_IDENTITY_UNVERIFIED');
  if(!['real','demo'].includes(reply.environment)||reply.environment!==expectedMode||reply.trade_mode!==({real:2,demo:0})[reply.environment]||reply.demo!==(reply.environment==='demo'))fail('SESSION_MODE_MISMATCH');
  if(typeof reply.currency!=='string'||!/^[A-Z]{3}$/.test(reply.currency)||typeof reply.server!=='string'||!reply.server.trim()||/[\x00-\x1f]/.test(reply.server))fail('SESSION_ACCOUNT_UNVERIFIED');
  if(typeof reply.account!=='string'||!/^•+[A-Za-z0-9]{0,4}$/.test(reply.account)||typeof reply.journal_account_key!=='string'||!reply.journal_account_key)fail('SESSION_IDENTITY_UNVERIFIED');
  if(s?.contract!==BROKER_SCOPE.sessionContract||s.consent!=='CONSENTED_READ_ONLY'||typeof s.ref!=='string'||!s.ref||s.environment!==reply.environment||s.currency!==reply.currency)fail('SESSION_CONSENT_REQUIRED');
  if(!Number.isFinite(s.started_at)||!Number.isFinite(s.expires_at)||!Number.isFinite(s.verified_at)||s.started_at>now+5||s.verified_at<s.started_at||s.verified_at>now+5||(!allowStale&&now-s.verified_at>45)||s.expires_at<=now||s.expires_at<=s.started_at||(s.persistent===true?s.expires_at-s.verified_at>905:s.expires_at-s.started_at>900))fail('SESSION_EXPIRED');
  if(previous&&(previous.environment!==reply.environment||previous.currency!==reply.currency||previous.server?.toLowerCase()!==reply.server.toLowerCase()||previous.journal_account_key!==reply.journal_account_key||previous.session?.ref!==s.ref))fail('SESSION_IDENTITY_CHANGED');
  return {...reply,readOnly:true,financial_transactions:'DISABLED',deriv_status:DERIV_ACCOUNT_LABEL,ts:s.verified_at,session:{...s}};
}

export function accountPresentation({status,account},now=Date.now()/1000){
  let current=null;
  if(status==='connected'&&account){try{current=verifyExnessSnapshot(account,{expectedMode:account.environment,now});}catch{}}
  return {broker:'EXNESS',mode:current?current.environment.toUpperCase():'UNVERIFIED',identity:current?.account||'WITHHELD',server:current?.server||'UNVERIFIED',currency:current?.currency||'UNVERIFIED',connection:current?'VERIFIED / READ-ONLY':'NOT VERIFIED / RESTRICTED',consent:current?(current.session.persistent===true?'CONSENTED — CONNECTED UNTIL LOGOUT, DISCONNECT OR PC SHUTDOWN':'CONSENTED — READ-ONLY UNTIL '+new Date(current.session.expires_at*1000).toISOString()):'NOT VALID — AUTHENTICATE WITH FRESH CONSENT',verifiedAt:current?new Date(current.session.verified_at*1000).toISOString():'No current successful verification',deriv:DERIV_ACCOUNT_LABEL,transactions:'DISABLED'};
}

export function mountExnessAccountStatus({root,status,interval=setInterval,clear=clearInterval}){
  if(!root)return null;
  function paint(){const view=accountPresentation(status());for(const [key,value]of Object.entries(view)){const node=root.querySelector('[data-account='+key+']');if(node)node.textContent=value;}root.dataset.mode=view.mode;}
  paint();const timer=interval(paint,1000);return {paint,dispose:()=>clear(timer)};
}
