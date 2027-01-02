/** Presentation state for the Command Centre. No broker command or account mutation is accepted. */
import type { PaperHub } from '../paper/hub.ts';
import type { Snapshot } from '../paper/ledger.ts';
import type { ScenarioInput } from '../paper/types.ts';
import { contractOf, quoteToUsd, scenarioMetrics } from '../paper/math.ts';
import { historyView } from '../sniperdashboardmodel.js';
import { commandQuote, commandRisk, validateCommandCosts, validateCommandPaper, type CommandCosts, type CommandRiskValue } from '../../server/lib/snipercommand.js';
import { CommandScanner, type CommandScannerDeps, type CommandScannerSnapshot } from './scanner.ts';
import type { CommandSort } from './workspaces.ts';

/* Internal navigation: 8 sections (professional redesign). Existing module
 * ids are preserved; new ids render workspaces derived from the same
 * scanner/decision services — no parallel data paths. */
export const COMMAND_SECTIONS = [
  {id:'overview-section',label:'COMMAND OVERVIEW',items:[
    ['overview','Sniper Dashboard'],['markets','Market Overview'],['briefing','Intelligence Briefing']]},
  {id:'market-section',label:'MARKET INTELLIGENCE',items:[
    ['monitor','Global Market Monitor'],['scanner','Market Scanner'],['sentiment','Market Sentiment'],['strength','Market Strength']]},
  {id:'signal-section',label:'SIGNAL INTELLIGENCE',items:[
    ['signals','Sniper Signal Monitor'],['crossover','MA Crossover Monitor'],['analysis','AI Signal Analysis'],['mtf','Multi-Timeframe Confirmation'],['details','Signal Details'],['manual','Manual Analysis Centre'],['paper','Paper Execution Centre']]},
  {id:'technical-section',label:'TECHNICAL ANALYSIS',items:[
    ['ema','EMA 9 / EMA 21'],['rsi','RSI'],['macd','MACD'],['atr','ATR'],['volume','Volume Analysis'],['imbalance','Volume Imbalance'],['fvg','Fair Value Gap'],['sweep','Liquidity Sweep'],['bos','Break of Structure'],['structure','Market Structure']]},
  {id:'risk-section',label:'RISK INTELLIGENCE',items:[
    ['risk','Risk Management'],['size','Position Size Calculator'],['rr','Risk-to-Reward'],['sltp','Stop-Loss & Take-Profit Analysis'],['costs','Trading Cost Configuration']]},
  {id:'alerts-section',label:'ALERTS & SURVEILLANCE',items:[
    ['alerts','Sniper Alerts'],['movement','Market Movement Alerts'],['notifications','Signal Notifications'],['expiry','Signal Expiry Monitor']]},
  {id:'research-section',label:'RESEARCH & REPORTS',items:[
    ['history','Signal History'],['performance','Performance Analytics'],['research','Strategy Research'],['reports','Intelligence Reports']]},
  {id:'admin-section',label:'SYSTEM ADMINISTRATION',items:[
    ['health','Market Data Health'],['providers','Provider Connectivity'],['freshness','Data Freshness Monitor'],['diagnostics','System Diagnostics'],['config','Configuration']]},
] as const;
export type CommandModule = (typeof COMMAND_SECTIONS)[number]['items'][number][0];
export const COMMAND_MODULES = COMMAND_SECTIONS.flatMap((section) =>
  section.items.map(([id, name]) => [id, name, ''] as const),
).map(([id, name], i) => [id, name, String(i + 1).padStart(2, '0')] as const);
export function commandSectionOf(module: CommandModule): (typeof COMMAND_SECTIONS)[number] {
  return COMMAND_SECTIONS.find((s) => s.items.some(([id]) => id === module)) ?? COMMAND_SECTIONS[0];
}
export const COST_KEY='sniperCommand.costs.v1';
export const RISK_KEY='sniperCommand.risk.v1';
export interface BrokerInfo {readonly mode:'DEMO'|'REAL'|null;readonly identity:string|null;readonly connection:string;readonly verifiedAt:string|null;readonly source:string;readonly balance:number|null;readonly equity:number|null;readonly currency:string|null}
export interface CommandStoreDeps extends CommandScannerDeps {readonly hub:()=>PaperHub|null;readonly account:()=>BrokerInfo;readonly request:(path:string,options?:{method?:string;body?:unknown;timeoutMs?:number})=>Promise<Response>;readonly hosted:()=>boolean;readonly notify?:(text:string,kind:'good'|'bad'|'warn')=>void}
export interface CostDraft {spreadPips:string;slippagePips:string;commissionPerLot:string;otherCosts:string;acknowledged:boolean}
export interface ManualDraft {symbol:string;tf:string;side:'BUY'|'SELL'|'WAIT';entry:string;stop:string;target:string;lots:string;targetMode:'price'|'rr'|'usd';rr:string;usd:string;entryMode:'MARKET'|'LEVEL';expiry:string}
export interface HistoryRow {id:string;symbol:string;timeframe:string;side:string;at:number;entry:number|null;sl:number|null;tp1:number|null;tp2:number|null;status:string;outcome:readonly [string,string]}
export interface CommandSnapshot {readonly scanner:CommandScannerSnapshot;readonly module:CommandModule;readonly selected:string;readonly detailTf:string;readonly filter:string;readonly search:string;readonly sort:CommandSort;readonly now:number;readonly account:BrokerInfo;readonly paper:Snapshot|null;readonly history:readonly HistoryRow[];readonly historyState:'IDLE'|'LOADING'|'READY'|'UNAVAILABLE';readonly historyError:string;readonly historyRejected:number;readonly nextBefore:number|null;readonly costs:Readonly<Record<string,CommandCosts>>;readonly riskPct:number;readonly manual:ManualDraft;readonly message:string;readonly messageTone:'good'|'bad'|'warn';readonly api:'CHECKING'|'AVAILABLE'|'UNAVAILABLE';readonly apiAt:number|null}
const blankManual=(symbol:string,tf:string):ManualDraft=>({symbol,tf,side:'BUY',entry:'',stop:'',target:'',lots:'0.01',targetMode:'price',rr:'2',usd:'5',entryMode:'MARKET',expiry:'72'});
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const finite=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v);
const n=(v:string):number=>v.trim()?Number(v):NaN;
const text=(e:unknown):string=>(e instanceof Error?e.message:String(e??'Unknown error')).slice(0,180);
export const costKey=(symbol:string,scope='paper'):string=>`${scope}:${symbol}`;
export function costDraft(c:CommandCosts|null):CostDraft {return {spreadPips:c?String(c.spreadPips):'',slippagePips:c?String(c.slippagePips):'',commissionPerLot:c?String(c.commissionPerLot):'',otherCosts:c?String(c.otherCosts):'',acknowledged:!!c};}

