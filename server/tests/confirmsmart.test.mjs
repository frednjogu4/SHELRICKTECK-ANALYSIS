import {setTradingKilled} from '../lib/killswitch.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPatModule } from '../lib/derivpat.js';

/* Mock-only regression: one action attempt, no automatic recovery buys. */

let connCounter = 0;
let buysByConn = {};
let acceptBuysFromConn = 1;   /* connections below this number reject buys */
let rejectFirstBuy = false;   /* per-connection first buy rejects (layer-2 case) */
let wsInstances = [];
let otpCalls = 0;

const fakeFetch = async (url, opts = {}) => {
  if (String(url).endsWith('/options/accounts') && (opts.method || 'GET') === 'GET') {
    return { ok: true, status: 200, json: async () => ({ data: [
      { account_id: 'VRW555', account_type: 'demo', currency: 'USD', balance: 10000, status: 'active' }
    ], meta: { count: 1 } }) };
  }
  if (String(url).includes('/otp')) { otpCalls++; return { ok: true, status: 200, json: async () => ({ websocket_url: 'wss://api.derivws.com/trading/v1/options/ws/demo?otp=T' + otpCalls }) }; }
  return { ok: false, status: 404, json: async () => ({ message: 'unexpected' }) };
};

class SmartMockWS {
  constructor(url) {
    connCounter += 1;
    this.conn = connCounter;
    this.buys = 0;
    this.url = url; this.readyState = 0; this.handlers = {};
    wsInstances.push(this);
    setTimeout(() => { this.readyState = 1; this.handlers.open?.(); }, 5);
  }
  on(ev, fn) { this.handlers[ev] = fn; }
  send(data) {
    const m = JSON.parse(data);
    setTimeout(() => {
      if (m.contracts_for) {
        this.handlers.message?.({ toString: () => JSON.stringify({ req_id:m.req_id, msg_type: 'contracts_for', contracts_for: { available: [] } }) });
      } else if (m.proposal === 1) {
        const ok = m.duration === 15 && m.duration_unit === 'm';
        if (!ok) this.handlers.message?.({ toString: () => JSON.stringify({ req_id:m.req_id, error: { code: 'TradingDurationNotAllowed', message: 'Trading is not offered for this duration.' }, echo_req: m }) });
        else this.handlers.message?.({ toString: () => JSON.stringify({ req_id:m.req_id, msg_type: 'proposal', proposal: { id: 'PRP-C' + this.conn + '-' + Math.random().toString(36).slice(2, 6), ask_price: 10, payout: 19, currency: 'USD' } }) });
      } else if (m.buy) {
        this.buys += 1;
        buysByConn[this.conn] = (buysByConn[this.conn] || 0) + 1; /* recorded in the constructor-scoped closure — sees every connection */
        const reject = (this.conn < acceptBuysFromConn) || (rejectFirstBuy && this.buys === 1);
        if (reject) {
          this.handlers.message?.({ toString: () => JSON.stringify({ req_id:m.req_id, error: { code: 'InvalidContractProposal', message: 'Unknown contract proposal' }, echo_req: m }) });
        } else {
          this.handlers.message?.({ toString: () => JSON.stringify({ req_id:m.req_id, msg_type: 'buy', buy: { contract_id: 500000 + this.conn, buy_price: 10, payout: 19, currency: 'USD' } }) });
        }
      }
    }, 5);
  }
  close() { this.readyState = 3; this.handlers.close?.(); }
  removeListener() {}
  destroy() { this.readyState = 3; this.handlers.close?.(); } /* simulate external recycle */
}

const mk = () => {
  connCounter = 0; buysByConn = {}; acceptBuysFromConn = 1; rejectFirstBuy = false; wsInstances = []; otpCalls = 0;
  return createPatModule({ fetchImpl: fakeFetch, wsImpl: SmartMockWS });
};

const CTX = { accountId: 'VRW555', derivSymbol: 'frxEURUSD', side: 'BUY', amount: 10 };
const quoteOpts = { accountId: 'VRW555', derivSymbol: 'frxEURUSD', side: 'BUY', amount: 10, duration: 15, duration_unit: 'm' };

test('stale quote connection rejects without a buy or automatic reconnect',async()=>{
 const m=mk();const {sid}=await m.createSession('PATX123456','App1');const q=await m.quote(sid,quoteOpts);wsInstances[0].destroy();
 await assert.rejects(m.confirmSmart(sid,q,CTX),{code:'stale_proposal_connection'});
 assert.deepEqual(buysByConn,{});assert.equal(connCounter,1);
});
test('provider rejection is returned after one buy, never re-quoted or retried',async()=>{
 const m=mk();const {sid}=await m.createSession('PATX123456','App1');const q=await m.quote(sid,quoteOpts);rejectFirstBuy=true;
 await assert.rejects(m.confirmSmart(sid,q,CTX),{code:'InvalidContractProposal'});
 assert.equal(buysByConn[1],1);assert.equal(connCounter,1);
});
test('persistent rejection does not force a fresh connection',async()=>{
 const m=mk();const {sid}=await m.createSession('PATX123456','App1');const q=await m.quote(sid,quoteOpts);const otpBefore=otpCalls;acceptBuysFromConn=2;
 await assert.rejects(m.confirmSmart(sid,q,CTX),{code:'InvalidContractProposal'});
 assert.equal(buysByConn[1],1);assert.equal(connCounter,1);assert.equal(otpCalls,otpBefore);
});

test('STOP arriving after a quote blocks the buy at the actual send boundary',async()=>{
 const old=process.env.AURUM_DIAG_KEY;process.env.AURUM_DIAG_KEY='MOCK-TEST-RESET';
 const m=mk();
 try{const {sid}=await m.createSession('PATX123456','App1');const q=await m.quote(sid,quoteOpts);setTradingKilled(true);
 await assert.rejects(m.confirmSmart(sid,q,CTX),{code:'kill_switch'});assert.deepEqual(buysByConn,{});
 }finally{setTradingKilled(false,'MOCK-TEST-RESET');if(old===undefined)delete process.env.AURUM_DIAG_KEY;else process.env.AURUM_DIAG_KEY=old;}
});
