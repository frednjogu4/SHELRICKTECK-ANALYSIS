/** The Command Centre scan loop: independent orchestration, the existing decision engine, no order path. */
import { MARKETS } from '../manual/store.ts';
import { evidenceFrom, type EvidenceTf, type TfEvidence } from '../sniperdesk/engine.ts';
import { decide, isSelectableTf, planTfs, type SelectableTf, type SniperDecision } from '../sniperdesk/decision.ts';
import { loadPerf, loadPrefs, recordSignal, resolveSignals, savePerf, savePrefs, signalKey, type PerfRecord } from '../sniperdesk/scanstate.ts';
import { commandQuote, COMMAND_QUOTE_MS, type CommandQuote } from '../../server/lib/snipercommand.js';

export const COMMAND_CONCURRENCY = 3;
export const COMMAND_REQUESTS = 4;
/** Minimum interval between scan cycles per primary timeframe — the canonical
 * refresh cadence mirrored from server/lib/marketdata/timeframes.js (MD_REFRESH_MS;
 * H2 interpolated). A cycle never overlaps the previous one, and the next cycle is
 * also pulled to the next candle close of the selected timeframe. */
export const COMMAND_REFRESH_MS: Readonly<Record<SelectableTf,number>> = { M1: 10_000, M5: 15_000, M15: 30_000, M30: 45_000, H1: 90_000, H2: 120_000, H4: 240_000, D1: 600_000 };
const TFS: readonly SelectableTf[] = ['D1','H4','H2','H1','M30','M15','M5','M1'];
const SECONDS: Readonly<Record<SelectableTf,number>> = {D1:86400,H4:14400,H2:7200,H1:3600,M30:1800,M15:900,M5:300,M1:60};
const object = (v: unknown): v is Record<string,unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e ?? 'Unknown error')).slice(0,180);
export interface CommandMarket { readonly display:string; readonly symbol:string; readonly category:string; readonly name:string; readonly digits:number }
export interface CommandRow { readonly market:CommandMarket; readonly state:'QUEUED'|'SCANNING'|'READY'|'FAILED'; readonly decision:SniperDecision|null; readonly analysis:unknown; readonly evidence:readonly TfEvidence[]; readonly quote:CommandQuote; readonly at:number|null; readonly error:string; readonly attempts:number }
export interface CommandScannerSnapshot { readonly selected:readonly string[]; readonly tf:SelectableTf; readonly running:boolean; readonly paused:boolean; readonly scanning:boolean; readonly startedAt:number|null; readonly finishedAt:number|null; readonly nextAt:number|null; readonly rows:readonly CommandRow[]; readonly diagnostics:readonly {display:string;error:string;at:number}[]; readonly perf:readonly PerfRecord[]; readonly lastError:string; readonly requests:number }
export interface CommandScannerDeps {
  readonly markets:readonly CommandMarket[];
  readonly analyze:(symbol:string,tf:string)=>Promise<unknown>;
  readonly quote:(symbol:string)=>unknown;
  readonly brokerQuotes?:(symbols:readonly string[])=>Promise<unknown>;
  readonly storage:Storage|null;
  readonly now:()=>number;
  readonly setInterval:(fn:()=>void,ms:number)=>unknown;
  readonly clearInterval:(id:unknown)=>void;
  readonly setTimeout?:(fn:()=>void,ms:number)=>unknown;
  readonly clearTimeout?:(id:unknown)=>void;
}

/** Per-symbol/timeframe in-flight dedupe and a bounded global request queue. */
class Requests {
  private active = 0;
  private queue: { run:()=>void }[] = [];
  private pending = new Map<string,Promise<unknown>>();
  private readonly deps:CommandScannerDeps;
  constructor(deps:CommandScannerDeps) {this.deps=deps;}
  get size():number { return this.active; }
  get(symbol:string,tf:string):Promise<unknown> {
    const key=symbol+'|'+tf, hit=this.pending.get(key); if(hit)return hit;
    const p=new Promise<unknown>((resolve,reject)=>{
      const job=()=>{
        this.active++;let done=false;
        const finish=(ok:boolean,value:unknown)=>{if(done)return;done=true;(this.deps.clearTimeout ?? globalThis.clearTimeout)(timer as number);this.active--;if(ok)resolve(value);else reject(value);this.pump();};
        const timer=(this.deps.setTimeout ?? globalThis.setTimeout)(()=>finish(false,new Error('Analysis timed out after 20 seconds.')),20_000);
        Promise.resolve().then(()=>this.deps.analyze(symbol,tf)).then(v=>finish(true,v),e=>finish(false,e));
      };
      this.queue.push({run:job}); this.pump();
    });
    this.pending.set(key,p);
    void p.then(()=>this.pending.delete(key),()=>this.pending.delete(key));
    return p;
  }
  private pump():void { while(this.active<COMMAND_REQUESTS && this.queue.length) this.queue.shift()?.run(); }
}