export class CommandStore {
  readonly scanner:CommandScanner;
  readonly deps:CommandStoreDeps;
  private listeners=new Set<()=>void>();
  private snapshot:CommandSnapshot|null=null;
  private module:CommandModule='overview';
  private selected='';
  private detailTf='M15';
  private filter='ALL';
  private search='';
  private sort:CommandSort='instrument';
  private history:HistoryRow[]=[];
  private historyState:CommandSnapshot['historyState']='IDLE';
  private historyError='';
  private historyRejected=0;
  private nextBefore:number|null=null;
  private costs:Record<string,CommandCosts>={};
  private riskPct=0.25;
  private manual:ManualDraft;
  private message='';
  private messageTone:CommandSnapshot['messageTone']='good';
  private api:CommandSnapshot['api']='CHECKING';
  private apiAt:number|null=null;
  private hub:PaperHub|null=null;
  private offHub:(()=>void)|null=null;
  private offScanner:(()=>void)|null=null;
  private historyFlight=false;
  private apiFlight=false;
  private timer:unknown=null;
  private disposed=false;
  private running=false;
  constructor(deps:CommandStoreDeps) {
    this.deps=deps;this.scanner=new CommandScanner(deps);this.manual=blankManual(this.scanner.getSnapshot().selected[0]??deps.markets[0]?.display??'XAUUSD',this.scanner.getSnapshot().tf);this.selected=this.manual.symbol;this.detailTf=this.manual.tf;
    try{const raw=JSON.parse(deps.storage?.getItem(COST_KEY)??'{}') as unknown;if(object(raw))for(const [k,v] of Object.entries(raw)){const c=validateCommandCosts(v);if(c.ok&&k.startsWith('paper:'))this.costs[k]=c.value;}}
    catch{/* corrupt settings are ignored, never silently applied */}
    try{const raw=JSON.parse(deps.storage?.getItem(RISK_KEY)??'null') as unknown;if(object(raw)&&finite(raw.riskPct)&&raw.riskPct>0&&raw.riskPct<=5)this.riskPct=raw.riskPct;}catch{/* defaults are explicit in UI */}
    this.offScanner=this.scanner.subscribe(()=>this.emit());
  }
  readonly subscribe=(fn:()=>void):()=>void=>{this.listeners.add(fn);return()=>{this.listeners.delete(fn);};};
  readonly getSnapshot=():CommandSnapshot=>this.snapshot??(this.snapshot={scanner:this.scanner.getSnapshot(),module:this.module,selected:this.selected,detailTf:this.detailTf,filter:this.filter,search:this.search,sort:this.sort,now:this.deps.now(),account:this.deps.account(),paper:this.hub?.ledger.getSnapshot()??null,history:this.history,historyState:this.historyState,historyError:this.historyError,historyRejected:this.historyRejected,nextBefore:this.nextBefore,costs:this.costs,riskPct:this.riskPct,manual:this.manual,message:this.message,messageTone:this.messageTone,api:this.api,apiAt:this.apiAt});
  private emit():void {this.snapshot=null;for(const fn of this.listeners)fn();}
  start():void {if(this.running)return;this.running=true;this.scanner.start();this.loadHistory(false);this.health();if(this.timer===null)this.timer=this.deps.setInterval(()=>{if(this.disposed)return;this.hub?.tick();this.emit();},5_000);}
  private paperHub():PaperHub|null {if(!this.hub){this.hub=this.deps.hub();if(this.hub)this.offHub=this.hub.ledger.subscribe(()=>this.emit());}return this.hub;}
  ensurePaper():void {this.paperHub();this.emit();}
  open(module:CommandModule):void {if(!COMMAND_MODULES.some(m=>m[0]===module))return;this.module=module;if(module==='paper'||module==='manual'||module==='performance'||module==='size')this.ensurePaper();if(module==='history'||module==='performance'||module==='reports')this.loadHistory(false);
    const evidenceModules: readonly CommandModule[]=['analysis','mtf','details','markets','monitor','signals','crossover','briefing','ema','rsi','macd','atr','volume','imbalance','fvg','sweep','bos','structure','sentiment','strength','rr','sltp','expiry','notifications','movement','freshness'];
    if(evidenceModules.includes(module))this.scanner.inspect(this.selected);this.emit();}
  select(symbol:string):void {if(!this.deps.markets.some(m=>m.display===symbol))return;this.selected=symbol;this.scanner.inspect(symbol);this.emit();}
  setDetailTf(tf:string):void {if(!['D1','H4','H2','H1','M30','M15','M5','M1'].includes(tf))return;this.detailTf=tf;this.emit();}
  setFilter(filter:string):void {this.filter=filter;this.emit();}
  setSearch(search:string):void {this.search=search.slice(0,40);this.emit();}
  setSort(sort:string):void {if(sort==='instrument'||sort==='signal'||sort==='confidence'||sort==='rr'){this.sort=sort;this.emit();}}
  /** Reset scanner view filters (status, search, sort). Market selection is kept. */
  resetFilters():void {this.filter='ALL';this.search='';this.sort='instrument';this.emit();}
  setRisk(v:number):boolean {if(!finite(v)||v<=0||v>5)return false;this.riskPct=v;try{this.deps.storage?.setItem(RISK_KEY,JSON.stringify({riskPct:v}));}catch{this.flash('Risk setting could not be stored; it applies to this visit.','warn');}this.emit();return true;}
  setManual(p:Partial<ManualDraft>):void {this.manual={...this.manual,...p};this.emit();}
  useSignal(symbol:string):void {const r=this.scanner.getSnapshot().rows.find(x=>x.market.display===symbol);if(!r?.decision)return;const d=r.decision;this.manual={...this.manual,symbol,tf:d.tf,side:d.direction,entry:d.entry===null?'':String(d.entry),stop:d.sl===null?'':String(d.sl),target:d.tp===null?'':String(d.tp)};this.open('manual');}
  costsFor(symbol:string):CommandCosts|null {return this.costs[costKey(symbol)]??null;}
  saveCosts(symbol:string,draft:CostDraft):boolean {const v=validateCommandCosts({spreadPips:n(draft.spreadPips),slippagePips:n(draft.slippagePips),commissionPerLot:n(draft.commissionPerLot),otherCosts:n(draft.otherCosts),acknowledged:draft.acknowledged});if(!v.ok){this.flash(v.errors.join(' '),'bad');return false;}this.costs={...this.costs,[costKey(symbol)]:v.value};try{if(!this.deps.storage){this.flash('Browser storage is unavailable; costs apply to this visit only.','warn');}else this.deps.storage.setItem(COST_KEY,JSON.stringify(this.costs));}catch{this.flash('Costs could not be stored; they apply to this visit only.','warn');}this.flash('Costs saved for '+symbol+' · PAPER account only.');this.emit();return true;}
  flash(message:string,tone:CommandSnapshot['messageTone']='good'):void {this.message=message;this.messageTone=tone;this.emit();this.deps.notify?.(message,tone);}
  risk(symbol:string,entry:number,stop:number,target:number,side:string):{ok:boolean;errors:readonly string[];value:CommandRiskValue|null;spec:string} {
    const hub=this.paperHub(),m=this.deps.markets.find(x=>x.display===symbol);const spec=m?contractOf(symbol,m.digits):null;
    if(!hub||!spec)return {ok:false,errors:['Paper simulation or instrument contract assumptions are unavailable.'],value:null,spec:'Unavailable'};
    const ref=this.quote(symbol),conv=ref.price===null?{factor:null}:quoteToUsd(spec,ref.price,p=>{const q=this.quote(p);return q.state==='LIVE'?q.price:null;});
    const c=this.costsFor(symbol);if(!c)return {ok:false,errors:['Configure and confirm all costs for '+symbol+' before sizing.'],value:null,spec:spec.label};
    if(conv.factor===null)return {ok:false,errors:['A fresh quote and verified USD conversion are required for sizing.'],value:null,spec:spec.label};
    const r=commandRisk({side,entry,stop,target,balance:hub.ledger.getSnapshot().portfolio.balance,riskPct:this.riskPct,costs:c,spec:{units:spec.units,pip:spec.pip,conversion:conv.factor}});return {...r,spec:spec.label};
  }
  quote(symbol:string):ReturnType<typeof commandQuote> {const m=this.deps.markets.find(x=>x.display===symbol);if(!m)return commandQuote(null,this.deps.now());const broker=this.scanner.liveQuote(symbol);if(broker.state==='LIVE'&&broker.bid!==null&&broker.ask!==null)return broker;return commandQuote(this.deps.quote(m.symbol),this.deps.now());}
  metrics(symbol:string,input:ScenarioInput):ReturnType<typeof scenarioMetrics>|null {const hub=this.paperHub(),m=this.deps.markets.find(x=>x.display===symbol),c=this.costsFor(symbol);if(!hub||!m||!c)return null;const spec=contractOf(symbol,m.digits),q=this.quote(symbol);if(!spec||q.price===null)return null;return scenarioMetrics(input,q.price,spec,c,hub.ledger.getSnapshot().portfolio.balance,p=>{const x=this.quote(p);return x.state==='LIVE'?x.price:null;});}
  async createPaper(d:ManualDraft):Promise<boolean> {
    const hub=this.paperHub();if(!hub){this.flash('The independent paper ledger is unavailable. No action was taken.','bad');return false;}
    const q=this.quote(d.symbol),c=this.costsFor(d.symbol);
    const raw={symbol:d.symbol,timeframe:d.tf,side:d.side,entry:n(d.entry),stop:n(d.stop),target:n(d.target),lots:n(d.lots),entryMode:d.entryMode,expiryHours:n(d.expiry),quote:q,costs:c};
    const v=validateCommandPaper(raw,this.deps.now());if(!v.ok){this.flash(v.errors.join(' '),'bad');return false;}
    try{const resp=await this.deps.request('/api/sniper/command/validate',{method:'POST',body:{kind:'paper',input:raw},timeoutMs:8_000});if(resp.ok){const body:unknown=await resp.json();if(!object(body)||body.ok!==true||!object(body.value)){this.flash('The validation API returned an invalid response. No scenario was recorded.','bad');return false;}}else if(resp.status===422){const body:unknown=await resp.json().catch(()=>null);this.flash(object(body)&&Array.isArray(body.errors)?body.errors.map(String).join(' '):'The server refused paper validation.','bad');return false;}}
    catch{/* browser validation remains explicit; the paper ledger is local and records this scope */}
    const fresh=this.quote(d.symbol);if(fresh.state!=='LIVE'||fresh.price===null){this.flash('Quote expired while validating. No scenario was recorded.','bad');return false;}
    const s:ScenarioInput={symbol:d.symbol,timeframe:d.tf,dir:v.value.side,entry:v.value.entry,stop:v.value.stop,target:v.value.target,lots:v.value.lots,entryMode:v.value.entryMode,expiryHours:v.value.expiryHours,description:'Manual Command Centre paper scenario',evidence:'Independent PAPER simulation; no broker order.'};
    const ledgerQuote={symbol:d.symbol,price:fresh.price,at:fresh.at??0,state:'LIVE' as const,provider:fresh.source||'Verified market quote'};
    const r=hub.ledger.createScenario(s,ledgerQuote,v.value.costs,{origin:'MANUAL',conditions:'Independent PAPER simulation. Costs explicitly configured for '+d.symbol+'. No broker order.',key:null});
    if(!r.ok){this.flash(r.errors.join(' '),'bad');return false;}
    this.flash('Paper scenario '+r.value.id+' recorded. No broker order was sent.');this.emit();return true;
  }
  closePaper(id:string):void {const hub=this.paperHub(),p=hub?.ledger.position(id);if(!hub||!p)return;const q=this.quote(p.symbol);const result=hub.ledger.close(id,q.state==='LIVE'&&q.price!==null?{symbol:p.symbol,price:q.price,at:q.at??0,state:'LIVE',provider:q.source}:null,'Ended in the Command Centre (paper only)');this.flash(result.ok?'Paper position closed in simulation only.':result.errors.join(' '),result.ok?'good':'bad');}
  async loadHistory(older=false):Promise<void> {
    if(this.historyFlight||(older&&this.nextBefore===null))return;this.historyFlight=true;this.historyState='LOADING';this.emit();
    try{const r=await this.deps.request('/api/sniper/signals/history?limit=100'+(older&&this.nextBefore!==null?'&before='+this.nextBefore:''),{timeoutMs:12_000});const b:unknown=await r.json().catch(()=>null);if(!r.ok||!object(b)||!Array.isArray(b.signals))throw new Error(this.deps.hosted()||r.status===404||r.status===501?'Durable signal history is available in the PC app only. The existing records were not changed.':'Signal history unavailable (HTTP '+r.status+'). Existing records were not changed.');const v=historyView(b.signals);this.history=older?[...this.history,...v.rows as HistoryRow[]]:v.rows as HistoryRow[];this.history=[...new Map(this.history.map(x=>[x.id,x])).values()].sort((a,b)=>b.at-a.at);this.historyRejected=v.rejected;this.nextBefore=finite(b.nextBefore)?b.nextBefore:null;this.historyState='READY';this.historyError='';}
    catch(e){this.historyState='UNAVAILABLE';this.historyError=text(e);}
    finally{this.historyFlight=false;this.emit();}
  }
  async health():Promise<void> {if(this.apiFlight)return;this.apiFlight=true;try{const r=await this.deps.request('/api/sniper/command/health',{timeoutMs:8_000});const b:unknown=await r.json().catch(()=>null);if(!r.ok||!object(b)||b.ok!==true||b.mode!=='ANALYSIS_ONLY'||b.executionEnabled!==false)throw new Error('Invalid command API health response.');this.api='AVAILABLE';this.apiAt=this.deps.now();}catch{this.api='UNAVAILABLE';}finally{this.apiFlight=false;this.emit();}}
  dispose():void {this.disposed=true;this.running=false;this.scanner.dispose();if(this.timer!==null)this.deps.clearInterval(this.timer);this.offHub?.();this.offScanner?.();this.listeners.clear();}
}
