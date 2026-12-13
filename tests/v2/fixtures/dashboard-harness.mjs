import {JSDOM} from 'jsdom';
import {readFileSync} from 'node:fs';
import {renderMarketEvidence} from '../../../public/v2/evidence-panel.js';
import {renderWorkflow,withdrawDashboard} from '../../../public/v2/workflow.js';
// Entirely simulated HTTP data, not a broker or a market performance record.
export async function dashboardHarness(t,{source=readFileSync('public/v2/dashboard.js','utf8'),html=readFileSync('public/v2/index.html','utf8')}={}){
 const dom=new JSDOM(html,{url:'http://localhost/v2/',runScripts:'outside-only'});t?.after(()=>dom.window.close());
 const w=dom.window,now=Date.now(),requests=[],timers=[];
 const status={now,csrf:'fixture-csrf',release:null,config:{risk:{riskPerTradePercent:.25,dailyLossPercent:1}},gates:{brokerDemoDaysVerified:0,requiredDemoDays:7,syntheticOrders:1},feed:{status:'CONNECTED',quotes:{XAUUSD:{last:100,at:now}},candles:{M1:[{open:99,close:100,high:101,low:98}]}},halted:false,reconciliationRequired:false,analysisPaused:false,session:null,account:{dailyLoss:0,dayStartEquity:10000,positions:1,consecutiveLosses:0,synthetic:true},position:{pair:'XAUUSD',direction:'BUY',status:'OPEN',units:1,entry:100,sl:99,tp1:102,tp2:103},signals:[{pair:'XAUUSD',stream:'LIVE_PUBLIC',timeframe:'M1',direction:'BUY',entry:100,sl:99,tp1:102,tp2:103,confidence:7,confirmations:['TEST'],reason:'FIXTURE',timestamp:now}],events:[],marketAnalysis:null};
 let next=()=>Response.json(status);
 w.fetch=async(url,options)=>{requests.push({url,options});return next(url,options);};
 w.AbortSignal=AbortSignal;w.renderMarketEvidence=renderMarketEvidence;w.renderWorkflow=renderWorkflow;w.withdrawDashboard=withdrawDashboard;
 w.setInterval=(fn,ms)=>{timers.push({fn,ms});return timers.length;};
 await w.eval('(async()=>{'+source.replace(/^import .*;\n/gm,'')+'\n})()');
 return {dom,doc:w.document,status,requests,setResponse:fn=>{next=fn;},refresh:()=>timers.find(t=>t.ms===1500).fn()};
}