export class CommandScanner {
  private readonly deps:CommandScannerDeps;
  private readonly req:Requests;
  private readonly listeners=new Set<()=>void>();
  private readonly rows=new Map<string,CommandRow>();
  private readonly diagnostics=new Map<string,{display:string;error:string;at:number}>();
  private readonly known=new Set<string>();
  private selected:string[]=[];
  private tf:SelectableTf='M15';
  private minRR=2;
  private running=false;
  private paused=false;
  private scanning=false;
  private generation=0;
  private startedAt:number|null=null;
  private finishedAt:number|null=null;
  private nextAt:number|null=null;
  private lastError='';
  private timer:unknown=null;
  private perf:PerfRecord[];
  private snapshot:CommandScannerSnapshot|null=null;
  private prefs:ReturnType<typeof loadPrefs>;
  private brokerInFlight=false;
  private broker=new Map<string,unknown>();
  private detail=new Map<string,{at:number;data:Partial<Record<SelectableTf,unknown>>;loading:boolean}>();
  constructor(deps:CommandScannerDeps) {
    this.deps=deps;this.req=new Requests(deps);this.known=new Set(deps.markets.map(m=>m.display));
    this.prefs=loadPrefs(deps.storage,[...this.known]);this.selected=this.prefs.selected.filter(s=>this.known.has(s));this.tf=this.prefs.tf;this.minRR=this.prefs.minRR;this.perf=loadPerf(deps.storage);
    for(const d of this.selected){const m=this.market(d);if(m)this.rows.set(d,this.blank(m));}
  }
  readonly subscribe=(fn:()=>void):()=>void=>{this.listeners.add(fn);return()=>{this.listeners.delete(fn);};};
  readonly getSnapshot=():CommandScannerSnapshot=>this.snapshot ?? (this.snapshot={selected:[...this.selected],tf:this.tf,running:this.running,paused:this.paused,scanning:this.scanning,startedAt:this.startedAt,finishedAt:this.finishedAt,nextAt:this.nextAt,rows:[...this.rows.values()],diagnostics:[...this.diagnostics.values()],perf:this.perf,lastError:this.lastError,requests:this.req.size});
  private emit():void {this.snapshot=null;for(const fn of this.listeners)fn();}
  private market(d:string):CommandMarket|null {return this.deps.markets.find(m=>m.display===d)??null;}
  private blank(m:CommandMarket):CommandRow {return {market:m,state:'QUEUED',decision:null,analysis:null,evidence:[],quote:this.quote(m),at:null,error:'',attempts:0};}
  private save():void {this.prefs={...this.prefs,selected:[...this.selected],tf:this.tf,minRR:this.minRR};if(!savePrefs(this.deps.storage,this.prefs))this.lastError='Scanner preferences could not be stored; they apply to this visit only.';}
  setMarkets(list:readonly string[]):void {this.selected=[...new Set(list.filter(d=>this.known.has(d)))];for(const d of [...this.rows.keys()])if(!this.selected.includes(d)){this.rows.delete(d);this.diagnostics.delete(d);}for(const d of this.selected){const m=this.market(d);if(m&&!this.rows.has(d))this.rows.set(d,this.blank(m));}this.save();this.emit();if(this.running&&!this.paused&&!this.scanning)this.scan();}
  setTimeframe(tf:string):boolean {if(!isSelectableTf(tf))return false;if(this.tf===tf)return true;this.tf=tf;for(const [d,r] of this.rows){const m=r.market;this.rows.set(d,{...this.blank(m),quote:r.quote});}this.save();this.emit();if(this.running&&!this.paused&&!this.scanning)this.scan();return true;}
  setMinRR(n:number):void {if(!Number.isFinite(n)||n<1||n>5)return;this.minRR=n;this.save();if(this.running&&!this.paused&&!this.scanning)this.scan();}
  start():void {if(this.running)return;this.running=true;this.paused=false;this.emit();void this.refreshQuotes();this.scan();if(this.timer===null)this.timer=this.deps.setInterval(()=>this.tick(),5_000);}
  pause():void {this.paused=true;this.emit();}
  resume():void {this.paused=false;this.emit();if(this.running&&!this.scanning)this.scan();}
  stop():void {this.running=false;this.paused=false;if(this.timer!==null)this.deps.clearInterval(this.timer);this.timer=null;this.generation++;this.scanning=false;this.emit();}
  refresh():boolean {return this.scan(true);}
  tick():void {this.refreshQuotes();if(this.running&&!this.paused&&this.nextAt!==null&&this.deps.now()>=this.nextAt&&!this.scanning)this.scan();}
  private quote(m:CommandMarket):CommandQuote {
    const b=this.broker.get(m.display);const broker=commandQuote(b,this.deps.now());if(broker.state==='LIVE'&&broker.bid!==null&&broker.ask!==null)return {...broker,source:broker.source||'Broker quote (read-only)'};
    return commandQuote(this.deps.quote(m.symbol),this.deps.now());
  }
  /** Read-only broker-first quote for the store (paper sizing/close). Same freshness gate as the scan. */
  liveQuote(display:string):CommandQuote {const m=this.market(display);return m?this.quote(m):commandQuote(null,this.deps.now());}
  private refreshQuotes():Promise<void> {
    for(const [d,r] of this.rows){const q=this.quote(r.market);if(q.state!==r.quote.state||q.at!==r.quote.at||q.price!==r.quote.price)this.rows.set(d,{...r,quote:q});}
    this.emit();
    if(!this.deps.brokerQuotes||this.brokerInFlight||!this.selected.length)return Promise.resolve();
    this.brokerInFlight=true;
    return Promise.resolve().then(()=>this.deps.brokerQuotes?.(this.selected.map(d=>this.market(d)?.symbol??d))).then(raw=>{
      const list=object(raw)&&Array.isArray(raw.quotes)?raw.quotes:[];
      for(const row of list){if(!object(row))continue;const requested=typeof row.requested_symbol==='string'?row.requested_symbol:typeof row.symbol==='string'?row.symbol:'';const m=this.deps.markets.find(x=>x.symbol===requested||x.display===requested||x.symbol.replace('/','')===requested);if(m)this.broker.set(m.display,row);}
      for(const [d,r] of this.rows)this.rows.set(d,{...r,quote:this.quote(r.market)});this.emit();
    },e=>{this.lastError=errorText(e);this.emit();}).finally(()=>{this.brokerInFlight=false;});
  }
  private async one(m:CommandMarket,tf:SelectableTf,generation:number):Promise<void> {
    if(generation!==this.generation||!this.selected.includes(m.display))return;
    const prev=this.rows.get(m.display);
    this.rows.set(m.display,{...(prev??this.blank(m)),state:'SCANNING',error:''});this.emit();
    try{
      let selected:unknown;try{selected=await this.req.get(m.symbol,tf);}catch(e){selected={status:'UNAVAILABLE',detail:errorText(e)};}
      const essential=evidenceFrom(tf as EvidenceTf,selected);
      const evidence:TfEvidence[]=[essential];
      if(essential.status==='AVAILABLE'){
        const context=await Promise.all(planTfs(tf).filter(t=>t!==tf).map(async t=>{try{return evidenceFrom(t,await this.req.get(m.symbol,t));}catch(e){return evidenceFrom(t,{status:'UNAVAILABLE',detail:errorText(e)});}}));evidence.push(...context);
      }
      if(generation!==this.generation||!this.selected.includes(m.display))return;
      const q=this.quote(m);
      const quote=q.state==='LIVE'?{bid:q.bid,ask:q.ask,at:q.at,price:q.price,source:q.bid!==null&&q.ask!==null?'BROKER_QUOTE' as const:'MARKET_QUOTE' as const}:null;
      const d=decide({symbol:m.symbol,tf,evidence,quote,minRR:this.minRR,now:this.deps.now(),allowLastClose:false});
      if(d.essentialMissing)this.diagnostics.set(m.display,{display:m.display,error:d.essentialMissing,at:this.deps.now()});else this.diagnostics.delete(m.display);
      this.rows.set(m.display,{market:m,state:'READY',decision:d,analysis:selected,evidence,quote:q,at:this.deps.now(),error:d.essentialMissing??'',attempts:(prev?.attempts??0)+1});
      const chart=evidence.find(x=>x.tf===tf)?.chart??[];this.perf=resolveSignals(this.perf,m.display,tf,chart);
      if(d.at!==null&&!d.essentialMissing)this.perf=recordSignal(this.perf,{id:signalKey(m.display,tf,d.direction,d.at),display:m.display,tf,direction:d.direction,at:d.at,entry:d.entry,sl:d.sl,tp:d.tp,score:d.confidence,models:d.models.map(x=>({id:x.id,vote:x.vote}))});
      savePerf(this.deps.storage,this.perf);
    }catch(e){if(generation!==this.generation)return;const text=errorText(e);this.diagnostics.set(m.display,{display:m.display,error:text,at:this.deps.now()});this.rows.set(m.display,{market:m,state:'FAILED',decision:null,analysis:null,evidence:[],quote:this.quote(m),at:this.deps.now(),error:text,attempts:(prev?.attempts??0)+1});}
    finally{if(generation===this.generation)this.emit();}
  }
  scan(force=false):boolean {
    if(this.scanning||!this.selected.length||(this.paused&&!force))return false;
    void this.refreshQuotes();
    this.scanning=true;this.startedAt=this.deps.now();this.finishedAt=null;const generation=++this.generation,tf=this.tf,list=[...this.selected];let i=0;this.emit();
    const worker=async()=>{while(i<list.length&&generation===this.generation){const d=list[i++];const m=d?this.market(d):null;if(m)await this.one(m,tf,generation);}};
    void Promise.all(Array.from({length:Math.min(COMMAND_CONCURRENCY,list.length)},worker)).then(()=>{
      if(generation!==this.generation)return;this.scanning=false;this.finishedAt=this.deps.now();const step=SECONDS[this.tf]*1000;const boundary=Math.floor(this.finishedAt/step)*step+step+2_000;this.nextAt=Math.min(this.finishedAt+(COMMAND_REFRESH_MS[this.tf]??60_000),boundary);this.emit();
    });
    return true;
  }
  /** Independent detail loader; all eight timeframes, with bounded in-flight requests. */
  inspect(display:string):void {
    const m=this.market(display);if(!m)return;const hit=this.detail.get(display),now=this.deps.now();if(hit&&(hit.loading||now-hit.at<60_000))return;
    const entry={at:now,data:{...(hit?.data??{})} as Partial<Record<SelectableTf,unknown>>,loading:true};this.detail.set(display,entry);
    void Promise.all(TFS.map(async tf=>{try{entry.data[tf]=await this.req.get(m.symbol,tf);}catch(e){entry.data[tf]={status:'UNAVAILABLE',detail:errorText(e)};}this.emit();})).then(()=>{entry.loading=false;entry.at=this.deps.now();this.emit();});
  }
  frames(display:string):Partial<Record<SelectableTf,unknown>> {return this.detail.get(display)?.data??{};}
  quoteAge():number {return COMMAND_QUOTE_MS;}
  dispose():void {this.stop();this.listeners.clear();}
}

/** Preserve the existing scanner selection and catalogue without mounting its legacy broker controls. */
export function commandMarkets(catalogue:readonly {s:string;n:string;d?:number}[]):CommandMarket[] {
  const by=new Map(catalogue.map(i=>[i.s,i]));
  return MARKETS.map(m=>{const c=by.get(m.symbol);return {display:m.display,symbol:m.symbol,category:m.category,name:c?.n??m.name??m.display,digits:typeof c?.d==='number'?c.d:m.category==='Forex'?(m.display.endsWith('JPY')?3:5):2};});
}
