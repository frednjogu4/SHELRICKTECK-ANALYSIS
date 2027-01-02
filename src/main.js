import {mountSniperSimulationPanel} from './snipersimulationpanel.js';
import {BROKER_SCOPE} from '../server/lib/brokerscope.js';
import {mountExnessAccountStatus,accountPresentation} from './exnessaccount.js';
let exnessDemoAuto = null;
import {mountPaperReplayPanel} from './paperreplaypanel.js';
import {initSettingsPanels} from './tradingcommand.js';
import {verifiedMt5Account,derivSnapshotIdentity} from './readonlydiagnostics.js';
import {createSignalLease,signalLeaseState,entryTimeText} from './signallease.js';
const revokedSignalLeases = new Set();
let selectedSignalLease = null;
import {systemStatus,paintSystemStatus} from './systemstatus.js';
import {mountSniperDashboard} from './sniperdashboard.js';
import {mountSignalAnalyzer} from './signalanalyzer.js';
import {mountMarketScanner} from './scanner/mount.tsx';
import {mountCommandCentre} from './command/mount.tsx';
import {mountManualCentre} from './manual/mount.tsx';
import {createManualStore} from './manual/mount.tsx';
import {createPortfolioStore,mountPortfolio} from './portfolio/mount.tsx';
import {mountAutoTradePanel} from './autotradepanel.js';
import {mountRiskLimitsPanel} from './risklimitspanel.js';
import {mountSniperDesk} from './sniperdesk/desk.ts';
import {mountSniperScanner} from './sniperdesk/scanner.ts';
import {mountSniperShell} from './sniperdesk/shell.ts';
import {mountSniperCommand} from './snipercommand/mount.tsx';
import {commandMarkets} from './snipercommand/scanner.ts';
import {rowStatus as sniperRowStatus} from './snipercommand/ui.tsx';
import {mountWatchlist} from './watch/mount.tsx';
import {mountSniperHost} from './sniperwatch/host.ts';
import {MARKETS as MANUAL_MARKETS} from './manual/store.ts';
import {mountNewsIntel} from './news/mount.tsx';
import {mountSniperAlerts} from './alerts/mount.tsx';
import {mountStrategyBuilder} from './strategy/mount.tsx';
import {mountStrengthMatrix} from './strategy/matrixmount.tsx';
import {mountChartDesk} from './chartdesk/mount.tsx';
import {techCardOf, techRank, techMatches, techSummary} from './proscalper/technical.ts';
import {createPaperHub} from './paper/hub.ts';
import {mountSettingsCentre} from './settingscentre/mount.tsx';
import {mountSystemUpdates} from './updates/mount.tsx';
import {mountIntelCentre} from './intel/mount.tsx';
import {ControlRuntime} from './controlcentre/runtime.ts';
import { createDriveBackupClient } from './drivebackup.js';
import {mountControlCentre} from './controlcentre/mount.tsx';
import {mountMarketStateCentre} from './marketstate/mount.tsx';
import {mountCalcLab, storedCalcLabMode} from './calclab/mount.tsx';
import {mountProScalper, storedProScalperMode} from './proscalper/mount.tsx';
import {loadPrefs as loadMarketStatePrefs} from './marketstate/config.ts';
import {createIntelPort,createChartPort} from './controlcentre/adapters.ts';
import {ScStore} from './settingscentre/store.ts';
import {setNotificationPolicy} from './notify.js';
import {currentSession as sniperAlertSession} from './news/time.ts';
import {createSignalSubscription} from './snipersignalstream.js';
import {playSignalChime,CHIME_QUICK_KEY,chimeQuickEnabled} from './notify.js';
import {buildAnalysis,historyRows,SA_TIMEFRAMES,SA_CANDLE_COUNT} from './signalanalyzermodel.js';
import {withDeadline} from './asyncguard.js';
import {buildMultiTimeframeAnalysis} from './signalanalyzermtfmodel.js';
import {buildPreNewsAdvisories,selectPreNewsUpdates,preNewsText} from './prenews.js';
import {captureViewLease} from './viewlease.js';
import {initPlatformWorkspace} from './platformworkspace.js';
import {groupOf,crumbOf,subnavOf,hashOf,viewFromHash,parseCollapsed,NAV_GROUPS,DEFAULT_COLLAPSED,groupVisible} from './navmodel.js';
import {mountAnalysisHistory} from './analysishistory/mount.tsx';
import {mountCoveragePanel,mountSignalsPanel} from './marketcoverage/mount.tsx';
import {initHybridMonitor} from './hybridmonitor.js';
import { formatMt5ConnectionError } from './mt5connectionerror.js';
import { redact, safeText } from '../server/lib/bridgediagnostics.js';
function safeConsoleError(label){if(typeof console!=='undefined'&&console.error)console.error(label,'[EXCEPTION_SUPPRESSED]');}
import { mountMt5IdentityInspector } from './mt5identityinspector.js';
import { RELEASE_POLICY, installReadOnlyControls, assertExecutionAvailable } from './releasepolicy.js';
installReadOnlyControls(document);
import { localFetch, setLocalSessionReady } from './localfetch.js';
import { localManualAvailable, localManualCapability, localManualLimitsText, isLocalAppOrigin } from './localmanual.js';
import { createAuditLog, createConsentWindow, exnessCard, derivCard, statusRows, continueGate, exnessRecovery, maskIdentifier } from './authconnect.js';
import { atrUnitFromReading, riskTemplateLevels, templateEntry, TEMPLATE_STOP_ATR } from './levelstemplate.js';
// Owner-authorized local manual scope: describe it truthfully on the PC-local app only.
{
  const consent=document.getElementById('mt5SessionConsent');
  if(consent&&isLocalAppOrigin()&&consent.parentElement?.lastChild?.nodeType===3){
    consent.parentElement.lastChild.textContent=' I consent to this Exness verification session (on this PC it stays connected until you log out, disconnect or switch the PC off). Connecting authorizes no trade: in this PC-local app every manual order and close needs its own explicit confirmation, and automatic trading stays OFF until you switch it on with its typed phrase.';
  }
  const notice=document.getElementById('rollbackNotice');
  const baseline=notice?.textContent||'';
  const paintNotice=()=>{
    if(!notice)return;
    const cap=localManualCapability();
    notice.textContent=cap?'30 November 2026 application baseline · Manual Exness market orders and closes are enabled in this PC-local app only (fresh preview + your confirmation for each, max '+cap.maxLotsPerOrder+' lots, '+cap.maxRiskPct+'% risk, '+cap.maxDailyLossPct+'% daily-loss stop). Pending orders and automatic trading stay off; hosted pages stay read-only.':baseline;
    /* Order ticket status line: say what this page can actually do right now. */
    const status=document.getElementById('ticketExecutionStatus'),oneClick=document.getElementById('ticketOneClickSub');
    if(status){
      if(!status.dataset.baseline)status.dataset.baseline=status.textContent;
      status.textContent=cap?'LOCAL MANUAL ENABLED — Exness '+cap.environments.map(e=>e.toUpperCase()).join(' + ')+' market orders: fresh preview + your confirmation for each (max '+cap.maxLotsPerOrder+' lots, '+cap.maxRiskPct+'% risk, '+cap.maxDailyLossPct+'% daily-loss stop).':status.dataset.baseline;
    }
    if(oneClick){
      if(!oneClick.dataset.baseline)oneClick.dataset.baseline=oneClick.textContent;
      oneClick.textContent=cap?'(off — every order needs its own confirmation)':oneClick.dataset.baseline;
    }
  };
  document.addEventListener('aurum:local-manual-change',paintNotice);
}
/* ================================================================
 * AURUM Workspace — application entry
 * REAL DATA ONLY: Exness-first MT5 candles for signals with clearly-labelled
 * Deriv/Yahoo fallback, public market prices, TradingView charts, broker-gated trading
 * (Deriv PAT or Exness local bridge), AI guidance via server (Claude /
 * ChatGPT / Perplexity) with a shared daily budget. There is no
 * simulated price engine, no demo balance and no fake content.
 * ================================================================ */
import { INSTRUMENTS, INSTRUMENT_MAP, WATCHLIST_DEFAULTS, DERIV_CODE_MAP, PROVIDER_SYMBOLS } from '../server/lib/symbols.js';
import { createSignalTracker, describeLive, liveConfidence } from './signalrun.js';
import { validateTradePlan, hasCompleteTradePlan } from './bestpick.js';
import * as bridgeMod from './bridge.js';
import { formatMt5Permissions } from './mt5permissions.js';
import { readMt5Identity, saveMt5Identity, forgetMt5Identity } from './mt5identity.js';
import { marketStatus, typicalActiveWindow, MARKET_HOURS_NOTE } from '../server/lib/markethours.js';
import * as feed from './marketdata.js';
import { analyzeProScalper, deriveProScalperTimeframe, backtestProScalper, attachDerivTickVolume } from '../server/lib/proscalper.js';
import * as tv from './tradingview.js';
import { planPosition } from './sizer.js';
import { analyzeTimeframe, confirmMultiTimeframe, votesSummary, runDeterministicAnalysis, waitReason } from '../server/lib/analyzer.js';
import { marketStrength } from '../server/lib/strength.js';
import { mccProvenance, goldProvenanceRows, describeDataSourceSelection } from './provenance.js';
import { initBuildUpdateWatch, initUpstreamReleaseNotice, fillDiagnostics, pageBuildMeta } from './buildinfo.js';
import { localDecision } from '../server/lib/localdecision.js';
import { signalDiagnostics } from '../server/lib/gateddecision.js';
import { notify, initNotifications, enableNotifications, notifState, LEVEL_GUIDE } from './notify.js';
import { getKeys, setKeys, clearKeys, hasAnyKey, keyHeaders } from './vault.js';
import { derivHealth, derivProposal, derivConfirm, tickFeed } from './derivproxy.js';
import { derivWsAuthorize, derivWsProposal, derivWsBuy, derivWsSell } from './derivws.js';
import * as bridge from './bridge.js';
import { cloudConfig, cloudSaveConfig, cloudClearConfig, cloudAuthStatus, cloudSignIn, cloudSignUp, cloudSignOut, cloudVerifyTables, cloudGetDoc, cloudPutDoc, saveAlert } from './cloud.js';
import { initConnectivityNotices, registerServiceWorker, removeAiKeyHeaders } from './resilience.js';
import { toggleApiStop } from './stopcontrol.js';
import { safeHeadlineLink } from '../server/lib/news.js';
import { candleHistory } from './derivhistory.js';
import { createHostedScanner, signalState, summarizeReadings, withheldReading, feedTimeMs, ageText, currentFallbackReading } from './hostedscan.js';
import { STATE_TIMEFRAMES, STATE_CANDLES, ADX_TREND, ADX_RANGE, VOL_WINDOW, timeframeState, summarizeStates, summaryText, feedFreshness, directionalBias, structureWords, eatMoment, TREND_WORDS, VOLATILITY_WORDS, UNAVAILABLE_WORDS, STATE_MEASURED_TEXT } from './marketstate.js';
import { evaluateSmcSetups, SMC_SETUP_RULES } from './smcplaybook.js';
import { mountOrbPanel, ORB_UI_VERSION } from './orbintelligence.js';
import { closedCandleSets, nextReadingCheck } from './closedcandles.js';
import { GATE_CONTEXT_SEC, GATE_CONTEXT_CANDLES, SCAN_MAX_SYMBOLS } from './closedcandles.js';
import { measuredText, measuredLine, isDailyReading } from './measured.js';
import { renderGoldCandlestickChart } from './goldchart.js';
import { analyzeShortOutlook, renderShortOutlook } from './shortoutlook.js';
import { renderAnnotatedCandlestickChart } from './annotatedchart.js';
import { emaSeries, findLevels } from '../server/lib/indicators.js';
import { maStrategy, maStrategyText } from '../server/lib/mastrategy.js';
import { splitBestPick, dailyBarText, sharedDailyBarText, contextOnlyDailyReading } from './bestpick.js';
import { headlineConcerns, eventConcerns, eventTime, currenciesOf, marketsForCurrency, eatClock, eatDay, eatDayBounds, eatStamp, standAside, exposureFor, exposureForCurrency, releaseMeasuredText, trendWords, STAND_ASIDE } from './newsimpact.js';
import { buildScheduledNewsAlerts } from './schedulednews.js';
import { buildExposureReconcile, renderExposureReconcile } from './exposurereconcile.js';
import { computeMultiTimeframeConfluence, stampSignalEnvelope, getSignalValidityState, evaluateTradeSupervisor, buildMarketIntelligenceBrief, evaluateSingleTimeframe, resampleCandles } from './supervisor.js';
import { JOURNAL_KEY, confirmedEntry, appendEntry, reconcileEntries, journalStats, journalCsv } from './executionjournal.js';
import { checkMt5OrderSize, inspectMt5Quote } from './mt5sizing.js';
import { signalNotificationFields, notificationSignalCandidates } from './notificationsignals.js';
import { checkSniperMt5Size, sniperSizingGuidance, sniperMarketAllowed, trySniperCandidates, sniperScanBatch, checkAutomationSnapshot, DEFAULT_SNIPER_CONFIG, normalizeSniperConfig, buildAccountAuthKey, isTradingSessionAllowed, checkHighImpactNewsWindow, evaluatePositionProfitTarget, createSniperRuntime, PROFIT_TARGET_PRESETS } from './sniperengine.js';
import { createQuoteStore, quoteFreshness, quoteTitle } from './quotes.js';
import { mountExecPanel } from './execpanel/panel.ts';
import { pushNotificationItem, listNotifications, unreadNotificationCount, markNotificationRead, markAllNotificationsRead, updateNotificationStatusBySignal, clearResolvedNotifications, subscribeNotifications } from './notify.js';

/* The legacy additive Command Centre (src/commandcentre.js) is NOT invoked here: its guard already
 * refused to mount beside #commandTitle on every load, and the React Market Command Centre
 * (src/command) is the single renderer for #view-overview. The module stays for its unit tests. */

const $  = (s,r)=> (r||document).querySelector(s);
const $$ = (s,r)=> Array.from((r||document).querySelectorAll(s));
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const AUTOMATION_REPAIR_LOCK = true;
let executionJournalRows=[];
let sniperRuntimeStatus = 'Waiting for the next signal scan. No order has been placed.';

/* ---------- formatting (null-safe: no data renders as '—') ---------- */
const fmtMoney=(v,sign)=>{
  if(v==null||!Number.isFinite(v))return '—';
  const s=(v<0?'-':(sign?'+':''));
  return s+'$'+Math.abs(v).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
};
const fmtAcctMoney=(v,currency,sign=false)=>{
  if(v==null||!Number.isFinite(Number(v)))return '—';
  const n=Number(v), s=n<0?'-':(sign&&n>0?'+':'');
  return s+Math.abs(n).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})+(currency?' '+currency:'');
};
const fmtPct=(v,sign)=>{ if(v==null||!Number.isFinite(v))return '—'; return (v<0?'':(sign?'+':''))+v.toFixed(2)+'%'; };
const fmtPx=(v,d)=>{ if(v==null||!Number.isFinite(v))return '—'; return v.toLocaleString('en-US',{minimumFractionDigits:d,maximumFractionDigits:d}); };
const timeStr=t=>new Date(t).toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit',second:'2-digit'});
const dateStr=t=>new Date(t).toLocaleString('en-GB',{day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'});

/* ---------- instrument universe (live prices only, from Deriv) ---------- */
const INSTR=INSTRUMENTS.map(I=>Object.assign({},I,{p:null,open:null,hist:[],t:0}));
const bySym=Object.fromEntries(INSTR.map(i=>[i.s,i]));
/* Phase 3 A: the ONE quote store (src/quotes.js). Every price writer puts here; commandQuote reads here. */
const quotes=createQuoteStore();
const chgOf=I=>{ if(I.p==null||I.open==null)return null; return ((I.p-I.open)/I.open)*100; };
/* ---------- live confidence (src/signalrun.js) ----------
   A reading's score is fixed when the analysis runs. These follow each BUY/SELL
   reading from the price it was first read at: the score shown loses points as the
   live price moves toward the stop and gains points as it moves toward target 1.
   Scan readings are followed market by market; the Gold monitor reads gold from a
   source of its own and keeps its own run. Display only: alerts and Sniper filters
   keep using the score as read. It is a score, never a chance of profit. */
/* The prices streaming into this page come from Deriv. A reading made from Exness candles has
   Exness levels: it is measured against the Exness price that came with its latest analysis,
   never against a Deriv tick, so its score moves at each analysis instead of at each tick. */
const STREAM_FEED='stream';
const feedOfReading=r=>r&&r.model==='technical-exness'?'exness':STREAM_FEED;
const signalRuns=createSignalTracker({feedOf:feedOfReading}), goldRuns=createSignalTracker();
/* Why an index card of the cloud has three empty boxes: said on the card itself, for BUY, SELL and WAIT alike. */
const DAILY_NOTE='Daily index data is context only. It does not provide a validated trade setup, trade-confidence score, entry, stop or target. Use verified intraday broker data and risk checks before considering a trade.';
const NO_LEVELS_NOTE='This reading has no entry, stop or target, so its score does not move with the price.';
/* A market that ticks again after a pause, with every finished candle still from before it: no reading yet (closedcandles.js). */
const RESUMED_NOTE=what=>what+' has just resumed after a pause: no 5-minute candle has closed since. The first reading comes with the next 5-minute close.';
/* "14:35" for the 5-minute close a reading was made at; '' for a reading that does not say (the daily ones, and those of a PC server from before 13 Nov 2026). */
const timeHM=t=>new Date(t).toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit'});
const closeText=r=>Number(r&&r.candle_close)>0?timeHM(Number(r.candle_close)*1000):'';
function liveReading(symbol){const I=bySym[symbol];return signalRuns.read(symbol,I&&I.p!=null?I.p:null,STREAM_FEED);}
function liveNoteText(live,symbol,short){const I=bySym[symbol],digits=(I&&I.d)||2;return describeLive(live,{short:!!short,time:timeStr,price:v=>fmtPx(v,digits),sampled:at=>'measured at the Exness price of '+at+', updated at each analysis'});}
const hasLevels=r=>Number(r&&r.entry)>0&&Number(r&&r.stop_loss)>0&&Number(r&&r.tp1)>0;
/* What the page shows for one reading: its score and its sentence as the market stands now.
   A reading on screen can be older than the newest analysis of its market (the scanner cards
   are a snapshot until Refresh). When the newest analysis is a different reading (another
   direction, another venue, WAIT or a failure), the card keeps its own score and says so; it
   never borrows the numbers of a different reading. */
function liveView(symbol,side,base,levels,short,feedName,daily){
  if(daily)return {score:base,note:short?'':DAILY_NOTE};
  const directional=side==='BUY'||side==='SELL';
  const live=directional?liveReading(symbol):null;
  if(live&&live.signal===side&&live.feed===feedName)return {score:live.confidence,note:liveNoteText(live,symbol,short)};
  if(!directional)return {score:base,note:''};
  if(!levels)return {score:base,note:short?'':NO_LEVELS_NOTE};
  return {score:base,note:short?'not the newest reading':'This '+side+' reading is no longer the newest for this market: refresh to see the latest.'};
}
const liveViewOf=(r,short)=>liveView(r.symbol,r.signal,Number(r.confidence)||0,hasLevels(r),short,feedOfReading(r),isDailyReading(r));
function liveScore(r){
  if(!r||r.confidence==null||!Number.isFinite(Number(r.confidence)))return null;
  return r.symbol?liveViewOf(r).score:Number(r.confidence);
}
/* The sentence beside a reading's score: how far the market has moved since it was first read. */
function liveNoteFor(r,short){return r&&!r.error?liveViewOf(r,short).note:'';}
/* What paintLiveConfidence() needs to redo that computation on every tick. `role` is Conf, Bar or Note. */
function setLiveData(el,r,role){el.dataset['live'+role]=r.symbol;el.dataset.liveSide=r.signal||'';el.dataset.liveBase=String(Number(r.confidence)||0);el.dataset.liveLevels=hasLevels(r)?'1':'0';el.dataset.liveFeed=feedOfReading(r);el.dataset.liveDaily=isDailyReading(r)?'1':'0';}
/* The same attributes as an object, for the React Market Scanner (src/scanner). */
function liveDataAttrs(r,role,short){const o={['data-live-'+role]:String(r.symbol),'data-live-side':String(r.signal||''),'data-live-base':String(Number(r.confidence)||0),'data-live-levels':hasLevels(r)?'1':'0','data-live-feed':String(feedOfReading(r)),'data-live-daily':isDailyReading(r)?'1':'0'};if(short)o['data-live-short']='1';return o;}
function liveData(r,role,short){return ' data-live-'+role+'="'+escHtml(r.symbol)+'" data-live-side="'+escHtml(r.signal||'')+'" data-live-base="'+(Number(r.confidence)||0)+'" data-live-levels="'+(hasLevels(r)?1:0)+'" data-live-feed="'+feedOfReading(r)+'" data-live-daily="'+(isDailyReading(r)?1:0)+'"'+(short?' data-live-short="1"':'');}
/* '<b data-live-conf="EUR/USD" …>75%</b>': a score that paintLiveConfidence() keeps current between renders. */
function liveScoreHtml(r,tag='b'){
  const score=liveScore(r);
  return score==null?'<'+tag+' class="score-unavailable" title="Trade confidence is unavailable">—</'+tag+'>':'<'+tag+liveData(r,'conf')+'>'+score+'%</'+tag+'>';
}
function liveNoteHtml(r,short){return '<div class="tiny faint"'+(r&&r.confidence==null?'':' '+liveData(r,'note',short))+'>'+escHtml(liveNoteFor(r,short))+'</div>';}
/* Runs on every price tick: rewrites the scores, bars and sentences already on the page. */
function paintLiveConfidence(){
  const view=(el,symbol)=>liveView(symbol,el.dataset.liveSide,Number(el.dataset.liveBase)||0,el.dataset.liveLevels==='1',el.dataset.liveShort==='1',el.dataset.liveFeed,el.dataset.liveDaily==='1');
  $$('[data-live-conf]').forEach(el=>{el.textContent=view(el,el.dataset.liveConf).score+'%';});
  $$('[data-live-bar]').forEach(el=>{el.style.width=view(el,el.dataset.liveBar).score+'%';});
  $$('[data-live-note]').forEach(el=>{el.textContent=view(el,el.dataset.liveNote).note;});
  if(state.view==='gold')updateGoldConfidence();
}
/* Confidence cell of the Sniper tables: the live score and a short note for a BUY/SELL, the score as read for a WAIT, a dash when the reading carries no score. */
function sniperConfidenceCell(r){
  if(!r||r.error||r.confidence==null||!Number.isFinite(Number(r.confidence)))return '—';
  const score=r.signal==='BUY'||r.signal==='SELL'?liveScoreHtml(r)+liveNoteHtml(r,true):escHtml(String(Number(r.confidence)))+'%';
  return score+measuredShortHtml(r);
}
/* "measured 39.6%" / "not measured" under a score in a table; the full sentence is the tooltip. '' for a WAIT of the 1m/5m/1h rule. */
function measuredShortHtml(r){
  const short=measuredText(r,{short:true});
  return short?'<div class="tiny faint" data-measured="'+escHtml(r.symbol)+'" title="'+escHtml(measuredText(r)||DAILY_NOTE)+'">'+escHtml(short)+'</div>':'';
}

/* ---------- built-in WhatsApp number ----------
   Share buttons open WhatsApp with the Shelricktech number unless the device
   has its own number saved in Settings. International format, digits only.
   Declared here because the Settings field is filled in during start-up. */
const WA_DEFAULT='254721752212';

/* ---------- persistent state ---------- */
const store={
  get(k,d){ try{ const v=localStorage.getItem('aurum_'+k); return v==null?d:JSON.parse(v);}catch(e){return d;} },
  set(k,v){ try{ localStorage.setItem('aurum_'+k,JSON.stringify(v)); }catch(e){} },
  del(k){ try{ localStorage.removeItem('aurum_'+k); }catch(e){} }
};
/* Move the legacy non-secret Exness identity into this tab's session storage,
   then remove its old localStorage copy. No password/token is migrated. */
try{
  const legacy=localStorage.getItem('aurum_mt5_account_server');
  if(legacy&&!sessionStorage.getItem('aurum_mt5_account_server'))sessionStorage.setItem('aurum_mt5_account_server',legacy);
  localStorage.removeItem('aurum_mt5_account_server');
}catch(e){}
/* MT5 identity in session storage contains only account login + exact server. */
function clearMt5IdentityFields(){
  forgetMt5Identity();
  clearMt5Session();
  ['exnessLogin','mt5Login','exnessServer','mt5Server','exnessPass','mt5Pass','mt5Token'].forEach(id=>{const e=document.getElementById(id);if(e)e.value='';});
  clearMt5AuthBridgeToken();
}
{
  const saved=readMt5Identity();
  ['exnessLogin','mt5Login'].forEach(id=>{const e=document.getElementById(id);if(e&&!e.value)e.value=saved.login;});
  ['exnessServer','mt5Server'].forEach(id=>{const e=document.getElementById(id);if(e&&!e.value)e.value=saved.server;});
  const bind=(id,otherId,field)=>{const e=document.getElementById(id);if(!e)return;e.addEventListener('input',()=>{
    const value=e.value.trim(),other=document.getElementById(otherId);if(other)other.value=value;
    const login=field==='login'?value:((document.getElementById('exnessLogin')||document.getElementById('mt5Login')||{}).value||'').trim();
    const server=field==='server'?value:((document.getElementById('exnessServer')||document.getElementById('mt5Server')||{}).value||'').trim();
    saveMt5Identity(login,server);
  });};
  bind('exnessLogin','mt5Login','login');bind('mt5Login','exnessLogin','login');
  bind('exnessServer','mt5Server','server');bind('mt5Server','exnessServer','server');
  ['mt5ForgetAuth','mt5ForgetSettings'].forEach(id=>{const b=document.getElementById(id);if(b)b.addEventListener('click',()=>{clearMt5IdentityFields();toast('Saved Exness details removed','Account, server, password and bridge token cleared from this browser tab. The current connection, if active, remains until disconnected.','ok');});});
}
const state={
  user: null,
  mode: 'live',                 // 'live' | 'deriv' | 'mt5'
  broker: null,                 // {type:'deriv',pat,appId,account} | {type:'mt5',account}
  balance: null,                // broker balance; null = not connected
  mt5LivePositions: null,        // latest read-only MT5 positions snapshot; null = unavailable/not synced
  mt5LastSnapshotAt: null,
  mt5SnapshotFailed: false,
  positions: store.get('positions',[]),
  history: store.get('history',[]),
  bots: store.get('bots',null),
  settings: (()=>{
    const saved=store.get('settings',{})||{};
    const on8788=isPrivateBridgePage();
    return Object.assign({
      theme:'dark', compact:false, defAmt:100, maxRisk:2
    }, saved, {
      oneClick: typeof saved.oneClick==='boolean' ? saved.oneClick : on8788,
      confirmClose: saved.confirmCloseExplicit===true ? !!saved.confirmClose : !on8788
    });
  })(),

  connections: store.get('connections',{deriv:false,mt5:false}),
  chart:{ sym:'EUR/USD' },
  view:'overview',
  side:'BUY',
  signals:[],
  scanStatus:'idle',
  mkt:{}
};
state.settings.autotrade=Object.assign(
  { on:false, conf:70, stake:10, target:25, maxTrades:10, dir:'both', brakes:'run' },
  state.settings.autotrade||{}
);
let chartDisplayMode=store.get('chartDisplayMode','signal')==='tv'?'tv':'signal';
let chartSignalPlotSeq=0,chartSignalPlotAt=0,chartSignalPlotPending=false,chartSignalPlotSymbol='';
const save=()=>{
  store.set('positions',state.positions); store.set('history',state.history);
  store.set('settings',state.settings); store.set('connections',state.connections);
  store.set('bots',state.bots); store.set('watchlist',state.watchlist);
};
/* watchlist: pinned instruments; defaults = owner's index list (TradingView-quoted) */
state.watchlist=store.get('watchlist',null)||WATCHLIST_DEFAULTS.map(w=>Object.assign({},w));
function saveWatchlist(){
  store.set('watchlist',state.watchlist);
  if(state.view==='markets'){ renderMarkets(true); mktScanRefresh(); }
  if(state.view==='watch'){ renderWatchChips(); renderWatch(); }
}
function renderWatchChips(){
  const el=$('#watchChips'); if(!el)return;
  const total=state.watchlist.length;
  el.innerHTML=state.watchlist.map((w)=>'<span class="chip'+(w.live?'':' idx')+'" title="'+escHtml(w.n)+(w.live?' · Deriv live':' · TradingView (may be delayed)')+'">'+escHtml(w.id)+' <button type="button" class="watch-del" data-id="'+escHtml(w.id)+'" aria-label="Remove '+escHtml(w.id)+'">×</button></span>').join('')
    +'<select class="input" id="watchAdd" style="width:auto" aria-label="Add to watchlist"><option value="">+ Add…</option>'
    +WATCHLIST_DEFAULTS.filter(w=>!state.watchlist.some(x=>x.id===w.id)).map(w=>'<option value="'+escHtml(w.id)+'">'+escHtml(w.id)+' — '+escHtml(w.n)+'</option>').join('')
    +INSTR.filter(I=>!state.watchlist.some(x=>x.id===I.s)).map(I=>'<option value="'+escHtml(I.s)+'">'+escHtml(I.s)+' — '+escHtml(I.n)+' (Deriv live)</option>').join('')
    +'</select>';
  $$('#watchChips .watch-del').forEach(b=>b.onclick=()=>{ state.watchlist=state.watchlist.filter(w=>w.id!==b.dataset.id); saveWatchlist(); });
  const add=$('#watchAdd');
  if(add)add.onchange=()=>{
    const v=add.value; if(!v)return;
    const def=WATCHLIST_DEFAULTS.find(w=>w.id===v), I=INSTRUMENT_MAP[v];
    const entry=def?Object.assign({},def):(I?{id:I.s,n:I.n,tv:I.tv,live:true}:null);
    if(entry&&!state.watchlist.some(w=>w.id===entry.id))state.watchlist.push(entry);
    saveWatchlist();
  };
  let hint=document.getElementById('watchHint');
  if(!hint){ el.insertAdjacentHTML('afterbegin','<span class="hint" id="watchHint" style="width:100%"></span>'); hint=document.getElementById('watchHint'); }
  hint.textContent=total+' pinned · live tiles stream from Deriv; index tiles come from TradingView (may be delayed).';
}

/* module-wide HTML escaper (used by signal cards, history tables, tooltips) */
const escHtml = (x) => String(x == null ? '' : x).replace(/[<>&"']/g, (c) => ({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&#39;'}[c]));

/* Broker secrets are session-only: they survive page refreshes in this tab,
   but never go to localStorage/server disk. Logout/disconnect clears them. */
const patStore={
  remembered(){ return true; },
  setRemember(_on){},
  forget(){
    try{ sessionStorage.removeItem('aurum_pat'); sessionStorage.removeItem('aurum_appid'); }catch(e){}
    /* Remove any legacy persistent remember-me copies from earlier builds. */
    try{ localStorage.removeItem('aurum_pat_bk'); localStorage.removeItem('aurum_appid_bk'); localStorage.removeItem('aurum_remember'); }catch(e){}
  },
  get(){ try{ return sessionStorage.getItem('aurum_pat')||''; }catch(e){ return ''; } },
  set(v){ try{ v?sessionStorage.setItem('aurum_pat',v):sessionStorage.removeItem('aurum_pat'); }catch(e){} },
  getAppId(){ try{ return sessionStorage.getItem('aurum_appid')||''; }catch(e){ return ''; } },
  setAppId(v){ try{ v?sessionStorage.setItem('aurum_appid',v):sessionStorage.removeItem('aurum_appid'); }catch(e){} }
};
/* Delete legacy persistent backups without disturbing this tab's active session. */
try{ localStorage.removeItem('aurum_pat_bk'); localStorage.removeItem('aurum_appid_bk'); localStorage.removeItem('aurum_remember'); }catch(e){}
const MT5_SESSION_KEY='aurum_mt5_session';
/* MT5 passwords must not survive refresh in browser storage. Purge legacy
   plaintext snapshots; credentials live only in the current form/request. */
try{sessionStorage.removeItem(MT5_SESSION_KEY);}catch(_){}
function clearMt5Session(){ try{ sessionStorage.removeItem(MT5_SESSION_KEY); sessionStorage.removeItem('aurum_local_api_token'); }catch(e){} }
function restoreBrokerCredentialFields(){
  const appId=patStore.getAppId(), pat=patStore.get();
  ['derivAppId','derivApp'].forEach(id=>{const e=document.getElementById(id);if(e&&appId)e.value=appId;});
  ['derivPat','derivToken'].forEach(id=>{const e=document.getElementById(id);if(e&&pat)e.value=pat;});

}
restoreBrokerCredentialFields();

/* ---------- fetch helper (jsdom-safe) ---------- */
function isPrivateBridgePage(){
  try{
    const h=String(location.hostname||'').toLowerCase();
    const local=h==='localhost'||h==='127.0.0.1'||h==='::1'||h.endsWith('.local')||/^10\./.test(h)||/^192\.168\./.test(h)||/^172\.(1[6-9]|2\d|3[01])\./.test(h);
    return local&&String(location.port||'')==='8788';
  }catch(e){return false;}
}
function isPrivateAiKeyPage(){
  try{
    const h=String(location.hostname||'').toLowerCase();
    return !h||['localhost','127.0.0.1','[::1]','::1'].includes(h)||h.endsWith('.local')||/^10\./.test(h)||/^192\.168\./.test(h)||/^172\.(1[6-9]|2\d|3[01])\./.test(h);
  }catch(_e){return false;}
}
let cloudflareReadonlyCheck=null;
let cloudflareReadonlyUi=false;
function isCloudflareReadonlyMode(){
  try{const h=String(location.hostname||'').toLowerCase();return cloudflareReadonlyUi||h.endsWith('.workers.dev')||h.endsWith('.pages.dev');}catch(_e){return cloudflareReadonlyUi;}
}
async function isCloudflareHostedApp(){
  try{
    const h=String(location.hostname||'').toLowerCase();
    if(h.endsWith('.workers.dev')||h.endsWith('.pages.dev'))return true;
    if(!cloudflareReadonlyCheck)cloudflareReadonlyCheck=api('/api/health').then(async r=>{
      if(!r||!r.ok)return false;
      const j=await r.json().catch(()=>null);return !!(j&&j.runtime==='cloudflare-readonly');
    }).catch(()=>false);
    return await cloudflareReadonlyCheck;
  }catch(e){return false;}
}
function enteredMt5BridgeToken(){
  try{
    const signIn=document.getElementById('mt5AuthBridgeToken'),settings=document.getElementById('mt5Token');
    return String((signIn&&signIn.value)||(settings&&settings.value)||'').trim();
  }catch(e){return '';}
}
function clearMt5AuthBridgeToken(){
  const field=document.getElementById('mt5AuthBridgeToken');
  if(!field)return;
  field.value='';
  /* Invalidate pending/late inspection results as well as clearing the field. */
  field.dispatchEvent(new Event('input',{bubbles:true}));
  /* On this PC the token is part of the installation: put it back (owner request 20 Dec 2026). */
  if(typeof scheduleBridgeTokenRefill==='function')scheduleBridgeTokenRefill();
}
function localApiProxyToken(){
  let t=enteredMt5BridgeToken();
  try{if(t){sessionStorage.setItem('aurum_local_api_token',t);return t;}return sessionStorage.getItem('aurum_local_api_token')||'';}catch(e){return t;}
}
try{document.addEventListener('input',(e)=>{if(e.target&&['mt5Token','mt5AuthBridgeToken'].includes(e.target.id)&&isPrivateBridgePage()){const t=String(e.target.value||'').trim();try{t?sessionStorage.setItem('aurum_local_api_token',t):sessionStorage.removeItem('aurum_local_api_token');}catch(_){}}});}catch(e){}
/* Owner request (20 Dec 2026): the bridge token lives inside the system and is never typed on this PC. The page
   reads it from the PC bridge (/local-config, same-origin loopback only) and keeps it only in the field and this
   tab's session. If the field is still empty when the owner connects, it is read once more right before
   connecting. Returns true once a token is in place. */
function isLoopbackAppPage(){
  const host=String(location.hostname||'').toLowerCase();
  return location.protocol==='http:'&&location.port==='8788'&&['127.0.0.1','localhost','::1','[::1]'].includes(host);
}
function markBridgeTokenAutomatic(){
  const f=document.getElementById('mt5AuthBridgeToken');
  if(f){f.placeholder='Filled automatically from this PC \u2713 (nothing to type)';f.setAttribute('data-auto-token','1');}
}
/* Owner report (20 Dec 2026): "the token should be filled after running the bat, I shouldn't have to fill it".
   The token was read automatically but only into the Connections field; the sign-in field stayed visibly empty
   and a failed read said nothing. Now the sign-in field itself is filled (shown as dots), a status line says
   what happened, a bridge that is still starting is retried, and the field is refilled after it is cleared. */
const BRIDGE_TOKEN_RETRY_MS=[2000,4000,8000,15000,30000];
let bridgeTokenRetries=0,bridgeTokenRetryTimer=null;
const BRIDGE_TOKEN_STATUS={
  ok:'\u2713 Filled automatically from this PC \u2014 nothing to type.',
  reading:'Reading the token from this PC\u2026',
  unreachable:'The local bridge is not answering yet \u2014 retrying automatically. Keep the START_ALL_LOCAL.bat window open.',
  unavailable:'The bridge did not hand over a token. Restart with START_ALL_LOCAL.bat; only if that does not help, paste the first line of bridge\\bridge_token.txt here.',
  manual:'Token entered by hand.',
  device:'On a phone or another computer, paste the token from bridge\\bridge_token.txt on the PC (on the PC itself it is filled automatically).'
};
function paintBridgeTokenStatus(state){
  const el=document.getElementById('mt5TokenAutoStatus'),retry=document.getElementById('mt5TokenAutoRetry');
  if(el){el.textContent=BRIDGE_TOKEN_STATUS[state]||'';el.setAttribute('data-token-state',state||'');}
  if(retry)retry.classList.toggle('hidden',!(state==='unreachable'||state==='unavailable'));
}
function fillSignInBridgeToken(token){
  // No input event: a pending identity inspection waiting for this token must not be cancelled by it.
  const signIn=document.getElementById('mt5AuthBridgeToken');
  if(signIn&&token&&!signIn.value){signIn.value=token;markBridgeTokenAutomatic();}
}
function scheduleBridgeTokenRetry(){
  if(bridgeTokenRetryTimer||bridgeTokenRetries>=BRIDGE_TOKEN_RETRY_MS.length)return;
  bridgeTokenRetryTimer=setTimeout(()=>{bridgeTokenRetryTimer=null;bridgeTokenRetries++;void hydrateLoopbackBridgeToken();},BRIDGE_TOKEN_RETRY_MS[bridgeTokenRetries]);
}
function scheduleBridgeTokenRefill(){
  if(isLoopbackAppPage())setTimeout(()=>{void hydrateLoopbackBridgeToken();},0);
}
async function hydrateLoopbackBridgeToken(){
  try{
    if(!isLoopbackAppPage()){if(location.port==='8788')paintBridgeTokenStatus('device');return false;}
    const field=document.getElementById('mt5Token'),signInField=document.getElementById('mt5AuthBridgeToken');
    const known=String((field&&field.value)||'').trim();
    if(known){fillSignInBridgeToken(known);paintBridgeTokenStatus(signInField&&signInField.getAttribute('data-auto-token')==='1'?'ok':'manual');return true;}
    if(signInField&&signInField.value){paintBridgeTokenStatus(signInField.getAttribute('data-auto-token')==='1'?'ok':'manual');return true;}
    paintBridgeTokenStatus('reading');
    let r;
    try{r=await fetch('/local-config',{cache:'no-store',credentials:'same-origin'});}
    catch(_e){paintBridgeTokenStatus('unreachable');scheduleBridgeTokenRetry();return false;}
    if(!r.ok){
      if(r.status>=500){paintBridgeTokenStatus('unreachable');scheduleBridgeTokenRetry();}
      else paintBridgeTokenStatus('unavailable');
      return false;
    }
    const cfg=await r.json().catch(()=>null);
    const token=String(cfg&&cfg.bridgeToken||'').trim();
    const server=String(cfg&&cfg.exnessServer||'').trim();
    if(server){['exnessServer','mt5Server'].forEach(id=>{const el=document.getElementById(id);if(el&&!el.value)el.value=server;});}
    if(!token){paintBridgeTokenStatus('unavailable');return false;}
    const input=document.getElementById('mt5Token');
    if(input&&!input.value)input.value=token;
    fillSignInBridgeToken(token);
    try{sessionStorage.setItem('aurum_local_api_token',token);}catch(_e){}
    bridgeTokenRetries=0;
    paintBridgeTokenStatus('ok');
    return true;
  }catch(_e){paintBridgeTokenStatus('unavailable');return false;}
}
{
  const retry=document.getElementById('mt5TokenAutoRetry');
  if(retry)retry.onclick=()=>{bridgeTokenRetries=0;void hydrateLoopbackBridgeToken();};
  window.addEventListener('focus',()=>{if(isLoopbackAppPage()&&!enteredMt5BridgeToken())void hydrateLoopbackBridgeToken();});
  // Typing over the automatic value makes it a manual entry; emptying the field reads the PC token again.
  document.addEventListener('input',e=>{
    if(e.target&&e.target.id==='mt5AuthBridgeToken'&&e.isTrusted!==false){
      e.target.removeAttribute('data-auto-token');
      if(!e.target.value)scheduleBridgeTokenRefill();else paintBridgeTokenStatus('manual');
    }
  });
}
async function ensureLoopbackBridgeToken(){
  if(!enteredMt5BridgeToken())await hydrateLoopbackBridgeToken();
  return enteredMt5BridgeToken();
}
const localBridgeHydration=hydrateLoopbackBridgeToken();
if(location.port==='8788' && ['127.0.0.1','localhost','[::1]'].includes(location.hostname))setLocalSessionReady(localBridgeHydration);
function api(path,{method='GET',body,headers={},timeoutMs=0,signal,cache}={}){
  if(typeof fetch!=='function')return Promise.reject(new Error('fetch unavailable'));
  const request=()=>{
    const sig=(timeoutMs&&typeof AbortSignal!=='undefined'&&AbortSignal.timeout)?AbortSignal.timeout(timeoutMs):undefined;
    const reqHeaders=Object.assign({'content-type':'application/json'},headers);
    /* Hosted copies are technical-only: never transmit per-device AI keys to public hosts. */
    if(isCloudflareReadonlyMode()||document.querySelector('meta[name="shelrickteck-cloud"]')||!isPrivateAiKeyPage())removeAiKeyHeaders(reqHeaders);
    if(String(path||'').startsWith('/api/')&&isPrivateBridgePage()){
      const proxyToken=localApiProxyToken();
      if(proxyToken)reqHeaders['x-aurum-local-api-token']=proxyToken;
    }
    return localFetch(path,{method,headers:reqHeaders,body:body?JSON.stringify(body):undefined,signal:sig||signal,...(cache?{cache}:{})});
  };
  if(/^\/api\/deriv(?:\/|$)/.test(String(path||''))){
    return isCloudflareHostedApp().then((hosted)=>{
      if(hosted)throw new Error('Deriv account and trade API routes are disabled on Cloudflare staging. The browser-only Deriv session never sends credentials to this Worker.');
      return request();
    });
  }
  return request();
}

/* ---------- toasts ---------- */
function toast(title,msg,kind){
  const el=document.createElement('div');
  el.className='toast'+(kind?' '+kind:'');
  el.innerHTML='<b></b><span></span>';
  el.querySelector('b').textContent=title;
  el.querySelector('span').textContent=msg||'';
  $('#toasts').appendChild(el);
  setTimeout(()=>{ el.style.opacity='0'; el.style.transition='opacity .3s'; setTimeout(()=>el.remove(),320); },4200);
}
initNotifications(toast);
initConnectivityNotices({toast});

/* ---------- confirm modal ---------- */
const confirmBox=document.createElement('div');
confirmBox.className='modal-overlay';
confirmBox.innerHTML='<div class="modal"><h3 class="cbT">Are you sure?</h3><p class="msub cbM"></p><div class="modal-actions"><button class="btn ghost cbNo">Cancel</button><button class="btn primary cbYes">Confirm</button></div></div>';
document.body.appendChild(confirmBox);
let cbResolve=null;
function askConfirm(title,msg,yesLabel){
  confirmBox.querySelector('.cbT').textContent=title;
  confirmBox.querySelector('.cbM').textContent=msg||'';
  confirmBox.querySelector('.cbYes').textContent=yesLabel||'Confirm';
  confirmBox.classList.add('open');
  return new Promise(res=>{cbResolve=res;});
}
confirmBox.querySelector('.cbYes').onclick=()=>{confirmBox.classList.remove('open'); cbResolve&&cbResolve(true);};
confirmBox.querySelector('.cbNo').onclick=()=>{confirmBox.classList.remove('open'); cbResolve&&cbResolve(false);};

/* ---------- theme ---------- */
const mqDark=(typeof window.matchMedia==='function')
  ? window.matchMedia('(prefers-color-scheme: dark)')
  : {matches:true, addEventListener:null};
function applyTheme(){
  const t=state.settings.theme;
  const eff=t==='system'?(mqDark.matches?'dark':'light'):t;
  document.documentElement.setAttribute('data-theme',eff);
  const icon=$('#themeIcon');
  if(icon) icon.innerHTML = eff==='dark'
    ? '<path d="M21 12.8A8.5 8.5 0 1 1 11.2 3a6.8 6.8 0 0 0 9.8 9.8z"/>'
    : '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>';
  $$('#themePick .theme-card').forEach(b=>b.classList.toggle('active',b.dataset.themePick===t));
}
mqDark.addEventListener&&mqDark.addEventListener('change',()=>{ if(state.settings.theme==='system')applyTheme(); });
$('#themeBtn').onclick=()=>{
  const eff=document.documentElement.getAttribute('data-theme');
  state.settings.theme = eff==='dark'?'light':'dark';
  save(); applyTheme(); tv.refreshChartTheme(); paintTvSecondOpinion();
};

/* ---------- navigation ---------- */
/* Canonical read-only Sniper Entry dashboard controller (src/sniperdashboard.js); set at startup. */
let sniperDashboardController=null;
/* Timeframe Strength Matrix on Sniper Entry (src/strategy/matrixmount.tsx), mounted with the dashboard. */
let strengthMatrixController=null;
let signalAnalyzerController=null;
const tvSecondOpinion={symbol:null,timeframe:'H1',timer:null}; /* TradingView second opinion state (see paintTvSecondOpinion) */
let controlRuntime=null, controlCentre=null; /* Settings & Control Centre runtime and view (see ensureControlCentre) */
const VIEW_META={
  overview:['Market Command Centre','Workspace · unified market and portfolio overview'],
  markets:['Market Scanner','All instruments · live multi-asset quotes & signals'],
  tv:['Charting Centre','Chart Desk · verified candles · drawings · indicators · smart-money overlays'],
  watch:['Watchlist','Real-time market monitoring · lists, alerts & instrument detail'],
  trade:['Manual Trading Centre','Market & pending limit/stop ticket · live pre-order AI Supervisor'],
  positions:['Open Positions','Live broker positions · net P&L after fees · dynamic monetary target close'],
  pending:['Pending Orders','Active Exness MT5 limit & stop orders · verified broker management'],
  portfolio:['Portfolio','Account balance, exposure & risk summary'],
  history:['Trade History','Broker-confirmed deals, win rate, profit factor & CSV export'],
  risk:['Risk & Exposure','Open risk, margin, exposure by symbol, missing stops & alerts · one risk engine'],
  analytics:['Performance Analytics','Realized results from MT5 deals · floating P/L excluded'],
  accounts:['Account Management','Authoritative account · DEMO/REAL isolation · integrations'],
  intelligence:['Market Intelligence','Observed market facts vs AI technical & macro scenarios'],
  state:['Market Overview','Four timeframes · live directional bias'],
  signals:['Signal Analyzer','Advanced market analysis and signal detection · read-only · no order execution'],
  sniper:['Sniper Alerts','Sniper Alert Centre · signal lifecycle · notifications · analysis only'],
  gold:['Strategy Research','Transparent multi-rule setup evaluation & XAU/USD lab'],
  proscalper:['Pro Scalper','Deterministic technical analysis · execution disabled'],
  news:['Economic Calendar','EAT + UTC macro releases · high-impact Sniper risk windows'],
  automation:['Sniper Command Centre','Multi-market signals and independent paper simulation; live execution disabled'],
  learn:['Calculator Lab','Risk Management · sizing, drawdown & leverage calculators'],
  backtest:['Backtesting Lab','Historical candle replay with spread, slippage & commission modelling'],
  records:['Analysis History','Every analysis recorded on this device · read-only'],
  health:['System Health','Data, engines and connections · checked while this page is open'],
  settings:['Settings and Diagnostics','Connections, risk defaults, Sniper rules, notifications & appearance'],
  security:['Security & Audit Logs','Credential isolation · DEMO/REAL locks · immutable execution audit log']
};
/* Analysis views that show the Market execution button (see ensureExecPanel). */
const EXEC_PANEL_VIEWS=new Set(['overview','markets','tv','watch','intelligence','state','sniper','gold','news']);
let execPanel=null;
function goto(view,opts){
  if(!VIEW_META[view])view='overview';
  if(state.view==='settings'&&view!=='settings'&&controlCentre&&controlCentre.dirty()&&!window.confirm('You have unsaved settings changes. They stay pending until you come back and Save or Cancel. Leave Settings now?'))return;
  state.view=view;
  try{ document.body.setAttribute('data-view',view); }catch(e){}
  $$('.view').forEach(v=>v.classList.toggle('active',v.id==='view-'+view));
  $$('.nav-item').forEach(b=>{
    const current=b.dataset.view===view;
    b.classList.toggle('active',current);
    if(current)b.setAttribute('aria-current','page'); else b.removeAttribute('aria-current');
  });
  $('#topTitle').textContent=VIEW_META[view][0];
  $('#topCrumb').textContent=VIEW_META[view][1];
  syncNavSections(view);
  syncExecButton(view);
  syncRiskLimits(view);
  if(!(opts&&opts.fromHistory))navRoute(view,!!(opts&&opts.replace));
  closeSidebar();
  /* A page that cannot render must not break navigation itself: navigation state above is already
     committed, so a render failure is reported and the lifecycle below still runs for other views. */
  try { render(view); }
  catch (e) {
    safeConsoleError('Page failed to render: ' + view, e);
    const section = document.getElementById('view-' + view);
    if (section) section.innerHTML = '<div class="empty"><b>This page failed to load</b><br>The error was logged. Navigation and other pages keep working — try reopening this page.</div>';
  }
  syncSniperDesk(view); // before the dashboard: its tab strip reads the scanner on the first paint
  if(view!=='overview'&&sccStartTimer!==null){clearTimeout(sccStartTimer);sccStartTimer=null;} /* user left the dashboard before the settled start: do not scan unseen */
  if(view==='automation'&&initializeRestoredDemoSniper.released)initializeRestoredDemoSniper(); // page restored by the browser's Back button
  if(sniperDashboardController){ if(view==='automation'&&!sniperCommand)void sniperDashboardController.start(); else sniperDashboardController.stop(); }
  if(strengthMatrixController){ if(view==='automation'&&!sniperCommand)strengthMatrixController.start(); else strengthMatrixController.stop(); }
  /* One controller failing to start/stop must not strand the rest of the lifecycle below it. */
  if(signalAnalyzerController){ try{ if(view==='signals')void signalAnalyzerController.start(); else signalAnalyzerController.stop(); }catch(e){ safeConsoleError('Signal Analyzer lifecycle failed', e); } }
  if(marketScanner&&view!=='markets')marketScanner.stop();
  if(commandCentre&&view!=='overview'&&view!=='health')commandCentre.stop();
  if(manualCentre&&view!=='trade')manualCentre.stop();
  refreshSettingsCentre();
  if(sniperHost&&view!=='watch')sniperHost.hide();
  if(watchCentre&&view!=='watch')watchCentre.stop();
  if(newsIntel&&view!=='news')newsIntel.stop();
  if(intelCentre&&view!=='intelligence')intelCentre.stop();
  if(sniperAlerts&&view!=='sniper')sniperAlerts.stop();
  if(strategyBuilder&&view!=='gold')strategyBuilder.stop();
  if(chartDesk&&view!=='tv')chartDesk.stop();
  syncMarketStateCentre(view);
  syncCalcLab(view);
  syncProScalper(view);
  syncPortfolio(view);
  if(view==='news')refreshNewsIntel();
  if(view==='markets'){ mktScanRefresh(); }
  if(view==='tv')setTimeout(()=>{ const d=ensureChartDesk(); if(d&&state.view==='tv'){ ensureWatchlistCentre(); if(sniperAlertsUsed)ensureSniperAlerts(); d.start(); } },30);
  if(view==='trade'){ refreshManualCentre(); if(!manualCentre){ if(chartDisplayMode==='tv')setTimeout(()=>tv.mountChart($('#tvChart'),state.chart.sym),40);else refreshChartSignalPlot(true); refreshChartOutlook(true); if(typeof refreshTicketSupervisorBanner==='function')refreshTicketSupervisorBanner(); } }
  if(view==='positions'){ if(typeof renderUnifiedOpenPositions==='function')renderUnifiedOpenPositions(); }
  if(view==='pending'){ if(typeof refreshAndRenderPendingOrders==='function')refreshAndRenderPendingOrders(); }
  if(view==='history'){ if(typeof renderUnifiedTradeHistory==='function')renderUnifiedTradeHistory(); }
  if(view==='intelligence'){ const ic=ensureIntelCentre(); if(ic)ic.start(); else if(typeof refreshMarketIntelligenceView==='function')refreshMarketIntelligenceView(); }
  if(view==='security'){ if(typeof renderSecurityAuditView==='function')renderSecurityAuditView(); }
  if(view==='gold'){refreshGoldOutlook(true);syncGoldPick();}
  if(view==='proscalper')mktScanRefresh(); /* TECHNICAL SIGNAL cards of the Market direction tab (one scan per 90 s at most) */
  if(view==='watch')refreshWatchOutlooks();
  if(view==='learn'&&calcLabMode()==='classic')refreshDrawdownOutlook();
  if(view==='news'){ setTimeout(()=>{ tv.mountNews($('#tvNews')); tv.mountCalendar($('#tvCalendar')); },40); renderNewsFeed(); renderNewsCal(); mktScanRefresh(); }
  window.scrollTo({top:0,behavior:'instant'in window?'instant':'auto'});
}
$$('.nav-item').forEach(b=>b.onclick=()=>goto(b.dataset.view));
/* ---------- sections: sidebar groups, breadcrumb, sub-navigation, #/view deep links ----------
   The section table is src/navmodel.js. Collapsing a sidebar section only hides its links; the
   section holding the open page is always expanded. A deep link (#/positions) opens that page,
   and the browser Back/Forward buttons move between pages. */
let navCollapsed=new Set(parseCollapsed(JSON.stringify(store.get('nav_closed',DEFAULT_COLLAPSED))));
/* The PC account section belongs to the PC app: the website's menu leaves it out (owner decision, 24 Dec 2026). */
for(const g of NAV_GROUPS)if(!groupVisible(g,location.hostname)){
  const el=document.querySelector('#mainNav [data-nav-group="'+g.id+'"]'); if(el)el.hidden=true;
  const quick=$('#mobPortfolioBtn'); if(quick&&g.views.includes('portfolio'))quick.hidden=true;
}
function paintNavGroups(view){
  const current=groupOf(view);
  $$('#mainNav .nav-group').forEach(el=>{
    const id=el.dataset.navGroup, here=!!current&&current.id===id;
    const collapsed=navCollapsed.has(id)&&!here;
    el.classList.toggle('collapsed',collapsed);
    el.classList.toggle('has-current',here);
    const head=el.querySelector('[data-nav-group-toggle]');
    if(head)head.setAttribute('aria-expanded',collapsed?'false':'true');
  });
}
function syncNavSections(view){
  paintNavGroups(view);
  const sec=$('#topSection');
  if(sec){ const c=crumbOf(view); sec.textContent=c; sec.hidden=!c; }
  const bar=$('#viewSubnav'); if(!bar)return;
  const items=subnavOf(view);
  bar.replaceChildren();
  for(const it of items){
    const a=document.createElement('a');
    a.href=hashOf(it.view); a.dataset.subnavView=it.view; a.textContent=it.related?it.label+' \u2197':it.label;
    if(it.current)a.setAttribute('aria-current','page');
    if(it.related){ a.className='related'; a.title='Opens a page in '+it.group; }
    bar.appendChild(a);
  }
  bar.hidden=!items.length;
  /* narrow screens scroll the strip sideways: bring the open page's link into view */
  const cur=bar.querySelector('a[aria-current="page"]');
  if(cur&&bar.scrollWidth>bar.clientWidth)bar.scrollLeft=Math.max(0,cur.offsetLeft-bar.offsetLeft-(bar.clientWidth-cur.offsetWidth)/2);
}
function navRoute(view,replace){
  try{
    const h=hashOf(view); if(!h)return;
    const url=location.pathname+location.search+h;
    if(location.hash===h){ if(!(history.state&&history.state.view===view))history.replaceState({view},'',url); return; }
    if(replace)history.replaceState({view},'',url); else history.pushState({view},'',url);
  }catch(_e){}
}
$('#mainNav').addEventListener('click',e=>{
  const head=e.target.closest('[data-nav-group-toggle]'); if(!head)return;
  const id=head.dataset.navGroupToggle, g=groupOf(state.view);
  if(g&&g.id===id)return; /* the open page's section always stays visible */
  if(navCollapsed.has(id))navCollapsed.delete(id); else navCollapsed.add(id);
  store.set('nav_closed',[...navCollapsed]);
  paintNavGroups(state.view);
});
$('#viewSubnav')?.addEventListener('click',e=>{
  const a=e.target.closest('a[data-subnav-view]'); if(!a)return;
  e.preventDefault();
  if(a.dataset.subnavView!==state.view)goto(a.dataset.subnavView);
});
window.addEventListener('popstate',e=>{
  /* Only our own page entries and #/view links are routes; a plain in-page "#" link is not. */
  const v=viewFromHash(location.hash)||(e.state&&typeof e.state.view==='string'&&VIEW_META[e.state.view]?e.state.view:null);
  if(!v||v===state.view)return;
  goto(v,{fromHistory:true});
  if(state.view!==v)navRoute(state.view,true); /* navigation refused (unsaved Settings): keep the address on the open page */
});
try{ if(!(history.state&&history.state.view))history.replaceState(Object.assign({},history.state||{},{view:viewFromHash(location.hash)||'overview'}),''); }catch(_e){}
syncNavSections(state.view||'overview');
document.addEventListener('click',e=>{
  const g=e.target.closest('[data-goto]'); if(g){
    goto(g.dataset.goto);
    const target=g.dataset.gotoSection;
    if(target)setTimeout(()=>{ if(/^[A-Za-z][\w-]*$/.test(target))document.querySelector(`#settingsSubnav [data-set-jump="${target}"]`)?.click(); const section=document.getElementById(target); if(section&&section.scrollIntoView)section.scrollIntoView({behavior:'smooth',block:'start'}); },40);
  }
});
/* The countdowns and stand-aside states of the News view, and the release note in the line above the chart,
   follow the clock and not the price feed: they keep running when no price tick arrives. */
setInterval(()=>{ try{
  /* Keep the shared calendar current while the app is open so scheduled alerts do not depend on which view is selected. */
  if(calendarDue())loadCalendar().then(()=>{ if(state.view==='news')paintNewsCal(); }).catch(()=>{});
  checkScheduledNewsAlerts();
  if(state.view==='news')updateNewsTimeline(); else if(state.view==='trade'){ updateChartLevels();msTick();if(chartDisplayMode==='signal'&&Date.now()-chartSignalPlotAt>45000)refreshChartSignalPlot();if(Date.now()-shortOutlookViewCheck.trade>10000){shortOutlookViewCheck.trade=Date.now();refreshChartOutlook();} } else if(state.view==='gold'){if(Date.now()-shortOutlookViewCheck.gold>10000){shortOutlookViewCheck.gold=Date.now();refreshGoldOutlook();}} else if(state.view==='watch'){if(Date.now()-shortOutlookViewCheck.watch>15000){shortOutlookViewCheck.watch=Date.now();refreshWatchOutlooks();}} else if(state.view==='state'&&marketStateCentreMode()==='classic')msTick();
}catch(e){} },1000);
/* News view: a market named beside a headline or a release opens its chart. */
document.addEventListener('click',e=>{
  const m=e.target.closest('[data-news-open]'); if(!m)return;
  e.preventDefault();
  const sym=m.dataset.newsOpen;
  if(bySym[sym]){ setChartSymbol(sym); goto('trade'); }
});
function openSidebar(){ $('#sidebar').classList.add('open'); $('#scrim').classList.add('open'); $('#hamburger').setAttribute('aria-expanded','true'); try{ document.body.style.overflow='hidden'; }catch(e){} }
function closeSidebar(){ $('#sidebar').classList.remove('open'); $('#scrim').classList.remove('open'); $('#hamburger').setAttribute('aria-expanded','false'); try{ document.body.style.overflow=''; }catch(e){} }
$('#hamburger').onclick=openSidebar;
$('#scrim').onclick=closeSidebar;

/* ================================================================
   SESSION / CONNECT (Deriv · Exness · live-markets-only)
   ================================================================ */
function showApp(name,mode){
  state.user=name; state.mode=mode||'live';
  store.set('session',{name,mode:state.mode,brokerMode:state.broker&&state.broker.mode||''});
  $('#authScreen').classList.add('hidden');
  $('#appShell').classList.add('ready');
  $('#sideName').textContent=name;
  $('#sideAvatar').textContent=(name[0]||'L').toUpperCase();
  const sub=state.mode==='deriv'?(state.broker?.mode==='cloud_readonly'?'Deriv · read-only':'Deriv account'):{mt5:'Exness via bridge',live:'Live markets · no trading'}[state.mode];
  $('#sideSub').textContent=sub;
  const h=new Date().getHours();
  const greeting=$('#ovGreeting'); if(greeting)greeting.textContent=(h<12?'Good morning':h<18?'Good afternoon':'Good evening')+', '+name.charAt(0).toUpperCase()+name.slice(1);
  updateSessionInfo();
  boot();
}
function updateSessionInfo(){
  const el=$('#sessionInfo'); if(!el)return;
  if(state.broker?.type==='deriv'){
    const a=state.broker.account||{};
    el.textContent=state.broker.mode==='cloud_readonly'
      ?'Deriv '+a.loginid+(a.fullname?' · '+a.fullname:'')+' · balance '+(a.balance!=null?a.balance+' '+a.currency:'—')+'. Read-only; token is held in this tab and sent directly to Deriv only — not to Cloudflare.'
      :'Deriv '+a.loginid+(a.fullname?' · '+a.fullname:'')+' · balance '+(a.balance!=null?a.balance+' '+a.currency:'—')+'. PAT held for this session only.';
  }else if(state.broker?.type==='mt5'){
    const a=state.broker.account||{};
    const refreshed=state.mt5LastSnapshotAt?new Date(state.mt5LastSnapshotAt).toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit',second:'2-digit'}):(state.mt5SnapshotFailed?'refresh failed':'sync pending');
    el.textContent='Exness via local bridge · account '+(a.login||'••••')+' · balance '+fmtAcctMoney(a.balance,a.currency)+' · equity '+fmtAcctMoney(a.equity,a.currency)+' · free margin '+fmtAcctMoney(a.margin_free,a.currency)+' · leverage '+(a.leverage?'1:'+a.leverage:'unknown')+' · MT5 sync '+refreshed+'.';
  }else{
    el.textContent='Live markets only — no broker connected, order placement locked.';
  }
}
function signOut(){
  sessLog.add('signed','Signed out');
  if(state.broker?.type==='mt5')mt5SnapshotEpoch++;
  store.del('session'); state.user=null; state.broker=null; state.balance=null;
  state.mt5LivePositions=null; state.mt5LastSnapshotAt=null; state.mt5SnapshotFailed=false;
  state.connections={deriv:false,mt5:false}; save();
  patStore.forget(); clearMt5Session(); forgetMt5Identity();
  ['exnessLogin','mt5Login','exnessServer','mt5Server','exnessPass','mt5Pass','mt5Token','derivAppId','derivPat','derivApp','derivToken'].forEach(id=>{const e=document.getElementById(id);if(e)e.value='';});
  clearMt5AuthBridgeToken();
  try{ bridge.disconnectBridge('signed out'); }catch(e){}
  $('#appShell').classList.remove('ready');
  $('#authScreen').classList.remove('hidden');
  authResetAfterSignOut();
  closeSidebar();
}

/* --- Deriv connect: server validates + hands out limits, then the
       browser authorizes on Deriv's official WS (Cloudflare blocks
       datacenter IPs, home/mobile networks are fine). PAT stays
       session-only. --- */
async function connectDeriv(appId,pat){
  if(!BROKER_SCOPE.derivConnectivity)throw new Error('DERIV CONNECTIVITY DISABLED — Exness only.');
  if(await isCloudflareHostedApp()){
    /* Cloudflare staging authorizes directly with Deriv from this tab. The
       credential and account response are never sent to the Worker. */
    const info=await derivWsAuthorize(appId,pat);
    const scopes=Array.isArray(info.scopes)?info.scopes.map((s)=>String(s).toLowerCase()):[];
    if(!scopes.includes('read')||scopes.some((scope)=>scope!=='read')){
      throw new Error('Cloudflare staging accepts only a Deriv Classic API token with the Read scope and no other scopes. Create a read-only token; Trade, Payments, and Admin scopes are rejected.');
    }
    patStore.set(pat);
    patStore.setAppId(appId);
    state.broker={type:'deriv',pat,appId,account:info,observedAt:Date.now(),mode:'cloud_readonly',limits:null};
    state.balance=info.balance!=null?Number(info.balance):null;
    state.connections.deriv=true; save();
    store.set('session',{name:'Deriv',mode:'deriv',brokerMode:'cloud_readonly'});
    return info;
  }
  const res=await api('/api/deriv/connect',{method:'POST',body:{appId},headers:{'x-deriv-pat':pat,'x-deriv-appid':appId||''}});
  if(!res.ok){ const e=await res.json().catch(()=>({})); throw new Error(e.detail||('Deriv connect failed ('+res.status+')')); }
  const gate=await res.json();
  const info=await derivWsAuthorize(appId,pat);
  patStore.set(pat);
  patStore.setAppId(appId);
  state.broker={type:'deriv',pat,appId,account:info,observedAt:Date.now(),mode:'pat_browser',limits:gate.limits};
  state.balance=info.balance!=null?Number(info.balance):null;
  state.connections.deriv=true; save();
  store.set('session',{name:'Deriv',mode:'deriv',brokerMode:'pat_browser'});
  return info;
}
/* --- NEW-API PAT client (server-side session; browser only holds sid) --- */
async function patConnect(appId,pat){
  if(!BROKER_SCOPE.derivConnectivity)throw new Error('DERIV CONNECTIVITY DISABLED — Exness only.');
  if(await isCloudflareHostedApp())throw new Error('New-API PAT/server sessions are disabled on Cloudflare staging. Use a Deriv Classic token with Read-only scope; it is authorized directly by Deriv from this browser tab.');
  const res=await api('/api/deriv/pat/session',{method:'POST',body:{appId},headers:{'x-deriv-pat':pat,'x-deriv-appid':appId||''}});
  const j=await res.json().catch(()=>({}));
  if(!res.ok)throw new Error(j.detail||j.error||('PAT connect failed ('+res.status+')'));
  return j;
}
async function patAfterConnect(sess,appId,pat){
  patStore.set(pat);
  state.broker={type:'deriv',mode:'pat_server',sid:sess.sid,accountId:sess.primary.account_id,appId,account:sess.primary,observedAt:Date.now(),accounts:sess.accounts,limits:sess.limits,environment:sess.environment};
  state.balance=sess.primary.balance!=null?Number(sess.primary.balance):null;
  patStore.setAppId(appId);
  state.connections.deriv=true; save();
  store.set('session',{name:'Deriv',mode:'deriv',brokerMode:'pat_server'});
  renderPatAccounts();
  sessLog.add('connected','Deriv connected ('+(sess.environment||'')+')');
  notify('Deriv verified (PAT)','Secure server session · '+String(sess.environment||'').toUpperCase()+' · account '+maskIdentifier(sess.primary.account_id)+'. Deriv order submission stays disabled.','ok');
  authAfterDerivVerified();
}
async function patProposal(sess,{symbol,side,amount,duration,duration_unit}){
  const res=await api('/api/deriv/pat/proposal',{method:'POST',body:{sid:sess.sid,accountId:sess.accountId,symbol,side,amount,duration,duration_unit},headers:{'x-aurum-user':state.user||'local'}});
  const j=await res.json().catch(()=>({}));
  if(!res.ok)throw Object.assign(new Error(j.detail||j.error||('Quote failed ('+res.status+')')),{code:j.error});
  return j;
}
async function patConfirm(ticket){
  assertExecutionAvailable(); // Retained READ-ONLY boundary: no broker action during historical-code rollback.
  const res=await api('/api/deriv/pat/confirm',{method:'POST',body:{ticket},headers:{'x-aurum-user':state.user||'local'}});
  const j=await res.json().catch(()=>({}));
  if(!res.ok)throw new Error(j.detail||j.error||'Buy failed');
  return j;
}
async function patClose(contractId,stake){
  assertExecutionAvailable(); // Retained READ-ONLY boundary: no broker action during historical-code rollback.
  const doCall=()=>api('/api/deriv/pat/close',{method:'POST',body:{sid:state.broker.sid,contract_id:contractId,stake},headers:{'x-aurum-user':state.user||'local'}}).then(async(res)=>{
    const j=await res.json().catch(()=>({}));
    if(!res.ok)throw Object.assign(new Error(j.detail||j.error||'Close failed'),{code:j.error});
    return j;
  });
  return patCall(doCall);
}

/* --- Deriv contract duration: Deriv offers different ranges per symbol
   (forex usually starts at 15 minutes; synthetics allow 5m). The server
   clamps to the real range via contracts_for — this default just avoids
   the common 5m-on-forex rejection. --- */
function derivDurationFor(sym){
  return /^[A-Z]{3}\/[A-Z]{3}$/.test(String(sym||''))?{duration:15,duration_unit:'m'}:{duration:5,duration_unit:'m'};
}
/* Target-exit strategy: 1h forex / 15m synthetics — Deriv's resale (is_valid_to_sell)
   typically unlocks on these mid-life, so the auto target-close can really execute. */
function targetDurFor(sym){
  return /^[A-Z]{3}\/[A-Z]{3}$/.test(String(sym||''))?{duration:1,duration_unit:'h'}:{duration:15,duration_unit:'m'};
}
/* ---- index CFD quotes via the Exness bridge (no Deriv feed for these) ----
   When connected, polls the six supported analysis-only index symbols plus any
   held/watchlist symbols every 2.5s. Fresh broker tick + trade mode is used for
   the status badge; no order route is involved. */
let idxQuoteT=null;
function mt5IndicesNeedingQuotes(){
  if(!state.broker||state.broker.type!=='mt5')return [];
  const catalog=INSTR.filter((I)=>I.c==='indices').map((I)=>I.s);
  const held=state.positions.filter((p)=>{ const I=bySym[p.sym]; return I&&I.c==='indices'; }).map((p)=>p.sym);
  const cur=state.chart&&bySym[state.chart.sym]&&bySym[state.chart.sym].c==='indices'?[state.chart.sym]:[];
  const watch=(state.watchlist||[]).map((w)=>w.id).filter((id)=>bySym[id]&&bySym[id].c==='indices');
  return [...new Set([...catalog,...cur,...held,...watch])].slice(0,20);
}
async function pumpIndexQuotes(){
  const syms=mt5IndicesNeedingQuotes();
  if(!syms.length)return;
  try{
    const r=await bridgeMod.quoteBridge(syms);
    for(const q of (r&&r.quotes)||[]){
      const base=syms.find((sn)=>q.symbol&&q.symbol.toLowerCase().replace(/[^a-z0-9]/g,'').startsWith(sn.replace('/','').toLowerCase()));
      const target=base?bySym[base]:null;
      const px=(q.bid&&q.ask)?(q.bid+q.ask)/2:(q.bid||q.ask||null);
      if(target&&px!=null&&Number.isFinite(px)){
        const tickMs=Number(q.time)>0?Number(q.time)*1000:0;
        const newTick=tickMs>0&&tickMs!==target.t;
        target.p=px;
        target.t=tickMs;
        /* The broker quote's own bid / ask (kept with the same tick time; shown as Bid / Ask and spread in the Command Centre). */
        target.bid=Number(q.bid)>0?Number(q.bid):null;
        target.ask=Number(q.ask)>0?Number(q.ask):null;
        target.mt5TradeMode=q.trade_mode==null?null:Number(q.trade_mode);
        quotes.put(base,{price:px,bid:q.bid,ask:q.ask,at:tickMs,source:'mt5'});
        target.mt5QuoteSymbol=String(q.symbol||'');
        if(newTick){target.hist.push(px); if(target.hist.length>120)target.hist.shift();}
      }
    }
  }catch(e){ /* bridge not running — the login card says so; nothing to fake */ }
}
setInterval(()=>{ try{ pumpIndexQuotes(); }catch(e){} },2500);
function durMs(du){ return Number(du.duration)*(du.duration_unit==='m'?60000:du.duration_unit==='h'?3600000:du.duration_unit==='d'?86400000:1000); }
function durHuman(du){
  const n=Number(du.duration);
  if(du.duration_unit==='m')return n+(n===1?' minute':' minutes');
  if(du.duration_unit==='h')return n+(n===1?' hour':' hours');
  if(du.duration_unit==='d')return n+(n===1?' day':' days');
  return n+' ticks';
}
/* wall-clock settle preview: "in 23h 59m · settles tomorrow 05:59 (device time)" */
function settleText(du){
  const ms=durMs(du);
  const t=new Date(Date.now()+ms);
  const now=new Date();
  const dayDiff=Math.round((new Date(t.getFullYear(),t.getMonth(),t.getDate())-new Date(now.getFullYear(),now.getMonth(),now.getDate()))/86400000);
  const day=dayDiff===0?'today':dayDiff===1?'tomorrow':t.toLocaleDateString(undefined,{weekday:'short',day:'numeric',month:'short'});
  return 'in '+expiresFmt(Math.max(1,Math.round(ms/1000)))+' · '+day+' '+t.toTimeString().slice(0,5)+' (device time)';
}
function longLockWarn(du,I){
  const mins=durMs(du)/60000;
  if(mins<60)return '';
  if(I&&(I.c==='forex'||I.c==='commodities'))return ' ⚠ LONG + Deriv-locked family: expect to hold this one to settlement.';
  return ' ⚠ Long contract — you may not be able to close it early.';
}
function readDurationSel(sym){
  const v=$('#orderDuration')?$('#orderDuration').value:'';
  const m=/^(\d+)([smhd])$/.exec(String(v||''));
  return m?{duration:Number(m[1]),duration_unit:m[2]}:derivDurationFor(sym);
}

/* --- real/demo account switcher (PAT session; balances refreshable) --- */
async function patRefreshAccounts(){
  const doCall=async()=>{
    const sess=state.broker; if(!sess||sess.type!=='deriv')throw new Error('No Deriv PAT session.');
    const res=await api('/api/deriv/pat/refresh',{method:'POST',body:{sid:sess.sid},headers:{'x-aurum-user':state.user||'local'}});
    const j=await res.json().catch(()=>({}));
    if(!res.ok)throw Object.assign(new Error(j.detail||j.error||'Refresh failed'),{code:j.error});
    return j.accounts||[];
  };
  return patCall(doCall);
}
let readOnlyAccountRevision = 0;
function invalidateReadOnlyAccountPresentation() {
  readOnlyAccountRevision++;
  state.readOnlyIdentityPending = true;
  updateAccountTopBar();
}
async function switchDerivAccount(accountId){
  const b=state.broker;
  if(!b||b.type!=='deriv'||typeof accountId!=='string'||!accountId)return;
  invalidateReadOnlyAccountPresentation();
  const revision=readOnlyAccountRevision;
  let accounts;
  try { accounts=await patRefreshAccounts(); }
  catch (_) { if(revision===readOnlyAccountRevision)toast('Account unavailable','Fresh account evidence could not be verified. Existing saved data is unchanged.','warn');return; }
  if(revision!==readOnlyAccountRevision||state.broker!==b||!Array.isArray(accounts))return;
  const acct=accounts.find(a=>a?.account_id===accountId);
  if(!acct)return;
  const type=typeof acct.account_type==='string'?acct.account_type.toLowerCase():'';
  const environment=['demo','virtual'].includes(type)?'demo':type==='real'?'real':null;
  if(!environment)return;
  if(acct.is_virtual!=null && (typeof acct.is_virtual!=='boolean'&&acct.is_virtual!==0&&acct.is_virtual!==1 || (acct.is_virtual===true||acct.is_virtual===1)!==(environment==='demo')))return;
  const balance=typeof acct.balance==='number'&&Number.isFinite(acct.balance)?acct.balance:null;
  b.accounts=accounts;b.accountId=acct.account_id;b.account=acct;b.environment=environment;
  b.observedAt=Date.now();state.balance=balance;state.readOnlyIdentityPending=false;
  save();updateAccountTopBar();updateSessionInfo();renderPortfolio();renderPatAccounts();updateTradeHeader();
  toast('Read-only account selected','Fresh '+environment.toUpperCase()+' account response received. DEMO and REAL execution remain unavailable.','ok');
}

function renderPatAccounts(){
  const b=state.broker;
  document.querySelectorAll('[data-pat-accounts]').forEach(el=>{
    if(!b||b.type!=='deriv'||!Array.isArray(b.accounts)||!b.accounts.length){ el.innerHTML=''; el.style.display='none'; return; }
    el.style.display='block';
    const only=b.accounts.length===1;
    el.innerHTML='<div class="faint" style="margin-bottom:6px">Read-only account — refresh and verify identity before switching:</div>'
      +'<div style="display:flex;gap:6px;flex-wrap:wrap">'+b.accounts.map(a=>{
        const demo=/demo|virtual/i.test(a.account_type);
        const sel=a.account_id===b.accountId;
        return '<button type="button" class="side-btn'+(sel?' sel-buy':'')+'" data-acct="'+escHtml(a.account_id)+'" style="min-width:150px">'
          +(demo?'DEMO':'REAL')+' · '+escHtml(a.currency)+' · '+(a.balance!=null?escHtml(String(a.balance)):'—')+(sel?' ✓':'')+'</button>';
      }).join('')+'</div>'
      +(only?'<div class="hint" style="margin-top:6px">Deriv returned only this account for your PAT. If your REAL account is missing, open <b>app.deriv.com</b>, add/enable a real <b>Options</b> trading account, then press “Refresh balances” — it appears here without reconnecting.</div>':'')
      +'<button type="button" class="btn ghost sm" id="patRefreshBtn" style="margin-top:8px">Refresh balances</button>';
    el.querySelectorAll('[data-acct]').forEach(btn=>{ btn.onclick=()=>switchDerivAccount(btn.getAttribute('data-acct')); });
    const rb=el.querySelector('#patRefreshBtn');
    if(rb)rb.onclick=async()=>{
      rb.disabled=true; rb.textContent='Refreshing…';
      try{
        const accts=await patRefreshAccounts();
        state.broker.accounts=accts;
        const cur=accts.find(a=>a.account_id===state.broker.accountId)||accts[0];
        if(cur){ state.broker.accountId=cur.account_id; state.broker.account=cur; state.broker.environment=/demo|virtual/i.test(cur.account_type)?'demo':'real'; state.balance=cur.balance!=null?Number(cur.balance):null; }
        save(); renderPatAccounts(); updateSessionInfo(); renderPortfolio();
        toast('Balances updated','Fresh balances fetched from Deriv.','ok');
      }catch(e){ toast('Refresh failed',String(e.message||e),'err'); }
      finally{ rb.disabled=false; rb.textContent='Refresh balances'; }
    };
  });
}

/* --- session activity log (Settings): connects, restores, expiries, sign-outs --- */
const sessLog={
  entries(){ try{ return JSON.parse(localStorage.getItem('aurum_sesslog')||'[]'); }catch(e){ return []; } },
  add(kind,text){
    try{ const a=sessLog.entries(); a.unshift({t:Date.now(),kind,text:String(text||'').slice(0,90)}); localStorage.setItem('aurum_sesslog',JSON.stringify(a.slice(0,20))); }catch(e){}
    if(typeof renderSessLog==='function')renderSessLog();
  }
};
function renderSessLog(){
  const el=$('#sessLog'); if(!el)return;
  const a=sessLog.entries();
  el.innerHTML=a.length?a.slice(0,10).map((e)=>'<li style="margin:2px 0"><span class="faint tiny">'+new Date(e.t).toLocaleTimeString()+'</span> — '+escHtml(e.text)+'</li>').join(''):'<li class="faint">No session activity yet.</li>';
}

/* --- silent PAT session heal: server restarts and deploys wipe the
   in-memory session BY DESIGN (the PAT is never written to disk). If this
   browser still holds the session PAT + App ID, re-authenticate once and
   retry the failed action instead of nagging "Reconnect your PAT". --- */
let patHealInFlight=null;
async function patHeal(){
  if(!BROKER_SCOPE.derivConnectivity)return;
  if(patHealInFlight)return patHealInFlight;
  patHealInFlight=(async()=>{
    try{
      const pat=patStore.get(), appId=(state.broker&&state.broker.appId)||patStore.getAppId();
      if(!pat||!appId)throw new Error('no_session');
      const sess=await patConnect(appId,pat);
      state.broker={type:'deriv',mode:'pat_server',sid:sess.sid,accountId:sess.primary.account_id,appId,account:sess.primary,observedAt:Date.now(),accounts:sess.accounts,limits:sess.limits,environment:sess.environment};
      state.balance=sess.primary.balance!=null?Number(sess.primary.balance):null;
      state.connections.deriv=true; save();
      renderPatAccounts(); updateSessionInfo();
      sessLog.add('restored','Session restored automatically (server restarted)');
      resumeAutoTrade();
      toast('Session restored','The server restarted — your Deriv session was re-established automatically.','ok');
      return state.broker;
    }finally{ setTimeout(()=>{patHealInFlight=null;},0); }
  })();
  return patHealInFlight;
}
function isNoSessionErr(e){ return /no_session|pat_session_failed|session expired|Reconnect your Deriv PAT/i.test(String((e&&e.message)||e)); }
async function patCall(fn){
  try{ return await fn(); }
  catch(e){
    if(!isNoSessionErr(e))throw e;
    await patHeal();
    return await fn(); /* retry once with the fresh sid */
  }
}

/* --- Exness connect (local bridge; honest failure when not running) --- */
/* ---- 20i: hard stop for the HTTPS-window trap ----
   An https page can NEVER open the PC's local bridge socket (the browser
   blocks it silently). Stop pretending: show the guaranteed path as the
   primary action instead of a wall of retry text. */
async function httpsLocalGuard(url){
  try{ if(location.protocol!=='https:') return true; }catch(e){ return true; }
  if(!/localhost|127\.0\.0\.1|\[::1\]/.test(String(url||''))) return true;
  try{ if(sessionStorage.getItem('aurum_https_override')==='1') return true; }catch(e){}
  return new Promise(resolve=>{
    const ov=document.createElement('div'); ov.className='modal-overlay open';
    ov.innerHTML='<div class="modal"><h3 class="cbT">Open the local trading app</h3>'
      +'<p class="msub">This HTTPS window <b>cannot</b> open the PC\'s local bridge — the browser blocks the connection before anything runs (your bridge is fine). '
      +'The <b>local trading app</b> works every time: same workspace, served by the bridge itself on one port.</p>'
      +'<div class="modal-actions"><button class="btn ghost" id="hlgAnyway">Try anyway (I allowed the browser permissions)</button>'
      +'<button class="btn primary" id="hlgOpen">Open the local app ↗</button></div></div>';
    document.body.appendChild(ov);
    ov.querySelector('#hlgOpen').onclick=()=>{ try{ window.open('http://127.0.0.1:8788/app','_blank','noopener'); }catch(e){} ov.remove(); resolve(false); };
    ov.querySelector('#hlgAnyway').onclick=()=>{ try{ sessionStorage.setItem('aurum_https_override','1'); }catch(e){} ov.remove(); resolve(true); };
  });
}
async function connectMt5(url,login,password,server,token,sessionOptions={}){
  if(sessionOptions.consent!==true)throw new Error('Explicit read-only session consent is required before connecting.');
  const selectedMode=sessionOptions.environment||'';
  document.querySelectorAll('[data-mt5-session-consent]').forEach(node=>node.checked=false);
  if(!['real','demo'].includes(selectedMode))throw new Error('Select REAL or DEMO explicitly before connecting.');
  if(!String(server||'').trim())throw new Error('Enter the exact Exness MT5 server shown in the Exness Personal Area.');
  sniperExecConfig.execEnabled=false;sniperExecConfig.autoProfitCloseEnabled=false;saveSniperExecConfig();
  if(typeof disableAutoTrade==='function')disableAutoTrade('off','MT5 authentication requires fresh execution authorization');
  if(!(await httpsLocalGuard(url))) throw new Error('Stopped on purpose: press Connect in the LOCAL trading app (the tab that just opened — http://127.0.0.1:8788/app). That path always works.');
  const health=await bridge.healthBridge(url,token);
  authUi.bridge=health;
  if(health.ok){const node=$('#mt5LastHealth');if(node)node.textContent='Last successful bridge health check: '+new Date(health.checked_at||Date.now()).toLocaleString();}
  if(!health.ok){ toast('Bridge not available',safeText(health.message),'err'); throw Object.assign(new Error(safeText(health.message)),{code:health.state==='protocol'?'BRIDGE_PROTOCOL_ERROR':'BRIDGE_UNREACHABLE',diagnostic:health.diagnostic,diagnostic_id:health.diagnostic?.diagnostic_id}); }
  let account;
  try {account=await bridge.connectBridge(health.url||url,{login,password,server:server||'',token,environment:selectedMode,sessionConsent:BROKER_SCOPE.sessionConsent,transport:health.transport||''});}
  finally {document.querySelectorAll('[data-mt5-session-consent]').forEach(node=>node.checked=false);['exnessPass','mt5Pass'].forEach(id=>{const node=document.getElementById(id);if(node)node.value='';});}
  ['exnessPass','mt5Pass'].forEach(id=>{const el=document.getElementById(id);if(el)el.value='';});
  const result=$('#mt5AuthResult');
  if(result)result.hidden=false;
  if(result)result.textContent=account.diagnostics?.auth_test_mode?'MT5 account authenticated successfully. AUTH TEST MODE: all bridge execution disabled.':account.readOnly
    ?'Exness '+String(account.environment).toUpperCase()+' account verified for this session. Sign-in never sends orders; each order needs its own confirmation. Deriv order submission stays disabled in this release.'
    :'MT5 account authenticated successfully. '+String(account.environment||'').toUpperCase();
  const last=$('#mt5LastSuccess');if(last)last.textContent='Last successful connection: '+new Date().toLocaleString();
  const diagnostics=$('#mt5AuthDiagnostics');if(diagnostics)diagnostics.textContent=JSON.stringify(redact(account.diagnostics||{},[],{omitSecrets:true}),null,2);
  mt5PermissionReport=account.diagnostics?.permissions||null;
  mt5PermissionRefreshFailed=false;
  mt5SnapshotEpoch++;
  state.broker={type:'mt5',account};
  mt5DealsHistoryCache=[];executionJournalRows=[];
  state.cfdSpec=null;
  goldMt5SymbolCache={name:'',at:0};
  state.mt5LivePositions=null; state.mt5LastSnapshotAt=null; state.mt5SnapshotFailed=false;
  refreshMt5SizePlan();
  { /* leverage transparency: our CFD sizing treats the stake as NOTIONAL
      exposure, so P/L is identical at any leverage — leverage only changes
      how much margin is locked. Show the real numbers where you connect. */
    const lv=account&&account.leverage;
    if(lv&&!account.readOnly&&!account.diagnostics?.auth_test_mode)toast(account?.environment==='demo'?'Exness DEMO account verified':account?.environment==='real'?'Exness REAL account verified':'Exness account mode unverified','MT5 reports leverage 1:'+lv+'; leverage never multiplies your P/L in this app. Authentication and permission flags do not authorize an order. Fresh risk checks and explicit per-order confirmation remain required. App automated entries and automatic position management remain disabled.','ok');
  }
  state.balance=account.balance!=null?Number(account.balance):null;
  state.connections.mt5=true; save();
  store.set('session',{name:'Exness',mode:'mt5'});
  void refreshMt5Snapshot(true);
  return account;
}

let mt5SyncBusy=false, mt5SnapshotEpoch=0;
/* Trading & Portfolio (src/portfolio): the ONE shared broker book, its pages, and the app's single execution store. */
let portfolioBook=null, portfolioCentre=null, sharedManualStore=null;
let mt5PermissionReport=null, mt5PermissionRefreshFailed=false, mt5PermissionBusy=false;
function paintMt5Permissions(){
  const node=$('#mt5PermissionStatus');
  if(node)node.textContent=formatMt5Permissions(mt5PermissionReport,{
    connected:state.broker?.type==='mt5'&&bridge.bridgeStatus().status==='connected',
    refreshFailed:mt5PermissionRefreshFailed
  });
}
async function refreshMt5Permissions(){
  if(mt5PermissionBusy)return;
  if(state.broker?.type!=='mt5'||bridge.bridgeStatus().status!=='connected'){paintMt5Permissions();return;}
  const epoch=mt5SnapshotEpoch;
  mt5PermissionBusy=true;
  try{
    const reply=await bridge.bridgeDiagnostics();
    if(epoch!==mt5SnapshotEpoch)return;
    if(reply?.type!=='diagnostics')throw new Error('Permission diagnostic unavailable');
    mt5PermissionReport=reply.diagnostics?.permissions||null;
    mt5PermissionRefreshFailed=false;
  }catch(_error){if(epoch===mt5SnapshotEpoch)mt5PermissionRefreshFailed=true;}
  finally{mt5PermissionBusy=false;paintMt5Permissions();}
}
const mt5PermissionRefresh=$('#mt5PermissionRefresh');
if(mt5PermissionRefresh)mt5PermissionRefresh.onclick=()=>void refreshMt5Permissions();
setInterval(paintMt5Permissions,1000);
paintMt5Permissions();
async function refreshMt5Snapshot(showToast=false){
  if(state.broker?.type!=='mt5'||mt5SyncBusy)return false;
  const epoch=mt5SnapshotEpoch;
  mt5SyncBusy=true;
  try{
    const [acct,positions]=await Promise.all([bridge.bridgeAccount(),bridge.bridgePositions()]);
    if(state.broker?.type!=='mt5'||epoch!==mt5SnapshotEpoch)return false;
    if(acct?.type!=='account'||positions?.type!=='positions'||!Array.isArray(positions.list))throw new Error('Incomplete broker snapshot');
    const a=state.broker.account||{};
    state.broker.account=Object.assign({},a,acct,{
      balance:acct.balance,equity:acct.equity,margin:acct.margin,margin_free:acct.margin_free,
      net_target_close_supported:acct.net_target_close_supported===true,
      entry_quality_policy:acct.entry_quality_policy,journal_account_key:acct.journal_account_key,entry_fee_configured:acct.entry_fee_configured,
      margin_level:acct.margin_level,profit:acct.profit,daily_realized_pl:acct.daily_realized_pl,
      open_positions_count:acct.open_positions_count,pending_orders_count:acct.pending_orders_count,ts:acct.ts,
      currency:acct.currency||a.currency,leverage:acct.leverage||a.leverage||null,
      environment:acct.environment||null,demo:acct.environment==='demo'?true:acct.environment==='real'?false:null,tradeMode:acct.trade_mode??a.tradeMode??null
    });
    state.balance=acct.balance!=null&&Number.isFinite(Number(acct.balance))?Number(acct.balance):null;
    state.mt5LivePositions=Array.isArray(positions.list)?positions.list:null;
    state.mt5LastSnapshotAt=Date.now(); state.mt5SnapshotFailed=false; state.mt5SnapshotError='';
    if(typeof updateAccountTopBar==='function')updateAccountTopBar();
    updateSessionInfo(); updateKpis(); updatePortfolioLive();
    refreshMt5SizePlan();
    void refreshMt5Permissions();
    if(state.view==='overview')renderOverview();
    if(state.view==='positions' && typeof renderUnifiedOpenPositions==='function')renderUnifiedOpenPositions();
    ingestPortfolioBook(epoch,positions);
    if(showToast)toast('MT5 refreshed',(state.mt5LivePositions||[]).length+' live position(s) · balance/equity from the connected terminal.','ok');
    return true;
  }catch(_e){
    /* Owner report 20 Dec 2026 ("Broker: Disconnected"): one slow or dropped read no longer ends the Exness
       session. The snapshot is marked failed (no execution authority, the pill says why) and the next 15 s read
       decides. A proven-invalid session is ended by the bridge module itself (SESSION_* / identity codes). */
    if(epoch!==mt5SnapshotEpoch)return false;
    state.mt5SnapshotFailed=true;
    state.mt5SnapshotError=String(_e?.code||_e?.message||'').slice(0,120);
    if(portfolioBook)portfolioBook.ingestFailure('The broker sync failed; the last confirmed values are shown.');
    if(typeof updateAccountTopBar==='function')updateAccountTopBar();
    updateSessionInfo(); updateKpis(); renderMt5BrokerPositions(); paintExposureReconcile();
    if(showToast)toast('MT5 refresh failed','Could not refresh from the local bridge. Last confirmed values remain shown.','err');
    return false;
  }finally{ mt5SyncBusy=false; }
}
/* The one broker sync feeds the shared book: positions now, pending orders as soon as they are read. */
function ingestPortfolioBook(epoch,positions){
  if(!portfolioBook)return;
  portfolioBook.ingest({positions});
  const fresh=()=>portfolioBook&&epoch===mt5SnapshotEpoch&&state.broker?.type==='mt5';
  bridge.bridgePendingOrders().then(reply=>{
    if(!fresh())return;
    if(reply&&reply.type==='pending_orders'&&Array.isArray(reply.list))mt5PendingOrdersCache=reply.list;
    portfolioBook.ingestPending(reply);
  },e=>{ if(fresh())portfolioBook.ingestPending({type:'error',message:String(e&&e.message||e).slice(0,160)}); });
}
const MT5_SNAPSHOT_REFRESH_MS=15000;
function scheduleMt5SnapshotRefresh(){
  /* Keeps reading while the tab is in the background (browser-throttled), so switching to the MT5 terminal
     or minimising the browser no longer lets the session go stale and read as "Broker: Disconnected". */
  if(state.broker?.type!=='mt5')return;
  void refreshMt5Snapshot(false);
}
setInterval(scheduleMt5SnapshotRefresh,MT5_SNAPSHOT_REFRESH_MS);
window.addEventListener('focus',scheduleMt5SnapshotRefresh);
window.addEventListener('pageshow',scheduleMt5SnapshotRefresh);
document.addEventListener('visibilitychange',()=>{
  if(document.visibilityState==='visible')scheduleMt5SnapshotRefresh();
});
const mt5RefreshBtn=$('#mt5RefreshBtn');
if(mt5RefreshBtn)mt5RefreshBtn.onclick=()=>void refreshMt5Snapshot(true);

/* token kind toggle: classic (browser WS) vs new-API PAT (server session) */
let derivKind='classic';
function connectDerivButtonLabel(){return 'Verify Deriv account (read-only)';}
function syncDerivKind(){
  const cl=$('#derivKindClassic'), pt=$('#derivKindPat');
  if(!cl||!pt)return;
  cl.className='side-btn'+(derivKind==='classic'?' sel-buy':'');
  pt.className='side-btn'+(derivKind==='pat'?' sel-buy':'');
  if(cloudflareReadonlyUi){
    $('#derivPatLabel').textContent='Deriv Classic API token (Read-only scope)';
    $('#derivKindNote').innerHTML='Create a Classic API token with <b>Read only</b> scope in Deriv API Management. The browser authorizes directly with Deriv. This staging page does not upload the token or account response to Cloudflare; trading is disabled.';
    return;
  }
  $('#derivPatLabel').textContent=derivKind==='classic'?'Deriv API token (classic — Read-only scope)':'Deriv PAT (read-only account access)';
  $('#derivKindNote').textContent=derivKind==='classic'
    ?'Use a Classic API token with Read-only scope. This release reads account information only; both DEMO and REAL order placement, modification and closure remain unavailable. The token stays in this browser session, not persistent app settings.'
    :'Use a provider-supported PAT with only the scopes needed to read account information. The server retains the token only in its session; the browser receives a session id. If read-only access is refused, report it unavailable—do not add Trade scope to bypass a failure.';
}
async function configureCloudflareReadonlyUi(){
  if(!(await isCloudflareHostedApp()))return;
  if(!BROKER_SCOPE.derivConnectivity){
    cloudflareReadonlyUi=true;
    $('#exnessForm')?.querySelectorAll('input,button,select').forEach(n=>n.disabled=true);
    authUi.hosted=true; authPaint();
    return;
  }
  cloudflareReadonlyUi=true; derivKind='classic'; syncDerivKind();
  feed.setDefaultSubscriptionsEnabled(true); /* keep the dashboard's verified Deriv instruments streaming; catalogue follows add only selected extra markets */
  const patTab=$('#derivKindPat'); if(patTab)patTab.hidden=true;
  const mt5Tab=$('#authTabMt5'); if(mt5Tab){mt5Tab.title='Exness is available only in the PC-local app; Cloudflare cannot connect to its bridge.';}
  $('#exnessForm')?.querySelectorAll('input,button,select').forEach((el)=>{el.disabled=true;});
  const btn=$('#derivLoginBtn'); if(btn){btn.dataset.cloudflareReadonly='1';btn.textContent=connectDerivButtonLabel();}
  const remember=$('#rememberNote'); if(remember)remember.textContent='Read-only token is kept in this browser tab session only and sent directly to Deriv for authorization. It is never sent to or stored by Cloudflare. Disconnect/sign out to clear it.';
  const note=document.createElement('p'); note.className='hint'; note.id='cloudflareLocalOnlyNotice';
  note.textContent='Exness credentials, quotes, and candles remain PC-local. Connect Exness only from the local app at http://127.0.0.1:8788/app; this Cloudflare page cannot reach your PC bridge.';
  const pane=$('#authPaneMt5'); if(pane&&!$('#cloudflareLocalOnlyNotice'))pane.insertAdjacentElement('afterbegin',note);
  authUi.hosted=true; authSetBroker('deriv');
  const ocRow=$('#ticketOneClickRow'); if(ocRow)ocRow.classList.add('hidden');
  ['oneClickChk','ticketOneClickChk'].forEach(id=>{const el=document.getElementById(id);if(el){el.checked=false;el.disabled=true;}});
}
$('#derivKindClassic').onclick=()=>{derivKind='classic';syncDerivKind();};
/* ---- 18 Dec redesign: sign-in broker connection controller (model in src/authconnect.js) ----
   broker → mode → credentials → 4-minute verification authorization → verify → real status →
   permissions → Continue. Each broker keeps its own state; nothing reads CONNECTED unless the
   broker/bridge verified it in this page session. The consent window covers the verification
   step only; after a successful verification the bridge session applies: on the PC-local app it stays
   connected until logout, disconnect or PC shutdown (owner, 18 Dec); hosted pages keep 15 minutes. */
const authAudit=createAuditLog();
const authConsent=createConsentWindow({audit:authAudit});
const authUi={broker:'exness',mode:'',hosted:false,bridge:null,exnessErr:'',derivErr:'',exnessBusy:false,derivBusy:false,instruments:null,exnessAccount:null,lastSyncAt:null};
function authEsc(v){return String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);}
function authCards(){
  const cap=typeof localManualCapability==='function'?localManualCapability():null;
  const exness=exnessCard({account:authUi.exnessAccount,verifying:authUi.exnessBusy,error:authUi.exnessErr,hosted:authUi.hosted,selectedMode:authUi.mode,instruments:authUi.instruments,manualEnvironments:cap?.environments||[]});
  const deriv=derivCard({broker:state.broker?.type==='deriv'?state.broker:null,verifying:authUi.derivBusy,error:authUi.derivErr,selectedMode:authUi.mode});
  return {exness,deriv};
}
function authSetState(id,card){const el=document.getElementById(id);if(el){el.textContent=card.status;el.dataset.tone=card.tone;}}
/* The card shows who and how much, plus anything the broker reports as OFF; the other facts are one click away. */
const AUTH_MAIN_ROWS=['MT5 account','Account','Account mode','Balance','Status','How to connect'];
function authRows(list){return list.map(([k,v])=>{const c=AUTH_MAIN_ROWS.includes(k)||v==='OFF'?'':' class="extra"';return '<dt'+c+'>'+authEsc(k)+'</dt><dd'+c+'>'+authEsc(v)+'</dd>';}).join('');}
/* One status for the whole card: what stops you from connecting right now, or that nothing does. */
function authLink(){
  if(navigator.onLine===false)return ['No internet','err'];
  if(authUi.hosted)return ['View only','warn'];
  if(authUi.broker!=='exness')return ['Online','ok'];
  if(!authUi.bridge)return ['Checking…','idle'];
  if(authUi.bridge.ok)return ['MT5 bridge ready','ok'];
  return authUi.bridge.state==='protocol'?['Restart the MT5 bridge','err']:['MT5 bridge offline','err'];
}
function authPaintConsent(){
  const snap=authConsent.tick();
  const box=document.getElementById('authConsent');if(box)box.dataset.state=snap.state;
  const timer=document.getElementById('authConsentTimer');if(timer)timer.textContent=snap.state==='USED'?'USED':snap.state==='REVOKED'?'REVOKED':snap.countdown;
  const label={NONE:'Not given. Tick the box to open a 4-minute verification window.',ACTIVE:'Active — verify within '+snap.countdown+'.',USED:'Used — account verified. The bridge session now applies; disconnecting ends it.',EXPIRED:'Expired — the 4-minute window ended. Tick the box again to verify.',REVOKED:'Revoked — '+(snap.reason||'tick the box again to verify.')}[snap.state];
  const st=document.getElementById('authConsentState');if(st)st.textContent=label;
  const chk=document.getElementById('exnessSessionConsent');
  if(chk&&snap.state!=='ACTIVE'&&!authUi.exnessBusy)chk.checked=false;
  const revoke=document.getElementById('authConsentRevoke');if(revoke)revoke.disabled=!(snap.state==='ACTIVE'||snap.state==='USED');
}
function authPaintAudit(){
  const list=document.getElementById('authAuditLog');if(!list)return;
  const rows=authAudit.rows();
  list.innerHTML=rows.length?rows.map(r=>{const {at,event,...rest}=r;const extra=Object.entries(rest).map(([k,v])=>k+'='+v).join(' · ');return '<li>'+authEsc(new Date(at).toLocaleTimeString())+' '+authEsc(event)+(extra?' — '+authEsc(extra):'')+'</li>';}).join(''):'<li class="faint">No events yet.</li>';
}
function authPaint(){
  const {exness,deriv}=authCards();
  authSetState('authExnessState',exness);authSetState('authDerivState',deriv);
  const net=document.getElementById('authNetPill');
  const [linkText,linkTone]=authLink();
  if(net&&net.textContent!==linkText)net.textContent=linkText;
  if(net)net.dataset.tone=linkTone;
  document.getElementById('authBridgeHint')?.classList.toggle('hidden',!(!authUi.hosted&&authUi.broker==='exness'&&authUi.bridge&&!authUi.bridge.ok));
  const env=document.getElementById('authEnvLine');
  if(env){env.classList.toggle('hidden',!authUi.hosted);env.innerHTML=authUi.hosted?'<b>Cloudflare page.</b> Analysis and Deriv read-only only. It cannot reach your PC, so Exness is not connected here — open <b>http://127.0.0.1:8788/app</b> on your Windows PC.':'';}
  const line=document.getElementById('authModeLine');
  if(line){line.dataset.env=authUi.mode||'none';line.innerHTML=authUi.mode!=='real'?'':authUi.broker==='exness'?'<b>Real money.</b> Every order needs its own confirmation.':'<b>Real account.</b> Read-only here: no orders are sent to Deriv.';}
  document.querySelectorAll('[data-auth-mode]').forEach(b=>b.setAttribute('aria-checked',String(b.dataset.authMode===authUi.mode)));
  const card=authUi.broker==='exness'?exness:deriv;
  const verifyBox=document.getElementById('authVerify');
  const show=card.verified||card.status==='MODE MISMATCH'||card.status==='MODE UNVERIFIED';
  if(verifyBox){verifyBox.classList.toggle('hidden',!show);
    if(show){authSetState('authVerifyState',card);const rows=document.getElementById('authVerifyRows');if(rows)rows.innerHTML=authRows(card.rows);}}
  const panel=document.getElementById('authStatusPanel');
  if(panel){
    const acct=state.broker?.type==='mt5'?state.broker.account:authUi.exnessAccount;
    const sync=Math.max(authUi.lastSyncAt||0,Number(state.mt5LastSnapshotAt)||0,state.broker?.type==='deriv'?Number(state.broker.observedAt)||0:0)||null;
    panel.innerHTML=statusRows({hosted:authUi.hosted,bridge:authUi.bridge,account:acct,deriv,lastSyncAt:sync,online:navigator.onLine!==false}).map(r=>'<dt>'+authEsc(r.label)+'</dt><dd data-tone="'+r.tone+'" data-status="'+r.key+'">'+authEsc(r.value)+'</dd>').join('');
  }
  const gate=continueGate({broker:authUi.broker,mode:authUi.mode,exness,deriv});
  const cont=document.getElementById('authContinueBtn');if(cont)cont.disabled=!gate.ok;
  document.getElementById('authActions')?.classList.toggle('hidden',!show);
  const authCard=document.getElementById('authCard');if(authCard)authCard.dataset.verified=gate.ok?authUi.broker:'';
  const why=document.getElementById('authContinueWhy');if(why)why.textContent=gate.ok?'':gate.reason;
  authPaintConsent();authPaintAudit();
}
function authSetBroker(which){
  if(!['exness','deriv'].includes(which))return;
  authUi.broker=which;
  const tabs={exness:$('#authTabMt5'),deriv:$('#authTabDeriv')};
  for(const [k,el] of Object.entries(tabs)){if(!el)continue;el.classList.toggle('sel',k===which);el.setAttribute('aria-selected',String(k===which));}
  $('#authPaneMt5')?.classList.toggle('hidden',which!=='exness');
  $('#authPaneDeriv')?.classList.toggle('hidden',which!=='deriv');
  /* One status table and audit log, shown under the selected broker. */
  const adv=$(which==='exness'?'#authPaneMt5 .ac-adv':'#authPaneDeriv .ac-adv'),shared=$('#authShared');
  if(adv&&shared&&shared.parentElement!==adv)adv.querySelector('summary').after(shared);
  const err=$('#authErr');if(err)err.style.display='none';$('#authRecovery')?.classList.add('hidden');
  authPaint();
}
function authSetMode(mode){
  if(!['demo','real'].includes(mode)||mode===authUi.mode)return;
  const previous=authUi.mode;authUi.mode=mode;
  authAudit.add('MODE_SELECTED',{mode:mode.toUpperCase(),previous:previous?previous.toUpperCase():'none'});
  if(authConsent.snapshot().state==='ACTIVE')authConsent.revoke('Account mode changed; authorize again for '+mode.toUpperCase()+'.');
  const sel=document.getElementById('exnessAccountMode');
  /* The existing change handler disconnects MT5 and clears the fields: no silent DEMO/REAL switch. */
  /* A first choice switches nothing, so what was already typed (or filled by the browser) stays. */
  const typed=previous?[]:['exnessLogin','exnessServer','exnessPass'].map(id=>[document.getElementById(id),document.getElementById(id)?.value]);
  if(sel&&sel.value!==mode){sel.value=mode;sel.dispatchEvent(new Event('change'));}
  for(const [el,value] of typed)if(el&&value)el.value=value;
  authPaint();
}
function authShowError(message,recovery){
  const err=$('#authErr');if(err){err.textContent=message;err.style.whiteSpace='pre-line';err.style.display='block';}
  const rec=$('#authRecovery');if(rec){rec.textContent=recovery||'';rec.classList.toggle('hidden',!recovery);}
}
function authClearError(){const err=$('#authErr');if(err)err.style.display='none';$('#authRecovery')?.classList.add('hidden');}
let authProbeInFlight=null;
async function authProbeBridge(opts={}){
  if(authUi.hosted){authPaint();return;}
  if(authProbeInFlight)return authProbeInFlight;
  authProbeInFlight=(async()=>{
    try{authUi.bridge=await bridge.healthBridge(bridge.localBridgeWs());}catch(e){authUi.bridge={ok:false,state:'unreachable'};}
    if(authUi.bridge.ok){const node=$('#mt5LastHealth');if(node)node.textContent='Last successful bridge health check: '+new Date(authUi.bridge.checked_at||Date.now()).toLocaleString();}
    if(!opts.quiet)authAudit.add('BRIDGE_CHECK',{result:authUi.bridge.ok?'online':'offline'});
  })();
  try{await authProbeInFlight;}finally{authProbeInFlight=null;}
  authPaint();
}
/* Sign-out returns to a clean screen: no mode preselected, no verified card, consent ended. */
function authResetAfterSignOut(){
  const cs=authConsent.snapshot().state;
  if(cs==='ACTIVE'||cs==='USED')authConsent.revoke('Signed out.');
  authUi.mode='';authUi.exnessAccount=null;authUi.instruments=null;authUi.exnessErr='';authUi.derivErr='';authUi.exnessBusy=authUi.derivBusy=false;
  document.querySelectorAll('[data-mt5-account-mode]').forEach(sel=>{sel.value='';});
  authAudit.add('SIGNED_OUT',{});
  authClearError();authPaint();
}
function authAfterExnessVerified(account){
  authUi.exnessAccount=account;authUi.exnessErr='';authUi.lastSyncAt=Date.now();authUi.bridge={ok:true,transport:account?.transport||authUi.bridge?.transport||'ws'};
  authConsent.markUsed();authClearError();
  authAudit.add('EXNESS_VERIFIED',{mode:String(account?.environment||'').toUpperCase(),account:account?.account||'',server:account?.server||''});
  authUi.instruments=null;
  bridge.bridgeSymbols().then(r=>{if(r&&Number.isFinite(r.count)){authUi.instruments=r.count;authUi.lastSyncAt=Date.now();authPaint();}}).catch(()=>{});
  authPaint();
}
function authAfterDerivVerified(){
  authUi.derivErr='';authUi.lastSyncAt=Date.now();
  const card=derivCard({broker:state.broker,selectedMode:authUi.mode});
  authAudit.add('DERIV_VERIFIED',{mode:String(card.environment||'unknown').toUpperCase(),status:card.status});
  authPaint();
}
{ const td=$('#authTabDeriv'), tm=$('#authTabMt5');
  if(td&&!td.__wired){ td.__wired=1;
    td.onclick=()=>authSetBroker('deriv'); tm.onclick=()=>authSetBroker('exness');
    document.querySelectorAll('[data-auth-mode]').forEach(b=>{b.onclick=()=>authSetMode(b.dataset.authMode);});
    const sel=document.getElementById('exnessAccountMode');
    if(sel)sel.addEventListener('change',()=>{if(['demo','real'].includes(sel.value)&&sel.value!==authUi.mode){authUi.mode=sel.value;}authUi.exnessAccount=null;authUi.instruments=null;authPaint();});
    const chk=document.getElementById('exnessSessionConsent');
    if(chk)chk.addEventListener('change',()=>{
      if(chk.checked){
        if(!authUi.mode){chk.checked=false;authShowError('Select DEMO or REAL before giving the verification authorization.','');authPaint();return;}
        authClearError();authConsent.give({mode:authUi.mode});
      }else if(authConsent.snapshot().state==='ACTIVE')authConsent.revoke('Authorization box unticked.');
      authPaint();
    });
    const revoke=document.getElementById('authConsentRevoke');
    if(revoke)revoke.onclick=()=>{
      const was=authConsent.snapshot().state;
      authConsent.revoke('Revoked by the user.');
      if(was==='USED'){document.getElementById('mt5AuthDisconnect')?.click();}
      authPaint();
    };
    const refresh=document.getElementById('authStatusRefresh');if(refresh)refresh.onclick=()=>{refresh.disabled=true;authProbeBridge().finally(()=>{refresh.disabled=false;});};
    const cont=document.getElementById('authContinueBtn');
    if(cont)cont.onclick=()=>{
      const {exness,deriv}=authCards();
      const gate=continueGate({broker:authUi.broker,mode:authUi.mode,exness,deriv});
      if(!gate.ok){authPaint();return;}
      authAudit.add('CONTINUE',{broker:authUi.broker.toUpperCase(),mode:authUi.mode.toUpperCase()});
      if(authUi.broker==='exness'){showApp('Exness','mt5');}
      else{showApp('Deriv','deriv');if(state.broker?.mode==='cloud_readonly')notify('Deriv connected · read-only','This tab is authorized directly with Deriv. Token/account data were not sent to Cloudflare; Deriv order submission stays disabled.','ok');}
    };
    bridge.onBridgeStatus(st=>{
      if(st==='not_running'||st==='error'){
        if(authUi.exnessAccount)authAudit.add('EXNESS_DISCONNECTED',{status:st});
        authUi.exnessAccount=null;authUi.instruments=null;
        /* A verified session ends with the connection. A fresh, not-yet-used window is unaffected by
           the late status of an earlier connection. */
        if(authConsent.snapshot().state==='USED')authConsent.revoke('Bridge disconnected ('+st+').');
        /* 'not_running' means "no bridge session" (it is also emitted when a new attempt replaces the
           previous one), not proof that the bridge process is down: re-check with a credential-free ping. */
        if(st==='not_running'&&isLocalAppOrigin())void authProbeBridge({quiet:true});
      }
      if(!$('#authScreen')?.classList.contains('hidden'))authPaint();
    });
    window.addEventListener('online',authPaint);window.addEventListener('offline',authPaint);
    setInterval(()=>{if(!$('#authScreen')?.classList.contains('hidden'))authPaintConsent();},1000);
    /* The page often opens before the bridge has finished starting, and the bridge can stop later: keep the
       status true without a Refresh. Every 5 s while it does not answer, every 20 s while it does. */
    let probeTick=0;
    setInterval(()=>{
      if(!isLocalAppOrigin()||!authUi.bridge||authUi.exnessBusy||authUi.exnessAccount||document.hidden||$('#authScreen')?.classList.contains('hidden'))return;
      if(!authUi.bridge.ok||++probeTick%4===0)void authProbeBridge({quiet:true});
    },5000);
    const more=document.getElementById('authVerifyMore');
    if(more)more.onclick=()=>{const all=document.getElementById('authVerifyRows').classList.toggle('all');more.textContent=all?'Show less':'Show all details';more.setAttribute('aria-expanded',String(all));};
    authPaint();
    if(isLocalAppOrigin())void authProbeBridge();
  } }
$('#derivKindPat').onclick=()=>{derivKind='pat';syncDerivKind();};
syncDerivKind();
void configureCloudflareReadonlyUi();

$('#derivForm').onsubmit=async e=>{
  e.preventDefault();
  let appId=$('#derivAppId').value.trim(), pat=$('#derivPat').value.trim();
  const err=$('#authErr');
  if(!authUi.mode){ authShowError('Select DEMO or REAL first. The Deriv account must match the mode you choose; nothing switches silently.',''); return; }
  /* NOTE: Deriv App IDs are copied EXACTLY and may contain letters — no
     shape-based swapping. Labels below explain which value goes where. */
  if(!pat){ err.textContent='Paste your PAT in the token field. The App ID goes in its own box, copied exactly from your Deriv application.'; err.style.display='block'; return; }
  if(await isCloudflareHostedApp()&&derivKind==='pat'){
    err.textContent='New-API PAT sessions are server-side and are not enabled on Cloudflare. Use a Classic Deriv API token with Read-only scope.';err.style.display='block';return;
  }
  const btn=$('#derivLoginBtn'); btn.disabled=true; btn.textContent='Verifying…'; btn.setAttribute('aria-busy','true');
  authUi.derivBusy=true; authUi.derivErr=''; authClearError(); authAudit.add('DERIV_VERIFY_START',{mode:authUi.mode.toUpperCase(),kind:derivKind}); authPaint();
  try{
    if(derivKind==='pat'){
      /* pre-flight SHAPE diagnosis (booleans only — the values are never
         logged or sent anywhere): catches the classic-token 401 and swapped
         boxes before wasting a round trip. App-ID shape is NOT policed
         (copied EXACTLY, may vary); a pat_-prefixed App ID is however always
         a token in the wrong box. */
      const patShaped=/^pat_[A-Za-z0-9_-]{6,}$/.test(pat);
      const appIdIsToken=/^pat_[A-Za-z0-9_-]{6,}$/.test(appId);
      const patIsNumeric=/^[0-9]+$/.test(pat);
      if(!patShaped||appIdIsToken||patIsNumeric){
        const notes=[];
        notes.push('PAT box: '+(patShaped?'looks like a new-API PAT (pat_…) ✓':(patIsNumeric?'a numeric string — that is an App ID, not a token ✗':'NOT pat_-shaped ✗ — if this is a CLASSIC token it will always 401 here')));
        notes.push('App ID box: '+(appIdIsToken?'a pat_… token — that belongs in the PAT box ✗':'kept as you pasted it (copied EXACTLY from your application)'));
        err.innerHTML='<b>Before connecting — check the two boxes:</b><br>• '+notes.join('<br>• ')
          +'<br><br>A new-API PAT is generated in your Deriv dashboard with <b>Trade + Read</b> scopes and always starts with <span class="mono">pat_</span>.'
          +'<div class="row" style="gap:8px;margin-top:10px">'
          +((appIdIsToken||patIsNumeric)?'<button type="button" class="btn sm" id="authSwapBtn">⇄ Swap the two boxes for me</button>':'')
          +'<button type="button" class="btn ghost sm" id="authForceBtn">Connect anyway</button></div>';
        err.style.display='block';
        const swapBtn=document.getElementById('authSwapBtn');
        if(swapBtn)swapBtn.onclick=()=>{ $('#derivAppId').value=pat; $('#derivPat').value=appId; err.style.display='none'; toast('Boxes swapped','App ID and PAT were exchanged — press Connect Deriv (read-only) again.','ok'); };
        const forceBtn=document.getElementById('authForceBtn');
        if(forceBtn)forceBtn.onclick=async()=>{
          err.style.display='none';
          btn.disabled=true; btn.textContent='Connecting…';
          try{
            const sess=await patConnect(appId,pat);
            await patAfterConnect(sess,appId,pat);
            err.style.display='none';
          }catch(ex2){ err.textContent=safeText(ex2?.message||'Provider request failed; details suppressed.'); err.style.display='block'; }
finally{ btn.disabled=false; btn.textContent=connectDerivButtonLabel(); }
        };
authUi.derivBusy=false; btn.disabled=false; btn.removeAttribute('aria-busy'); btn.textContent=connectDerivButtonLabel(); authPaint();
        return;
      }
      const sess=await patConnect(appId,pat);
      await patAfterConnect(sess,appId,pat);
      err.style.display='none';
      return;
    }
    await connectDeriv(appId,pat);
    err.style.display='none';
    authUi.derivBusy=false;
    authAfterDerivVerified();
    notify('Deriv account verified','Read-only account information. Deriv order submission is disabled in this release.','ok');
  }catch(ex){
    authUi.derivErr=safeText(ex?.message||'Provider request failed; details suppressed.');
    authAudit.add('DERIV_VERIFY_FAILED',{detail:authUi.derivErr});
    authShowError(authUi.derivErr,'Check the App ID and the token (Classic token with Read scope), and that this computer is online. Nothing was stored.');
  }finally{ authUi.derivBusy=false; btn.disabled=false; btn.removeAttribute('aria-busy'); btn.textContent=connectDerivButtonLabel(); authPaint(); }
};
function paintMt5ConnectionFailure(error){
  const display=formatMt5ConnectionError(error,{hostname:location.hostname,protocol:location.protocol});
  const err=$('#authErr');if(err){err.textContent=display.text;err.style.whiteSpace='pre-line';err.style.display='block';}
  /* The full explanation is kept under "Connection details"; the sign-in card itself shows what failed and the next step. */
  const result=$('#mt5AuthResult');if(result)result.textContent=display.text;
  const last=document.getElementById('mt5LastError');if(last)last.textContent='Last bridge error: '+display.message;
  const reference=document.getElementById('mt5DiagnosticReference');if(reference)reference.textContent=display.diagnostic_id?'Diagnostic reference: '+display.diagnostic_id:'No diagnostic reference';
  const diagnostics=document.getElementById('mt5AuthDiagnostics');if(diagnostics)diagnostics.textContent=JSON.stringify(display.diagnostics||{},null,2);
  const local=['localhost','127.0.0.1','[::1]'].includes(location.hostname);
  document.getElementById('openLocalMode')?.classList.toggle('hidden',local);
  return display;
}
const mt5AuthBuild=$('#mt5AuthBuild');
if(mt5AuthBuild)mt5AuthBuild.textContent=document.querySelector('meta[name="aurum-build"]')?.content||'development / unstamped page';
$('#mt5AuthHealth')?.addEventListener('click',async()=>{
  const button=$('#mt5AuthHealth'),result=$('#mt5AuthHealthResult');
  if(await isCloudflareHostedApp()){result.textContent='MT5 is local only. Open the installed PC app; no local probe sent from this hosted page.';return;}
  button.disabled=true;result.textContent='Checking local trading transport only. No credentials or login sent…';
  try{
    const health=await bridge.healthBridge(bridge.localBridgeWs());
    if(health.ok){const last=document.getElementById('mt5LastHealth');if(last)last.textContent='Last successful bridge health check: '+new Date(health.checked_at||Date.now()).toLocaleString();}
    result.textContent=(health.ok?health.transport==='http'?'HTTP bridge responds; WebSocket is unverified. Protected DEMO Sniper needs WebSocket.':'Trading socket health pong received. This is NOT MT5 account authentication or execution authorization.':formatMt5ConnectionError({message:health.message,code:health.state==='protocol'?'BRIDGE_PROTOCOL_ERROR':'BRIDGE_UNREACHABLE',diagnostic:health.diagnostic},{hostname:location.hostname,protocol:location.protocol}).text);
  }catch(error){result.textContent=formatMt5ConnectionError(error,{hostname:location.hostname,protocol:location.protocol}).text;}
  finally{button.disabled=false;}
});
$('#exnessForm').onsubmit=async e=>{
  e.preventDefault();
  if(await isCloudflareHostedApp()){authShowError('Exness is PC-local only. No Exness credential or bridge request is permitted from Cloudflare.','Open the local app at http://127.0.0.1:8788/app on your Windows PC.');return;}
  const login=$('#exnessLogin').value.trim(), password=$('#exnessPass').value, server=$('#exnessServer').value.trim();
  if(!authUi.mode){authShowError('Select DEMO or REAL first.','');return;}
  if(!login||!password||!server){ authShowError('Enter your Exness account number, MT5 password, and exact Exness MT5 server.',''); return; }
  if(!/^[0-9]{1,20}$/.test(login)){ authShowError('The MT5 account number contains digits only.',''); return; }
  if(!authConsent.valid()){ authShowError(authConsent.snapshot().state==='EXPIRED'?'The 4-minute verification authorization expired.':'Give the Exness account verification authorization first.','Tick the authorization box; you then have 4:00 to verify.'); authPaint(); return; }
  saveMt5Identity(login,server);
  const btn=$('#exnessLoginBtn'); btn.disabled=true; btn.textContent='Verifying…'; btn.setAttribute('aria-busy','true');
  authUi.exnessBusy=true; authUi.exnessErr=''; authClearError();
  authAudit.add('EXNESS_VERIFY_START',{mode:authUi.mode.toUpperCase(),account:maskIdentifier(login),server});
  authPaint();
  try{
    const connectedAccount=await connectMt5(($('#mt5Url')||{}).value||bridge.localBridgeWs(),login,password,server,await ensureLoopbackBridgeToken(),{consent:authConsent.valid(),environment:$('#exnessAccountMode')?.value});
    authUi.exnessBusy=false;
    authAfterExnessVerified(connectedAccount);
    if(!connectedAccount.diagnostics?.auth_test_mode)notify(connectedAccount?.environment==='demo'?'Exness DEMO account verified':connectedAccount?.environment==='real'?'Exness REAL account verified':'Exness account mode unverified','Account, mode and permissions verified. Connecting authorizes no trade: every order needs its own confirmation.','ok');
  }catch(ex){
    const display=paintMt5ConnectionFailure(ex);
    const m=display.message;
    authUi.exnessErr=m;
    if(/BRIDGE_UNREACHABLE|BRIDGE_TRANSPORT_UNAVAILABLE|BRIDGE_OFFLINE/.test(String(ex.code||''))||/unreachable|not reachable|Bridge not/i.test(m))authUi.bridge={ok:false,state:'unreachable'};
    authShowError(display.text.split('\n\n').slice(0,2).join('\n'),exnessRecovery(ex));
    authAudit.add('EXNESS_VERIFY_FAILED',{code:ex.code||'',mode:authUi.mode.toUpperCase()});
  }finally{
    $('#exnessPass').value='';
    authUi.exnessBusy=false;
    const keep=authConsent.valid();
    document.querySelectorAll('[data-mt5-session-consent]').forEach(n=>{n.checked=false;});
    const chk=document.getElementById('exnessSessionConsent');if(chk)chk.checked=keep;
    btn.disabled=false; btn.removeAttribute('aria-busy'); btn.textContent='Verify Exness account';
    authPaint();
  }
};
/* ---- 20h: connection doctor (step-by-step) ---- */
{ const bb=document.getElementById('bridgeTestBtn'); if(bb) bb.addEventListener('click', async ()=>{
  const box=document.getElementById('bridgeDoctor'); if(!box) return;
  box.classList.remove('hidden');
  box.innerHTML='<div class="tiny faint">Running the step-by-step test…</div>';
  const g=(id)=>{const el=document.getElementById(id); return el?String(el.value||'').trim():'';};
  const url=g('mt5Url')||bridge.localBridgeWs();
  if(!g('mt5Token'))await ensureLoopbackBridgeToken();
  const token=g('mt5Token');
  const login=g('mt5Login'), password=String(($('#mt5Pass')||{}).value||''), server=g('mt5Server');
  try{
    const steps=await bridge.diagnoseBridge(url, token, (login&&password)?{login,password,server,environment:g('mt5AccountMode'),sessionConsent:$('#mt5SessionConsent')?.checked===true?BROKER_SCOPE.sessionConsent:''}:null);
    box.innerHTML=steps.map(s=>'<div class="tiny" style="margin:4px 0;line-height:1.5"><b style="color:'+(s.ok===true?'#3ecf8e':s.ok===false?'#ff6b6b':'#999')+'">'+(s.ok===true?'✓':s.ok===false?'✗':'ℹ')+'</b> <b>'+escHtml(s.name)+'</b> — <span class="faint">'+escHtml(s.detail)+'</span>'+(s.diagnostic?.diagnostic_id?' <span class="faint">Diagnostic reference: '+escHtml(s.diagnostic.diagnostic_id)+'</span>':'')+'</div>').join('')+'<div class="tiny faint" style="margin-top:6px">Share only the diagnostic reference or redacted first ✗ line; never send tokens, passwords or unredacted accounts.</div>';
  }catch(e){ box.innerHTML='<div class="tiny">'+escHtml(safeText(e?.message||'Bridge diagnostic unavailable.'))+'</div>'; }
}); }
$('#guestBtn').onclick=()=>{
  if(state.broker?.type==='mt5')mt5SnapshotEpoch++;
  state.broker=null; state.balance=null;
  state.connections={deriv:false,mt5:false}; save();
  patStore.forget(); clearMt5Session(); forgetMt5Identity();
  clearMt5AuthBridgeToken();
  showApp('Live','live');
  toast('Live markets','Real prices, charts and analysis — execution is unavailable in this read-only release.','ok');
};
$('#logoutBtn').onclick=signOut;
const signOutBtn=$('#signOutBtn'); if(signOutBtn) signOutBtn.onclick=signOut;

/* ================================================================
   LIVE FEED (Deriv public WebSocket) + ticker
   ================================================================ */
let feedWired=false, tickN=0, feedLiveAnnounced=false;
let feedStatusDetail='', feedDownExplained=false;
function updateFeedPill(s){
  const txt=$('#feedText'), dot=$('#feedDot');
  const map={
    idle:['Deriv feed · idle','off'],
    connecting:['Deriv feed · connecting…','off'],
    live:['Deriv live feed','live'],
    stale:['Deriv feed · no recent ticks (stale)','off'],
    reconnecting:['Deriv feed · reconnecting…','off'],
    unavailable:['Deriv feed · unavailable','off'],
    stopped:['Deriv feed · stopped','off']
  };
  if(isCloudflareReadonlyMode()&&s==='live'){
    const lastTick=feed.lastTickAt();
    const fresh=lastTick>0&&Date.now()-lastTick<30000;
    map.live=fresh?['Deriv public feed · receiving ticks','live']:['Deriv feed · waiting for first tick','off'];
  }
  const [label,cls]=map[s]||map.idle;
  if(txt)txt.textContent=label;
  if(dot)dot.className='dot '+(cls==='live'?'live':'off');
  const about=$('#aboutFeed'); if(about)about.textContent=label;
  const pill=$('#feedPill');
  if(pill){
    if(s==='unavailable')pill.title='This browser could not open the public Deriv price feed'+(feedStatusDetail?' ('+feedStatusDetail.slice(0,140)+')':'')+'. Prices show “—”; nothing is estimated.';
    else if(s==='stale')pill.title='The public Deriv price feed is not delivering ticks'+(feedStatusDetail?' ('+feedStatusDetail.slice(0,140)+')':'')+'. Prices on screen may be old; nothing is estimated.';
    else pill.removeAttribute('title');
  }
  const stamp=$('#marketStatusUpdated'); if(stamp)stamp.textContent='Status checked '+timeStr(Date.now());
  const details=$('#connectionDetails');
  if(details){
    const proxy=state.derivHealth?.state||'unknown';
    details.textContent='Market feed: '+label+'. Broker proxy: '+proxy+'. Credentials are server-side and are not displayed. Manage connections here in Settings.';
  }
}
function wireFeed(){
  if(feedWired)return; feedWired=true;
  feed.onStatus((s,detail)=>{
    feedStatusDetail=(s==='unavailable'||s==='stale')?String(detail||''):'';
    updateFeedPill(s);
    if(s==='live'){
      if(!isCloudflareReadonlyMode()&&!feedLiveAnnounced){ feedLiveAnnounced=true; notify('Live feed connected','Deriv real-time prices are streaming.','ok',{tag:'feed'}); }
      /* Cloud viewer: the feed reports 'live' only after a valid tick, so this is never a connection-only notice. */
      else if(isCloudflareReadonlyMode()&&!feedLiveAnnounced){ feedLiveAnnounced=true; notify('Live prices streaming','Public Deriv quotes are streaming directly in this browser. View only: no account is connected.','ok',{tag:'feed'}); }
    }else if(s==='unavailable'&&feedLiveAnnounced){
      notify('Feed unavailable','Live Deriv prices unreachable — quotes show “—”.','err',{tag:'feed'});
    }else if(s==='unavailable'&&isCloudflareReadonlyMode()&&!feedDownExplained){
      feedDownExplained=true;
      toast('Live prices unavailable','This browser could not open the public Deriv price feed, so prices show “—”. Nothing is estimated. Try reloading, another browser or another network.','warn');
    }
  });
  feed.onTick((sym,q)=>{
    if(isCloudflareReadonlyMode())updateFeedPill(feed.feedStatus());
    const I=bySym[sym]; if(!I)return;
    I.p=q.px; I.open=q.open; I.hist=q.hist||I.hist; I.t=q.time;
    quotes.put(sym,{price:q.px,at:q.time,source:'deriv'});
    /* live confidence: a stop or target crossed while the market is not on screen still ends its reading */
    signalRuns.read(sym,q.px,STREAM_FEED);
    if(sym===GOLD_SYMBOL)goldRuns.read(GOLD_SYMBOL,goldLivePrice());
    tickN++;
    tickUI(); checkStops(); watchTick();
    /* first ~24 ticks: keep re-rendering so movers/signals settle as
       quotes and session changes come in; afterwards throttle */
    if(state.view==='overview'&&(tickN%10===0||tickN<=24)) renderOverview();
    if(state.view==='markets'&&tickN%5===0){ renderMarkets(true); if(tickN%60===0&&scannerAutoScanOn()) mktScanRefresh(); }
    if(state.view==='watch'&&tickN%2===0) renderWatchLive();
  });
  feed.startFeed();
}
/* Shared quote store: every live price cell ([data-px]) carries its quote's freshness and source.
   A price that is not LIVE is dimmed and labelled DELAYED / STALE in its tooltip, also when the feed
   stops ticking (a timer repaints it) — never shown as live. */
function paintQuoteFreshness(){
  $$('[data-px]').forEach(el=>{
    const sym=el.dataset.px; if(!bySym[sym])return;
    const q=quotes.get(sym);
    if(el.dataset.quote!==q.freshness)el.dataset.quote=q.freshness;
    const title=sym+' · '+quoteTitle(q);
    if(el.title!==title)el.title=title;
  });
}
setInterval(paintQuoteFreshness,5000);
function tickUI(){
  tickerRefs.forEach(r=>{
    const I=r.I, ch=chgOf(I);
    r.p.textContent=fmtPx(I.p,I.d);
    r.c.textContent=fmtPct(ch,true);
    r.c.className='c '+((ch==null||ch>=0)?'up':'down');
    if(ch==null)r.c.className='c';
  });
  $$('[data-px]').forEach(el=>{ const I=bySym[el.dataset.px]; if(I) el.textContent=fmtPx(I.p,I.d); });
  paintQuoteFreshness();
  $$('[data-chg]').forEach(el=>{
    const I=bySym[el.dataset.chg]; if(!I)return;
    const ch=chgOf(I);
    el.textContent=fmtPct(ch,true);
    const keep=el.className.split(/\s+/)
      .filter(c=>!['up','down','buy','sell','badge'].includes(c)).join(' ');
    const pre=keep?keep+' ':'';
    if(ch==null){ el.className=el.classList.contains('badge')?pre+'badge gray':keep; return; }
    el.className=el.classList.contains('badge')
      ? pre+'badge '+(ch>=0?'buy':'sell')
      : pre+(ch>=0?'up':'down');
  });
  $$('[data-pnl-ov]').forEach(el=>{
    const p=state.positions.find(x=>x.id===el.dataset.pnlOv);
    if(p){ const pl=posPl(p); el.textContent=fmtMoney(pl,true);
      const keep=el.className.split(/\s+/).filter(c=>!['up','down'].includes(c)).join(' ');
      el.className=keep+' '+(pl==null?'':(pl>=0?'up':'down')); }
  });
  if(state.view==='trade'){ updateTradeHeader(); durPreviewUpdate(); updateChartLevels(); }
  if(state.view==='markets') marketScanner?.refresh();
  if(state.view==='news'){ updateNewsValidity(); updateNewsTimeline(); }
  if(state.view==='portfolio') updatePortfolioLive();
  if(state.view==='overview') updateKpis();
  paintLiveConfidence();
}

/* level watcher: SL / TP1 / TP2 with guidance notifications */
function checkStops(){
  if(!state.positions.length)return;
  state.positions.forEach(p=>{
    const I=bySym[p.sym]; if(!I||I.p==null)return;
    p.flags=p.flags||{};
    const px=I.p, dir=p.side==='BUY'?1:-1;
    /* Deriv binary: the stake is already fully committed — the maximum loss is the
       stake itself no matter what price does. A local stop can never reduce that,
       so it must never fake-close the position. It does two honest things instead:
       sell early IF Deriv unlocks resale, otherwise alert ONCE that the level hit. */
    if(isBinaryPos(p)){
      if(p.tp1&&!p.flags.tp1&&((p.side==='BUY'&&px>=p.tp1)||(p.side==='SELL'&&px<=p.tp1))){
        p.flags.tp1=true; save();
        notify('TP1 reached',LEVEL_GUIDE.tp1(p.sym,p.side,fmtPx(p.tp1,I.d)),{tag:'tp1',kind:'ok'});
      }
      const slHit=p.sl&&((p.side==='BUY'&&px<=p.sl)||(p.side==='SELL'&&px>=p.sl));
      const tp2Hit=p.tp2&&((p.side==='BUY'&&px>=p.tp2)||(p.side==='SELL'&&px<=p.tp2));
      if(slHit||tp2Hit){
        if(p.canSell!==false){
          /* sellability unknown or unlocked: attempt the REAL sell (early exit).
             If Deriv refuses, its handler marks the contract locked — no retry storm. */
          closeWithBroker(p,null,(slHit?'stop-loss hit':'TP2 reached')+' — closing this contract early now.');
        }else if(!p.flags.binAlerted){
          p.flags.binAlerted=true; save();
          notify((slHit?'Stop level crossed':'TP2 level reached'),
            p.sym+' hit your level, but this contract is Deriv-locked to expiry. Max loss is capped at your '+fmtMoney(p.buy_price||p.amt)+' stake — '+(slHit?'it rides and can still recover by settlement.':'the payout books automatically at settlement.'),
            {tag:'trade',kind:'warn'});
        }
      }
      return; /* binaries never follow the CFD stop path (no fake local closes) */
    }
    /* stop-loss */
    if(p.sl&&((p.side==='BUY'&&px<=p.sl)||(p.side==='SELL'&&px>=p.sl))){
      closeWithBroker(p,p.sl,LEVEL_GUIDE.sl(p.sym,p.side,fmtPx(p.sl,I.d)));
      return;
    }
    /* TP1: guidance only (move stop to entry), once */
    if(p.tp1&&!p.flags.tp1&&((p.side==='BUY'&&px>=p.tp1)||(p.side==='SELL'&&px<=p.tp1))){
      p.flags.tp1=true; save();
      notify('TP1 reached',LEVEL_GUIDE.tp1(p.sym,p.side,fmtPx(p.tp1,I.d)),{tag:'tp1',kind:'ok'});
      return;
    }
    /* TP2: guidance + take profit, once */
    if(p.tp2&&!p.flags.tp2&&((p.side==='BUY'&&px>=p.tp2)||(p.side==='SELL'&&px<=p.tp2))){
      p.flags.tp2=true; save();
      notify('TP2 reached',LEVEL_GUIDE.tp2(p.sym,p.side,fmtPx(p.tp2,I.d)),{tag:'tp2',kind:'ok'});
      closeWithBroker(p,p.tp2,LEVEL_GUIDE.tp2(p.sym,p.side,fmtPx(p.tp2,I.d)));
      return;
    }
    /* legacy single-TP field behaves as an auto take-profit */
    if(p.tp&&!p.tp1&&!p.tp2&&((p.side==='BUY'&&px>=p.tp)||(p.side==='SELL'&&px<=p.tp))){
      closeWithBroker(p,p.tp,'Take-profit '+fmtPx(p.tp,I.d)+' hit on '+p.sym+'.');
    }
  });
}

/* ---------- ticker ---------- */
const tickerRefs=[];
function buildTicker(){
  const track=$('#tickerTrack'); if(!track)return; track.innerHTML='';
  const picks=INSTR.slice(0,14);
  tickerRefs.length=0;
  for(let copy=0;copy<2;copy++){
    picks.forEach(I=>{
      const el=document.createElement('span');
      el.className='tk-item';
      el.innerHTML='<span class="s"></span><span class="p"></span><span class="c"></span>';
      el.querySelector('.s').textContent=I.s;
      track.appendChild(el);
      tickerRefs.push({I, p:el.querySelector('.p'), c:el.querySelector('.c')});
    });
  }
}

/* ---------- daily motivation + today's best market to forecast ---------- */
/* The daily motivation quote was removed from the sign-in screen in the 18 Dec redesign (owner: no excess quotes). */
function welcomeText(){
  const h=new Date().getHours();
  return (h<12?'Good morning':h<18?'Good afternoon':'Good evening')+', trader';
}
function renderAuthDaily(){
  const w=document.getElementById('authWelcome');
  if(w)w.textContent=welcomeText();
}
/* Today's best market. Two lines, because two kinds of reading reach this panel and
   their scores are not on one scale (src/bestpick.js):
     - the pick: the strongest BUY/SELL among the LIVE readings (1m/5m/1h), with the
       time it was read;
     - the daily index trend: the strongest daily index reading, with the day its
       newest bar belongs to. It is never ranked against the live markets. */
const BEST_PICK_INDICES=['NAS100','US30','SPX500'];
const BEST_PICK_EVERY_MS=10*60*1000;
let bestPick={at:0,item:null,daily:null,dailyRead:[],dailyUnread:'',busy:false,unread:'',readable:0,unreachable:0};
/* Reads the panel's markets once. It runs at start-up, on every tick of the 10-minute
   timer near the end of this file, and once more when the visitor enters the workspace:
   the timer is the schedule. (A second condition used to stand here, "at least 10 minutes
   since the last result". A tick comes 10 minutes after the previous read STARTED, a few
   seconds short of that, so every second tick was skipped and the panel was read every
   20 minutes.) */
async function refreshBestPick(){
  if(bestPick.busy)return;
  bestPick.busy=true; renderBestPick();
  const syms=INSTR.slice(0,6).map(I=>I.s).concat(BEST_PICK_INDICES);
  /* A scan answers with one reading per symbol and reports a market it could not read inside
     that reading. Should the scan itself fail, the panel is filled from an empty list. */
  let results=[];
  try{ results=await scanSignalsPreferred(syms); }catch(e){}
  const pick=splitBestPick(results,BEST_PICK_INDICES);
  bestPick.item=pick.live; bestPick.daily=pick.daily; bestPick.dailyRead=pick.dailyRead;
  bestPick.incomplete=pick.liveSide.filter(r=>r.analysis_status==='INCOMPLETE').length;
  /* Cloud viewer: a market that could not be read (stale, no data, unavailable) is not a market
     without a setup. Each line reports its own unread markets when it has nothing to show.
     Readings of the PC app carry no such state, so the wording of its first line stays as it was. */
  const counts=summarizeReadings(pick.liveSide);
  bestPick.unread=scanIssuesText(counts); bestPick.readable=counts.live; bestPick.unreachable=counts.unavailable;
  /* An index that could not be read is said so on the daily line in both apps: this line
     is new, and an index missing from it without a word would read as "no direction". */
  const unreadIndices=pick.dailySide.filter(r=>r.error).length;
  bestPick.dailyUnread=unreadIndices?unreadIndices+' unavailable':'';
  bestPick.at=Date.now();
  try{ emitSignalAlerts(results); }catch(e){}
  bestPick.busy=false; renderBestPick();
}
/* Cloud viewer: the pick shown on the sign-in screen was read by the Shelricktech cloud
   alone (no connection to Deriv is opened there). Once the visitor is in the
   workspace it is read again, this time with this browser's own Deriv candles. */
function repickAfterEntering(){
  if(!isCloudflareReadonlyMode())return;
  if(bestPick.busy){ setTimeout(repickAfterEntering,1500); return; }
  refreshBestPick();
}
const INDEX_ONLY=['NAS100','US30','SPX500','US100','NASDAQ'];
const INDEX_BADGE=' <span class="badge gray">index CFD · analysis only</span>';
const DAILY_TREND_NOTE='A once-a-day reading from daily closing prices. It changes only while the index\u2019s own market is open, and its score (50 + 8 per check) is not comparable with the live markets above.';
/* First line: the strongest live reading, or why there is none. */
function bestPickLiveHtml(){
  const it=bestPick.item;
  if(!it&&!bestPick.unread)return '<span class="tiny faint">No directional setup right now \u2014 the pick appears the moment the live scan finds one.</span>';
  if(!it){
    /* Sign-in screen of the cloud viewer: every reading there is the cloud's (no connection to
       Deriv is opened before the visitor enters). Where the cloud could not reach the feed,
       the visitor is told who reads the markets next. A closed market gets no such sentence:
       entering does not open it. */
    const next=bestPick.unreachable&&!enteredWorkspace?' Inside the workspace this browser reads the live markets itself.':'';
    return '<span class="tiny faint">'+(bestPick.readable?'No directional setup in the live markets that could be read. Not read: ':'No live market could be read right now: ')+escHtml(bestPick.unread)+'. Nothing is estimated \u2014 the pick appears when the scan finds one.'+next+'</span>';
  }
  return '<b>'+escHtml(it.symbol)+'</b> <span class="badge '+(it.signal==='BUY'?'buy':'sell')+'">'+escHtml(it.signal)+'</span> <b>'+(Number(it.confidence)||0)+'%</b>'
    +(INDEX_ONLY.includes(it.symbol)?INDEX_BADGE:'')
    +' <span class="tiny faint">votes '+escHtml(it.votes||'\u2014')+' \u00b7 source: '+escHtml(it.data_source||it.source||'unavailable')+' \u00b7 '+timeStr(bestPick.at)+'</span>';
}
/* Second line: the daily index trend. Its label carries the day of the bar it comes from,
   where the reading says it (the PC app's local API does not). '' when the scan brought no
   daily index reading at all (the PC app with every index read live from MT5). */
function bestPickDailyHtml(){
  const d=bestPick.daily, read=bestPick.dailyRead||[], unread=bestPick.dailyUnread;
  const open='<div class="bp-daily" style="margin-top:6px;padding-top:6px;border-top:1px solid var(--border-soft)" title="'+escHtml(DAILY_TREND_NOTE)+'">';
  const label=day=>'Daily index trend'+(day?' \u00b7 '+escHtml(day):'');
  if(d)return open+'<span class="tiny faint">'+label(dailyBarText(d))+'</span> <b>'+escHtml(d.symbol)+'</b> <span class="badge '+(d.signal==='BUY'?'buy':'sell')+'">'+escHtml(d.signal)+'</span> <b>'+(Number(d.confidence)||0)+'%</b>'
    +INDEX_BADGE
    +' <span class="tiny faint">votes '+escHtml(d.votes||'\u2014')+' \u00b7 source: '+escHtml(d.data_source||d.source||'unavailable')+'</span></div>';
  if(read.length){
    const representative=read.find(r=>r.bias&&r.bias!=='neutral')||read[0];
    const otherContext=read.filter(r=>r!==representative).map(r=>escHtml(r.symbol)+(r.bias&&r.bias!=='neutral'?' · '+escHtml(r.bias)+' trend context':'' )).join(', ');
    const trend=representative.bias&&representative.bias!=='neutral'?escHtml(representative.bias)+' trend context':'trend direction unavailable';
    return open+'<span class="tiny faint">'+label(sharedDailyBarText(read))+' · daily context only</span> <b>'+escHtml(representative.symbol)+'</b>'
      +' <span class="tiny faint">'+trend+(otherContext?'; other indices: '+otherContext:'')+'. No validated trade signal or trade-confidence score; entry, stop and targets are unavailable.'+(unread?' Not read: '+escHtml(unread)+'.':'')+'</span></div>';
  }
  if(unread)return open+'<span class="tiny faint">Daily index trend: not read right now ('+escHtml(unread)+'). Nothing is estimated.</span></div>';
  return '';
}
function renderBestPick(){
  for(const id of ['ovBest']){ /* the sign-in screen no longer carries a forecast card (18 Dec redesign) */
    const el=document.getElementById(id); if(!el)continue;
    if(bestPick.busy&&!bestPick.at){ el.innerHTML='<span class="tiny faint">Scanning verified market readings…</span>'; continue; }
    el.innerHTML='<div class="bp-live">'+bestPickLiveHtml()+'</div>'+bestPickDailyHtml();
  }
  const meta=document.getElementById('analysisSummaryMeta');
  if(meta){
    const complete=bestPick.item?1:0;
    const incomplete=(bestPick.incomplete||0);
    meta.textContent=bestPick.at?'Scan '+timeStr(bestPick.at)+' · '+(complete?'1 complete directional setup':'No complete directional setup')+(incomplete?' · '+incomplete+' incomplete signal'+(incomplete===1?'':'s')+' excluded from ranking':''):'No current analysis scan.';
  }
}
function renderOvDaily(){
  const w=document.getElementById('authWelcome'); if(w)w.textContent=welcomeText();
}
/* ================================================================
   SIGNAL SCANNER (real technical scan on live candles, $0 AI)
   ================================================================ */
/* Cloud viewer: there is no local API to start, so a failed request is explained as what it is. */
function cloudAnalysisDownHtml(e){
  const full=String(e&&e.message||e||''), msg=full.slice(0,160), st=e&&e.signalState;
  /* A reading from the cloud viewer's scan explains its own state in a full sentence. */
  if(st==='stale'||st==='no-data'||st==='unavailable')return escHtml(full.slice(0,420).replace(/[.\s]+$/,''))+'. Nothing is estimated.'+(st==='stale'?'':' Try again in a minute.');
  return 'The Shelricktech cloud analysis service did not return live data'+(msg&&msg!=='fetch unavailable'?' ('+escHtml(msg)+')':'')+'. Nothing is estimated. Try again in a minute.';
}
/* Cloud viewer: "2 stale (market closed or feed paused) · 1 unavailable", or '' when every reading is live. */
function scanIssuesText(c){
  const parts=[];
  if(c&&c.stale)parts.push(c.stale+' stale (market closed or feed paused)');
  if(c&&c.noData)parts.push(c.noData+' with no data');
  if(c&&c.unavailable)parts.push(c.unavailable+' unavailable');
  return parts.join(' \u00b7 ');
}
/* Background market scan. Its results (state.signals) feed the Command Centre, alerts and the
   Signal Analyzer nav badge. The old scanner card grid was removed with the Signal Analyzer redesign;
   the scan itself is unchanged and draws nothing. */
async function scanSignals(){
  state.scanStatus='loading';
  try{
    const syms=INSTR.filter(I=>I.p!=null).slice(0,6).map(I=>I.s);
    const useSyms=(syms.length?syms:INSTR.slice(0,6).map(I=>I.s)).slice();
    ['NAS100','US30','SPX500'].forEach(ix=>{ if(!useSyms.includes(ix))useSyms.push(ix); }); /* daily index reads */
    const results=await scanSignalsPreferred(useSyms);
    emitSignalAlerts(results);
    state.signals=(results||[]).filter(r=>!r.error).map(validateTradePlan);
    state.scanStatus=state.signals.length?'ready':'empty';
    state.scanIssues=scanIssuesText(summarizeReadings(results.filter(r=>r&&r.error&&signalState(r))));
    const c=$('#navSigCount'); if(c)c.textContent=state.signals.length;
    if(state.view==='overview') renderOverview();
  }catch(e){
    state.scanStatus='error';
    const c=$('#navSigCount'); if(c)c.textContent='0';
  }
}

/* ================================================================
   NEWS (TradingView widgets + Perplexity brief)
   ================================================================ */
function hostedAiBriefRuntime(){
  const h=String(location.hostname||'').toLowerCase();
  if(isCloudflareReadonlyMode())return Promise.resolve('cloudflare-readonly');
  if(document.querySelector('meta[name="shelrickteck-cloud"]'))return Promise.resolve('render-readonly');
  if(isPrivateAiKeyPage())return Promise.resolve('');
  if(h.endsWith('.onrender.com')||h.endsWith('.railway.app')||h.endsWith('.up.railway.app'))return Promise.resolve('render-readonly');
  return api('/api/health',{timeoutMs:4000}).then(async r=>{
    const j=r.ok?await r.json().catch(()=>null):null;
    return j&&['cloudflare-readonly','render-readonly'].includes(j.runtime)?j.runtime:'unknown';
  }).catch(()=> 'unknown');
}
function paintHostedAiBrief(body,runtime){
  if(!body)return;
  const p=document.createElement('p');p.className='hint';
  p.textContent=runtime==='unknown'
    ? 'AI news briefs are unavailable: this page could not verify a PC-local API. The public news feed is keyless; open the PC-local app to use AI briefs.'
    : 'AI news briefs are unavailable on this hosted copy. The public news feed is keyless; use the PC-local app for AI briefs.';
  body.replaceChildren(p);
}
const aiBriefRuntime=hostedAiBriefRuntime();
void aiBriefRuntime.then(runtime=>{if(runtime)paintHostedAiBrief($('#newsAiBody'),runtime);});
async function fetchNewsBrief(){
  const body=$('#newsAiBody'), btn=$('#newsBriefBtn');
  if(!body)return;
  const runtime=await aiBriefRuntime;
  if(runtime&&runtime!=='cloudflare-readonly'){paintHostedAiBrief(body,runtime);return;}
  if(!hasAnyKey()){
    if(runtime)paintHostedAiBrief(body,runtime);
    else body.innerHTML='<p class="hint">No AI key yet — add ANY of <b>Perplexity, Claude (Anthropic) or ChatGPT (OpenAI)</b> in <b>Settings → AI engines</b>, then press Get brief.</p>';
    return;
  }
  btn.disabled=true; btn.textContent='Fetching…';
  body.innerHTML='<p class="hint">Asking the AI engine for current drivers and expected outcomes on '+state.chart.sym+'…</p>';
  try{
    const res=await api('/api/news/expectations',{method:'POST',body:{symbol:state.chart.sym},headers:keyHeaders()});
    if(!res.ok){ const e=await res.json().catch(()=>({})); throw new Error(e.detail||e.error||('API '+res.status)); }
    const data=await res.json();
    body.innerHTML='';
    const p=document.createElement('p');
    p.className='small muted'; p.style.lineHeight='1.65'; p.textContent=data.brief;
    body.appendChild(p);
    const meta=document.createElement('div');
    meta.className='tiny faint'; meta.textContent=(data.engine||'ai')+' · '+data.model+' · '+timeStr(data.ts);
    body.appendChild(meta);
    const wa=document.createElement('button');
    wa.className='btn sm ghost'; wa.style.marginTop='8px';
    wa.textContent='↗ Send brief to WhatsApp';
    wa.onclick=()=>{
      const d=waDigits();
      if(!d){ toast('WhatsApp number missing','Add it in Settings — stays on this device.','err'); return; }
      window.open('https://wa.me/'+d+'?text='+encodeURIComponent('📰 '+state.chart.sym+' brief ('+data.engine+')\n\n'+data.brief+'\n\nAI — not advice.'),'_blank','noopener');
    };
    body.appendChild(wa);
    pushWA('📰 '+state.chart.sym+' brief ('+data.engine+')\n\n'+data.brief+'\n\nAI — not advice.');
    notify('News brief ready',state.chart.sym+' — drivers, expectations and risks ('+(data.engine||'ai')+'). Sent to WhatsApp if auto-send is on.',{tag:'news',kind:'ok'});
  }catch(e){
    if(runtime){paintHostedAiBrief(body,runtime);return;}
    body.innerHTML='';
    const p=document.createElement('p');
    p.className='hint'; p.textContent='Brief unavailable: '+String(e.message||e);
    if(/no_perplexity_key|no_ai_key/.test(String(e.message||e)))p.textContent='Brief unavailable: add ANY of Perplexity / Claude / ChatGPT key in Settings → AI engines.';
    body.appendChild(p);
    toast('News brief failed',String(e.message||e),'err');
  }finally{ btn.disabled=false; btn.textContent='Get brief'; }
}
$('#newsBriefBtn').onclick=fetchNewsBrief;

/* ================================================================
   MARKETS TABLE (live only)
   ================================================================ */
/* ---- Markets SIGNAL column: powered by the REAL scanner (MTF 1m/5m/1h) ---- */
state.mktScan = state.mktScan || {};      // symbol -> scan result
let mktScanBusy = false;
let mktScanAt = 0;
let mktScanOkAt = 0;   /* last scan that returned at least one verified reading */
let mktScanMs = 0;     /* duration of the last completed engine scan (Market Scanner diagnostics) */
let mktScanFailAt = 0; /* last hard-failed attempt (signal service unreachable/busy); a closed-market answer is not a hard failure */
let mktScanStarted = 0;
function marketCandleFresh(value,maxAgeMs){const n=Number(value),ms=n>1e12?n:n*1000,age=Date.now()-ms;return Number.isFinite(ms)&&ms>0&&age>=0&&age<=maxAgeMs;}
function signalPriceFromQuote(q){
  const bid=Number(q&&q.bid),ask=Number(q&&q.ask);
  if(bid>0&&ask>0)return (bid+ask)/2;
  if(bid>0)return bid;if(ask>0)return ask;
  return null;
}
async function exnessSignalFor(I,includeCandles=false){
  if(state.broker?.type!=='mt5')throw new Error('Exness MT5 bridge is not connected in this tab.');
  /* M15 is the signal gates' context (lib/gateddecision.js); without it the gates fail closed (WAIT). */
  const [m1,m5,h1,qr,m15]=await Promise.all([
    bridge.bridgeHistory(I.s,'M1',120),bridge.bridgeHistory(I.s,'M5',120),bridge.bridgeHistory(I.s,'H1',120),bridge.quoteBridge([I.s]),
    Promise.resolve().then(()=>bridge.bridgeHistory(I.s,'M15',GATE_CONTEXT_CANDLES)).catch(()=>null)
  ]);
  const sets={m1:m1&&m1.candles,m5:m5&&m5.candles,h1:h1&&h1.candles};
  if(m15&&Array.isArray(m15.candles))sets.m15=m15.candles;
  if(!sets.m1||!sets.m5||!sets.h1)throw new Error('Exness MT5 did not return all required M1/M5/H1 candles.');
  const q=qr&&qr.quotes&&qr.quotes[0],price=signalPriceFromQuote(q);
  if(!q||!(price>0)||!marketCandleFresh(q.time,120000))throw new Error('No fresh Exness MT5 quote for '+I.s+'.');
  /* Finished candles only, as of the last 5-minute close (closedcandles.js). The freshness checks below are about
     the feed, so they keep looking at the newest candles it returned. */
  const closed=closedCandleSets(sets);
  const det=runDeterministicAnalysis(I.s,closed.sets,{current:closed.current}),short=['m1','m5','h1'].find(k=>det.analyses[k].error);
  if(short){const a=det.analyses[short];throw new Error('Exness '+a.timeframe+' history: '+(a.have||0)+'/'+(a.required||50)+' verified candles.');}
  if(!closed.current)throw new Error(RESUMED_NOTE('Exness '+I.s));
  const newest={m1:sets.m1.at(-1),m5:sets.m5.at(-1),h1:sets.h1.at(-1)};
  const limits={m1:180000,m5:660000,h1:7260000};
  const stale=['m1','m5','h1'].find(k=>!newest[k]||!marketCandleFresh(newest[k].time,limits[k]));
  if(stale)throw new Error('Exness latest '+({m1:'M1',m5:'M5',h1:'H1'}[stale])+' candle is stale.');
  const dec=localDecision(det),wr=dec.signal==='WAIT'?waitReason(det,{maxAgeSec:3*3600+300},dec):null;
  return {symbol:I.s,price,signal:dec.signal,bias:dec.bias,confidence:dec.confidence,entry:dec.entry,stop_loss:dec.stop_loss,tp1:dec.tp1,tp2:dec.tp2,rrr:dec.rrr,atr_target_ratio:dec.atr_target_ratio,gates:dec.gates,diagnostics:signalDiagnostics(det,dec),mtf_signal:det.mtfSignal,maStrategy:det.maStrategy,maStrategyTimeframe:det.maStrategyTimeframe,maStrategies:det.maStrategies,data_ok:true,votes:votesSummary(det.analyses),wait_reason:wr&&wr.code,wait_detail:wr&&wr.detail,tf:'MTF 1m/5m/1h',model:'technical-exness',source:'Exness MT5 local candles',data_source:'Exness MT5 local candles · '+String(q.symbol||I.s),latest_candle_time:newest.m1.time,candle_close:closed.close,ts:Date.now(),fallback:false,...(includeCandles?{candle_sets:sets}: {})};
}
function fallbackSourceFor(r){
  if(r&&r.source)return String(r.source);
  return ['US30','NAS100','SPX500','GER40','UK100'].includes(String(r&&r.symbol||''))?'Yahoo Finance public daily data':'Deriv public candles';
}
/* One request per 14 symbols to the AURUM signal API on a PC; per 12 to the read-only Worker when hosted
   (closedcandles.js SCAN_MAX_SYMBOLS: 12 markets × 4 candle series stay inside its 50-subrequest limit). */
const HOSTED_SCAN_CHUNK=SCAN_MAX_SYMBOLS;
/* PC app: many panels (Markets, Command Centre, Signal Analyzer, chart, ticket, Sniper) ask for the same markets
   at the same moment. A request already on its way is shared instead of repeated, so the PC server's scan limit
   is not used up by duplicates (going over it used to blank every row as "NO DATA · source: unavailable" and
   leave the ticket without levels). Every new request still reads the markets afresh. The Cloudflare viewer is unchanged. */
const pcScanInflight=new Map();
/* One deadline for a whole PC scan, shared by every chunk: after it, the scan settles with
   whatever answered and the still-pending chunks are dropped (their per-request deadlines still
   abort the underlying HTTP reads). Defined here because apiSignalScan shares it. */
const PC_SCAN_DEADLINE_MS=35000;
async function scanAllWithDeadline(promises,ms){
  let timer=null;
  const deadline=new Promise(resolve=>{timer=setTimeout(resolve,ms);});
  try{await Promise.race([Promise.all(promises),deadline]);}
  finally{if(timer!==null)clearTimeout(timer);}
}
async function apiSignalScanRequest(chunk){
  const res=await api('/api/signals/scan',{method:'POST',body:{symbols:chunk},timeoutMs:30000});
  const j=await res.json().catch(()=>({}));
  if(res.status===429)throw new Error('Signal service is busy ('+(j.limit_per_min||'rate')+' scans a minute on this PC); it is read again shortly.');
  if(!res.ok)throw new Error(j.detail||j.error||('fallback scan HTTP '+res.status));
  const found=new Map();
  for(const r of j.results||[])found.set(r.symbol,r);
  return found;
}
async function apiSignalScan(symbols){
  const found=new Map();
  if(isCloudflareReadonlyMode()){
    /* Each chunk stands alone: a busy or slow chunk is reported for its own markets only, and the results of
       the chunks that answered are kept. Only when every chunk failed is the scan a hard failure. */
    let ok=0,firstError=null;
    for(let i=0;i<symbols.length;i+=HOSTED_SCAN_CHUNK){
      const chunk=symbols.slice(i,i+HOSTED_SCAN_CHUNK);
      try{for(const [k,v] of await apiSignalScanRequest(chunk))found.set(k,v);ok++;}
      catch(e){
        firstError=firstError||e;
        const detail='Scan request failed for this group of markets: '+String(e&&e.message||e).slice(0,140);
        for(const symbol of chunk)if(!found.has(symbol))found.set(symbol,{symbol,error:'FEED_ERROR',detail,source:'unavailable',data_source:'unavailable'});
      }
    }
    if(!ok&&firstError)throw firstError;
    return found;
  }
  const waits=[],need=[],chunkErrors=[];
  for(const symbol of symbols){
    const pending=pcScanInflight.get(symbol);
    if(pending){waits.push(pending.then(m=>{if(m.has(symbol))found.set(symbol,m.get(symbol));},()=>{}));continue;}
    need.push(symbol);
  }
  /* One chunk failing (busy service, slow answer) must not blank the chunks that succeeded: only when
     every chunk failed is the scan a hard failure, and only then does this throw.
     Chunks are issued CONCURRENTLY (bounded by the PC server's own pool) but awaited against one
     whole-scan deadline: a single slow chunk can no longer serialize the whole scan past the
     callers' timeouts, and a chunk that answers after the deadline is dropped, never painted late. */
  let chunkTotal=0,chunkOk=0;
  for(let i=0;i<need.length;i+=14){
    const chunk=need.slice(i,i+14); chunkTotal++;
    const request=apiSignalScanRequest(chunk);
    chunk.forEach(symbol=>pcScanInflight.set(symbol,request));
    const done=()=>chunk.forEach(symbol=>{if(pcScanInflight.get(symbol)===request)pcScanInflight.delete(symbol);});
    request.then(done,done);
    waits.push(request.then(m=>{chunkOk++;for(const [symbol,row] of m)found.set(symbol,row);},e=>{chunkErrors.push(e);}));
  }
  await scanAllWithDeadline(waits,PC_SCAN_DEADLINE_MS);
  if(chunkTotal&&!chunkOk&&chunkErrors.length)throw chunkErrors[0];
  return found;
}
/* ---- Cloud viewer: who analyses what ----
   Deriv-backed markets are analysed in THIS BROWSER from Deriv's public
   candles (src/derivhistory.js + src/hostedscan.js). Index CFDs come from the
   Shelricktech cloud, which is also the labelled fallback when this browser cannot
   reach Deriv. Every reading carries an explicit state: live, daily, stale,
   no-data or unavailable. None of this runs in the PC app. */
let hostedScannerInstance=null;
/* True from the moment the visitor enters the workspace: the first statement of
   boot() sets it, before the workspace starts its first scan. */
let enteredWorkspace=false;
function hostedSignalBatch(symbols){
  if(!hostedScannerInstance)hostedScannerInstance=createHostedScanner({
    fetchCandles:(symbol,granularity,count,options)=>candleHistory.fetchCandles(symbol,granularity,count,options||{}),
    cloudScan:apiSignalScan,
    feedClock:()=>feed.feedClock(),
    onScan:noteHostedScan
  });
  /* The sign-in screen opens no connection to Deriv: until the visitor has
     entered the workspace, every reading is asked of the Shelricktech cloud. From then
     on this browser reads the Deriv markets itself, including in the scan that
     boot() starts before it wires the price feed. */
  return hostedScannerInstance.scan(symbols,{browser:enteredWorkspace});
}
/* Diagnostics for the cloud viewer's scans: counts, states and reasons only.
   Market names and error text; never a token, an account detail or a header. */
const hostedDiag={scans:0,last:null,troubleKey:''};
function noteHostedScan(report){
  hostedDiag.scans+=1; hostedDiag.last=report;
  /* A closed market is a normal state, not a fault: only missing or unreachable data is logged,
     and only when the set of affected markets changes, not once per scan. */
  const trouble=report.problems.filter(x=>x.state!=='stale');
  const key=trouble.map(x=>x.symbol+':'+x.state).join('|');
  if(key===hostedDiag.troubleKey)return;
  hostedDiag.troubleKey=key;
  if(!trouble.length||typeof console==='undefined'||!console.warn)return;
  console.warn('[aurum] '+JSON.stringify({event:'hosted_scan_trouble',at:new Date(report.at).toISOString(),ms:report.ms,
    live:report.live,daily:report.daily,stale:report.stale,noData:report.noData,unavailable:report.unavailable,
    inBrowser:report.browser,fromCloud:report.cloud,usedBrowser:report.usedBrowser,browserPaused:report.browserPaused,askedCloudForDeriv:report.askedCloudForDeriv,problems:trouble.slice(0,26),candles:candleHistory.stats()}));
}
/* Support read-out, typed into the browser console: what the last scan found and how the candle connection is doing. */
window.__aurumDiagnostics=()=>({hosted:isCloudflareReadonlyMode(),feed:feed.feedStatus(),lastTickAt:feed.lastTickAt(),scans:hostedDiag.scans,lastScan:hostedDiag.last,markets:{busy:mktScanBusy,started:mktScanStarted,lastCompletedAt:mktScanAt},candles:candleHistory.stats()});
async function fallbackSignalBatch(symbols,reason){
  if(await isCloudflareHostedApp())return hostedSignalBatch(symbols);
  const found=await apiSignalScan(symbols);
  return symbols.map(symbol=>{
    const r=found.get(symbol);
    if(!r)return {symbol,error:'FEED_ERROR',detail:'No fallback result returned for '+symbol+'.',source:'unavailable',data_source:'unavailable'};
    /* The PC's server reads at the 5-minute close, as the cloud does (closedcandles.js). A market that has just
       resumed after a pause has no reading yet: the server sends a row without one (server/app.js, resumedAnswer),
       and a reading that is only marked candle_current:false is withheld here. Either way the row is the cloud's.
       A history without a finished 5-minute candle is not a pause: that answer is a WAIT which says so, and stays one. */
    const withheld=withheldReading(r);
    if(withheld)return withheld;
    const label=fallbackSourceFor(r)+' · fallback (Exness unavailable: '+reason+')';
    return Object.assign({},r,{source:label,data_source:label,fallback:true,fallback_reason:reason});
  });
}
const EXNESS_MARKET_DEADLINE_MS=20000;
async function scanSignalsPreferred(symbols){
  const unique=[...new Set((symbols||[]).map(s=>String(s||'').toUpperCase().trim()).filter(Boolean))];
  if(!unique.length)return [];
  const exness=new Map(),missed=[];
  if(state.broker?.type==='mt5'){
    for(let i=0;i<unique.length;i+=2){
      await Promise.all(unique.slice(i,i+2).map(async symbol=>{
        const I=bySym[symbol];
        if(!I){missed.push({symbol,reason:'Symbol is not in the Shelricktech catalogue.'});return;}
        /* Bounded per market: one slow MT5 answer cannot hold the other markets (or the scanner lock). */
        try{exness.set(symbol,await withDeadline(()=>exnessSignalFor(I),EXNESS_MARKET_DEADLINE_MS,'Exness MT5 for '+symbol));}
        catch(e){missed.push({symbol,reason:String(e&&e.message||e).slice(0,120)});}
      }));
    }
  }else unique.forEach(symbol=>missed.push({symbol,reason:isCloudflareReadonlyMode()?'Exness is available only in the PC app.':'Exness bridge is not connected in this tab.'}));
  let fallback=[];
  if(missed.length){
    try{fallback=await fallbackSignalBatch(missed.map(x=>x.symbol),missed.length===unique.length?missed[0].reason:'one or more Exness symbols had no fresh data');}
    catch(e){
      const msg='Fallback signal service unavailable: '+String(e&&e.message||e).slice(0,120);
      fallback=missed.map(x=>({symbol:x.symbol,error:'FEED_ERROR',detail:x.reason+' · '+msg,source:'unavailable',data_source:'unavailable'}));
    }
  }
  const all=new Map([...exness.entries(),...fallback.map(r=>[r.symbol,r])]);
  const out=unique.map(symbol=>contextOnlyDailyReading(all.get(symbol)||{symbol,error:'FEED_ERROR',detail:'No verified signal data.',data_source:'unavailable'}));
  out.forEach(r=>signalRuns.observe(r)); /* live confidence: a BUY/SELL reading is followed from here on */
  return out;
}
function emitSignalAlerts(results){
  for(const r of results||[]){
    if(!r||r.error)continue;
    const symbol=String(r.symbol||'');
    if(!symbol)continue;
    if(atTimer&&sniperWatchSymbols.has(symbol))continue; /* watched markets use the dedicated Sniper entry/exit alerts */
    const source=String(r.data_source||r.source||'source unavailable');
    const signal=String(r.signal||'WAIT');
    const digits=(bySym[symbol]&&bySym[symbol].d)||2;
    const level=(key)=>{const n=Number(r[key]);return Number.isFinite(n)&&n>0?fmtPx(n,digits):'—';};
    const fingerprint=[signal,source,'levels-v1'].join('|');
    const key='signalAlert_'+symbol,previous=store.get(key,'');
    if(previous===fingerprint)continue;
    store.set(key,fingerprint);
    if(signal==='BUY'||signal==='SELL'){
      const details='Market: '+symbol+' · '+signal+' '+(Number(r.confidence)||0)+'% ('+(r.tf||'technical scan')+')\nEntry reference: '+level('entry')+' · SL: '+level('stop_loss')+' · TP1: '+level('tp1')+' · TP2 / exit reference: '+level('tp2')+'\nSource: '+source+'\nAnalysis only — no order was placed. Verify current price and spread before acting.'+(measuredLine(r)?'\n'+measuredLine(r):'');
      notify('Signal update · '+symbol,details,{tag:'signal-'+symbol+'-'+signal,kind:signal==='BUY'?'ok':'warn',...signalNotificationFields(r)});
    }else if(previous&&(String(previous).startsWith('BUY|')||String(previous).startsWith('SELL|'))){
      updateNotificationStatusBySignal(symbol,null,'INVALIDATED','Latest scan withdrew the directional signal.');
      notify('Signal withdrawn · '+symbol,'The latest scan is WAIT. Source: '+source+'. Recheck before acting.',{tag:'signal-'+symbol+'-wait',kind:'warn'});
    }
  }
}
async function localMarketScan(I){
  try{return (await scanSignalsPreferred([I.s]))[0];}
  catch(e){return {symbol:I.s,error:'FEED_ERROR',detail:String(e&&e.message||e).slice(0,140),data_source:'unavailable'};}
}
async function localMarketsFallback(){
  const results=[];
  for(let i=0;i<INSTR.length;i+=8){
    const batch=await scanSignalsPreferred(INSTR.slice(i,i+8).map(I=>I.s));
    batch.forEach(r=>{state.mktScan[r.symbol]=r;results.push(r);});
    if(state.view==='markets')renderMarkets(true);
  }
  return results;
}
async function mktScanRefresh(force){
  if(mktScanBusy) return;
  if(!force && Date.now()-mktScanAt < (state.mktScanFailed?30000:90000)) return;
  mktScanBusy = true;
  mktScanStarted++;
  const scanStartedAt=Date.now();
  try{
    const results=await scanSignalsPreferred(INSTR.map(I=>I.s));
    mktScanMs=Date.now()-scanStartedAt;
    results.forEach(r=>{state.mktScan[r.symbol]=r;});
    state.mktScanFailed=!results.some(r=>!r.error);
    if(results.length){mktScanAt=Date.now();if(state.view!=='sniper')emitSignalAlerts(results);}
    if(!state.mktScanFailed)mktScanOkAt=mktScanAt; /* soft outcome otherwise: the service answered, markets may be closed */
    if(state.view==='markets') renderMarkets(true);
    paintTechSurfaces();
    if(state.view==='news') paintNewsReadings();
    if(state.view==='sniper'){renderSniperMarketList();renderSniperSelectedDetail();renderSniperSignalAlerts(results,new Set());}
  }catch(e){state.mktScanFailed=true;mktScanFailAt=Date.now();if(state.view==='markets')renderMarkets(true);}
  finally{mktScanBusy=false;}
}
function scanLevelsHtml(I){
  const r=state.mktScan[I.s];
  if(!r||r.error)return '';
  const f=(v)=>Number.isFinite(Number(v))?Number(v).toFixed(I.d):null;
  /* Entry, stop and targets belong to a Buy or Sell reading only. A Wait carries placeholder numbers
     (always a stop below and targets above the price, whichever way the market leans): they are not shown. */
  if(r.signal!=='BUY'&&r.signal!=='SELL')return '';
  const e=f(r.entry), sl=f(r.stop_loss), t1=f(r.tp1), t2=f(r.tp2);
  if(!e&&!sl)return '';
  return '<div class="tiny market-levels mono" title="Entry '+(e||'—')+' · Stop loss '+(sl||'—')+' · Take profit 1 '+(t1||'—')+(t2?' · Take profit 2 '+t2:'')+'" style="margin-top:3px;white-space:nowrap">'
    +'<span class="faint">E</span> '+(e||'\u2014')
    +' \u00b7 <span style="color:var(--red)">SL</span> '+(sl||'\u2014')
    +' \u00b7 <span style="color:var(--green)">TP1</span> '+(t1||'\u2014')
    +(t2?' \u00b7 <span style="color:var(--green)">TP2</span> '+t2:'')
    +'</div>';
}
/* Why the signal gates (server/lib/signalgates.js) withheld a direction the engine had confirmed, in the
   gates' own words, shortened for a table cell. The gates report the first failure in their own order —
   structure, alignment, extension, reward:risk — so the cell names that one and the tooltip carries all of
   them. Without a gate record the cell falls back to the reading's wait_detail, then to a plain Wait. */
const GATE_MIN_RR=1.5;
function gateHoldReason(r){
  const g=r&&r.gates&&typeof r.gates==='object'?r.gates:null;
  const failed=g&&Array.isArray(g.failed)?g.failed.filter(f=>f&&f.gate):[];
  const first=(gate)=>failed.find(f=>f.gate===gate)||null;
  const minRR=Number(g&&g.min_rr)||GATE_MIN_RR;
  const structure=first('structure');
  if(structure){
    if(structure.code==='MID_RANGE')return 'mid-range';
    if(structure.code==='WRONG_EDGE')return 'wrong edge';
    if(structure.code==='STRUCTURE_UNAVAILABLE')return 'no 15m range';
  }
  const alignment=first('alignment');
  if(alignment&&alignment.code==='TF_CONFLICT')return 'TFs disagree';
  const extension=first('extension');
  if(extension){
    if(extension.code==='OVEREXTENDED')return 'over-extended';
    if(extension.code==='EXTENSION_UNAVAILABLE')return 'no 15m EMA200';
  }
  const rr=first('rr');
  if(rr&&rr.code==='RR_BELOW_MIN'){
    const value=Number(r.rrr);
    return 'RR '+(Number.isFinite(value)?value.toFixed(2):'—')+' < '+minRR;
  }
  if(rr&&rr.code==='RR_UNAVAILABLE')return 'RR unavailable';
  if(failed.length)return 'gates blocked';
  /* A row from a server that sent the reason only as text: read the reward:risk line it names. */
  const detail=String(r&&r.wait_detail||'');
  const rrInDetail=/reward:risk\s+([\d.]+)\s+is below\s+([\d.]+)/i.exec(detail);
  if(rrInDetail)return 'RR '+Number(rrInDetail[1]).toFixed(2)+' < '+Number(rrInDetail[2]);
  if(/over-extended|price is [\d.]+×ATR (above|below) EMA200/i.test(detail))return 'over-extended';
  if(/not confirmed on the low timeframes/i.test(detail))return 'TFs disagree';
  if(/mid-range/i.test(detail))return 'mid-range';
  return '';
}
/* The Signal cell of the Market Scanner: the engine's own state, worded as the Markets table always worded it. */
function signalCellFor(I){
  const r=state.mktScan[I.s];
  const source=r?String(r.data_source||r.source||'unavailable'):'';
  const cell=(kind,text,title,extra)=>Object.assign({kind,text,title:String(title||''),retry:false,live:null,liveText:'',source},extra||{});
  if(r){
    if(r.error){
      /* Cloud viewer states: stale (market closed or feed paused — a retry cannot help), no data, feed unavailable. */
      const st=signalState(r);
      if(st==='stale')return cell('stale','Stale data',r.detail||'');
      return cell(st==='unavailable'?'unavailable':'nodata',st==='unavailable'?'Feed unavailable':'No data ',r.detail||'No verified candle data; analysis resumes when a supported feed is available.',{retry:true});
    }
    const v=String(r.votes||'');
    const partial=r.data_ok===false?' (some timeframes lack data — not confirmable)':'';
    if(r.signal==='BUY'||r.signal==='SELL'){
      const score=liveScore(r);
      return cell(r.signal==='BUY'?'buy':'sell',r.signal==='BUY'?'Buy ':'Sell ','MTF confirmed — '+v,{live:score==null?null:liveDataAttrs(r,'conf'),liveText:score==null?'—':score+'%'});
    }
    /* A direction the engine confirmed and the gates withheld is not a lean: the cell says so, and names
       the gate that held it, so a column of Wait explains itself instead of looking like nothing happened. */
    const held=r.wait_reason==='GATE_BLOCKED'?gateHoldReason(r):'';
    if(held){
      const up=r.bias==='bullish', down=r.bias==='bearish';
      const side=up?'BUY':down?'SELL':'the direction';
      return cell(up?'lean-up':down?'lean-down':'wait','Wait'+(up?' ▲':down?' ▼':'')+' · '+held,
        'WAIT — the signal gates withheld '+side+': '+(r.wait_detail||'gate failed')+partial+' — '+v);
    }
    if(r.bias==='bullish')return cell('lean-up','Wait · ▲ leans up','WAIT — direction leans up but timeframes are not fully confirmed'+partial+' — '+v);
    if(r.bias==='bearish')return cell('lean-down','Wait · ▼ leans down','WAIT — direction leans down but timeframes are not fully confirmed'+partial+' — '+v);
    const wr=r.wait_reason?(' ['+r.wait_reason+']'):'';
    const short={MTF_CONFLICT:'TFs disagree',MTF_NO_ALIGNMENT:'no alignment',MTF_LEAN_NOT_CONFIRMED:'lean unconfirmed',INSUFFICIENT_CANDLES:'data short',STALE_DATA:'stale feed',FEED_ERROR:'feed error'}[r.wait_reason]||'';
    return cell('wait','Wait'+(short?' · '+short:''),'Wait'+wr+partial+' — '+(r.wait_detail||('no alignment — '+v)));
  }
  if(state.mktScanFailed)return cell('scan-failed','Scan unavailable ','',{retry:true});
  return cell('scanning','Scanning…',''); /* first scan in flight — honest, never a dead ellipsis */
}
/* Cloud viewer: one line that says how many markets are live, stale, without data or unavailable. */
function renderMarketScanStatus(){
  const el=document.getElementById('mktScanStatus'); if(!el)return;
  const rows=isCloudflareReadonlyMode()?scannerInstruments().map(I=>state.mktScan[I.s]).filter(r=>r&&signalState(r)):[];
  if(!rows.length){ el.classList.add('hidden'); return; }
  const c=summarizeReadings(rows), parts=[];
  if(c.live)parts.push(c.live+' live');
  if(c.daily)parts.push(c.daily+' daily index reading'+(c.daily===1?'':'s'));
  if(c.stale)parts.push(c.stale+' stale (market closed or feed paused)');
  if(c.noData)parts.push(c.noData+' with no data');
  if(c.unavailable)parts.push(c.unavailable+' unavailable');
  const text='Signal column: '+parts.join(' \u00b7 ')+(mktScanAt?' \u00b7 scanned '+timeStr(mktScanAt):'')+'. Deriv markets are analysed in this browser from Deriv public candles; index readings come from the Shelricktech cloud. Nothing is estimated.';
  if(el.textContent!==text)el.textContent=text;
  el.classList.remove('hidden');
}
/* ================================================================
   TECHNICAL SIGNAL · ALL MARKETS (src/proscalper/technical.ts)
   The Gold monitor's TECHNICAL SIGNAL / CONFIDENCE card for every market, on the
   Markets page (a grid), the Gold page (pick any market) and Pro Scalper's Market
   direction tab. The reading is the existing M1 / M5 / H1 scan (state.mktScan,
   scanSignalsPreferred): no second engine, no estimate in a gap. Analysis only.
   ================================================================ */
function techCardFor(sym){
  const I=bySym[sym]; if(!I)return null;
  const raw=state.mktScan[sym];
  const r=raw?currentFallbackReading(raw,Date.now()):null;
  const ok=!!r&&!r.error;
  const directional=ok&&(r.signal==='BUY'||r.signal==='SELL');
  let live=null,note='';
  try{ if(directional){live=liveScore(r);note=liveNoteFor(r,true);} }catch(_e){live=null;note='';}
  return {card:techCardOf({symbol:I.s,name:I.n,category:String(I.c||''),digits:Number.isInteger(I.d)?I.d:2,reading:r,scanFailed:!!state.mktScanFailed,liveScore:live,note}),reading:directional?r:null};
}
const TECH_BADGE={buy:'buy',sell:'sell',wait:'gray',muted:'gray'};
function techWhen(ms){return ms?new Date(ms).toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit'}):'—';}
/* One card, in the Gold card's layout. A BUY / SELL score carries the live-score attributes, so paintLiveConfidence() keeps it current on every tick. */
function techCardHtml(t,{big=false,click=true}={}){
  const c=t.card,r=t.reading,conf=c.confidence;
  const confHtml=conf==null?'<b class="mono score-unavailable" title="This reading carries no score">—</b>':'<b class="mono"'+(r?liveData(r,'conf'):'')+'>'+conf+'%</b>';
  const bar='<div class="conf-bar"><i'+(r?liveData(r,'bar'):'')+' style="width:'+(conf==null?0:conf)+'%"></i></div>';
  const closeAt=c.candleClose?timeHM(c.candleClose*1000):'';
  const strategy=maStrategyText(c.maStrategy);
  return '<div class="card tech-card tone-'+c.tone+(big?' big':'')+'"'+(click?' data-tech-open="'+escHtml(c.symbol)+'" role="button" tabindex="0" aria-label="'+escHtml(c.symbol+' technical signal '+c.signal+(conf==null?'':', confidence '+conf+'%')+'. Open')+'"':'')+'>'
    +'<div class="row between"><span class="tech-sym"><b>'+escHtml(c.symbol)+'</b> <span class="faint tiny">'+escHtml(c.name)+'</span></span><span class="badge '+TECH_BADGE[c.tone]+'">'+escHtml(c.badge)+'</span></div>'
    +'<div class="faint tiny" style="margin-top:8px">TECHNICAL SIGNAL</div>'
    +'<h2 class="tech-signal '+(c.signal==='BUY'?'up':c.signal==='SELL'?'down':'faint')+'">'+escHtml(c.signal)+(c.lean?'<span class="tiny tech-lean '+(c.lean==='up'?'up':'down')+'">'+(c.lean==='up'?'▲ lean up':'▼ lean down')+'</span>':'')+'</h2>'
    +'<div class="row between" style="margin-top:6px"><span class="faint tiny">CONFIDENCE</span>'+confHtml+'</div>'+bar
    +(c.note?'<div class="tiny faint tech-note"'+(r?liveData(r,'note',true):'')+'>'+escHtml(c.note)+'</div>':'')
    +'<div class="tiny tech-reason">'+escHtml(c.reason)+'</div>'
    +(strategy!=='N/A'?'<div class="tiny faint" data-strategy="ema20-50">EMA 20/50 strategy'+(c.maStrategyTimeframe?' ('+escHtml(c.maStrategyTimeframe)+')':'')+': <b>'+escHtml(strategy)+'</b></div>':'')
    +'<div class="tiny faint tech-votes">'+escHtml(c.votes)+'</div>'
    +'<div class="tiny faint">'+(closeAt?'Reading of the '+closeAt+' candle close · ':'')+'checked '+techWhen(c.updatedAt)+'</div>'
    +'</div>';
}
let techGridFilter='all',techGridQuery='',techGridHtml='';
function renderTechGrid(){
  const grid=document.getElementById('techGrid'); if(!grid)return;
  const all=INSTR.map(I=>techCardFor(I.s)).filter(Boolean);
  const sum=techSummary(all.map(t=>t.card));
  const sumEl=document.getElementById('techGridSummary');
  if(sumEl)sumEl.textContent=sum.buy+' BUY · '+sum.sell+' SELL · '+sum.wait+' WAIT · '+sum.daily+' daily context · '+sum.none+' without a current reading'+(sum.scanning?' · '+sum.scanning+' scanning':'')+(mktScanAt?' · scanned '+timeStr(mktScanAt):'');
  const shown=all.filter(t=>techMatches(t.card,techGridFilter,techGridQuery)).sort((a,b)=>techRank(a.card)-techRank(b.card)||a.card.symbol.localeCompare(b.card.symbol));
  const html=shown.length?shown.map(t=>techCardHtml(t)).join(''):'<div class="empty"><b>No market matches</b>Change the filter or the search.</div>';
  if(html!==techGridHtml){techGridHtml=html;grid.innerHTML=html;}
}
function wireTechGrid(){
  const bar=document.getElementById('techGridFilters');
  if(bar&&!bar.dataset.wired){
    bar.dataset.wired='1';
    bar.addEventListener('click',e=>{const b=e.target.closest('[data-tech-filter]');if(!b)return;techGridFilter=b.dataset.techFilter;bar.querySelectorAll('[data-tech-filter]').forEach(x=>x.setAttribute('aria-pressed',String(x===b)));renderTechGrid();});
  }
  const q=document.getElementById('techGridSearch');
  if(q&&!q.dataset.wired){q.dataset.wired='1';q.addEventListener('input',()=>{techGridQuery=q.value;renderTechGrid();});}
}
/* A card opens the market on the Gold page's market picker: the same card with its price, levels and links. */
document.addEventListener('click',e=>{const c=e.target.closest('[data-tech-open]');if(!c)return;if(e.target.closest('a,button,input,select'))return;openTechMarket(c.dataset.techOpen);});
document.addEventListener('keydown',e=>{if(e.key!=='Enter'&&e.key!==' ')return;const c=e.target&&e.target.closest&&e.target.closest('[data-tech-open]');if(!c)return;e.preventDefault();openTechMarket(c.dataset.techOpen);});
let goldPick=(()=>{const v=store.get('goldMarketPick','XAU/USD');return typeof v==='string'&&bySym[v]?v:'XAU/USD';})();
function openTechMarket(sym){
  if(!bySym[sym])return;
  setGoldPick(sym);
  if(state.view!=='gold')goto('gold'); else syncGoldPick();
}
function setGoldPick(sym){
  if(!bySym[sym])return;
  goldPick=sym; store.set('goldMarketPick',sym);
  const sel=document.getElementById('goldMarketPick'); if(sel&&sel.value!==sym)sel.value=sym;
  syncGoldPick();
}
function syncGoldPick(){
  const view=document.getElementById('view-gold'),sel=document.getElementById('goldMarketPick'),panel=document.getElementById('anyMarketPanel');
  if(!view||!sel||!panel)return;
  if(!sel.options.length){
    sel.innerHTML=INSTR.map(I=>'<option value="'+escHtml(I.s)+'">'+escHtml(I.s+' · '+I.n)+(I.s===GOLD_SYMBOL?' (full Gold monitor)':'')+'</option>').join('');
    sel.addEventListener('change',()=>setGoldPick(sel.value));
  }
  if(sel.value!==goldPick)sel.value=goldPick;
  const other=goldPick!==GOLD_SYMBOL;
  view.classList.toggle('gold-other',other);
  panel.classList.toggle('hidden',!other);
  if(!other){panel.innerHTML='';return;}
  renderAnyMarketPanel();
  if(state.view==='gold'){const r=state.mktScan[goldPick];if(!r||!mktScanAt||Date.now()-mktScanAt>90*1000)mktScanRefresh();}
}
let anyMarketBusy=false;
/* SIGNAL DIAGNOSTICS panel (Phase 6): every timeframe's reading, the indicator values behind
   it, the initial direction, EVERY gate's PASS/FAIL (not just the first failure) and the final
   state. Values come from the reading's diagnostics payload (server/lib/gateddecision.js
   signalDiagnostics); a missing value is shown as unavailable, never estimated. */
function techDiagnosticsHtml(c){
  const d=c.diagnostics;
  if(!d||typeof d!=='object')return '<div class="card" style="background:var(--surface-2);margin-top:14px"><div class="card-head"><div><h3>Signal diagnostics</h3><div class="sub">Diagnostics unavailable for this reading — it carries no diagnostics payload.</div></div></div></div>';
  const dig=c.digits,frames=d.frames&&typeof d.frames==='object'?d.frames:{};
  const tile=(k,v,cls)=>'<div class="az-tile"><div class="k">'+k+'</div><div class="v'+(cls?' '+cls:'')+'">'+v+'</div></div>';
  const num=v=>typeof v==='number'&&Number.isFinite(v)?v:null;
  const px=v=>{const n=num(v);return n===null?'Unavailable':escHtml(fmtPx(n,dig));};
  const fx=(v,dec)=>{const n=num(v);return n===null?'Unavailable':n.toFixed(dec);};
  const rel=(a,b)=>{const x=num(a),y=num(b);return x===null||y===null?'Unavailable':x>y?'Bullish':x<y?'Bearish':'Neutral';};
  const ctx=frames['15m']&&frames['15m'].indicators?frames['15m'].indicators:null;
  const closeAge=c.candleClose?ageText(Math.max(0,Math.round(Date.now()/1000-c.candleClose))):'unknown';
  const staleFrames=['1m','5m','15m'].filter(k=>frames[k]&&frames[k].stale).map(k=>frames[k].label||k);
  const freshTxt=c.candleClose?('Reading of the '+timeHM(c.candleClose*1000)+' candle close ('+closeAge+' ago)'+(staleFrames.length?'; stale frames: '+staleFrames.join(', '):'')):'Unavailable — no candle close recorded';
  const frameRow=k=>{
    const f=frames[k]||{};const ind=f.indicators||{};
    const reading=f.available?escHtml(String(f.direction||'—'))+(num(f.score)!==null?' · '+f.score:'')+(num(f.buyStrength)!==null?' · buy '+f.buyStrength+' / sell '+f.sellStrength:''):('Unavailable'+(f.reason?' ('+escHtml(String(f.reason))+')':''));
    return '<tr><td><b>'+escHtml(String(f.label||k))+'</b></td><td>'+reading+'</td><td>'+px(ind.ema9)+' / '+px(ind.ema21)+' ('+rel(ind.ema9,ind.ema21)+')</td><td>'+fx(ind.rsi,1)+'</td><td>'+(num(ind.macdHist)===null?'Unavailable':escHtml(Number(ind.macdHist).toPrecision(4)))+'</td><td>'+px(ind.atr)+'</td></tr>';
  };
  const gates=d.gates&&typeof d.gates==='object'?d.gates:null;
  const gateNames={structure:'Market structure',alignment:'Timeframe alignment',extension:'EMA200 extension',rr:'Reward : risk'};
  const results=gates&&Array.isArray(gates.results)?gates.results:[];
  const gatesHtml=results.length?results.map(g=>'<div class="row between" style="margin-top:4px"><span class="tiny"><b>'+escHtml(gateNames[g.gate]||String(g.gate))+'</b> <span class="badge '+(g.pass?'buy':'gray')+'">'+(g.pass?'PASS':'FAIL')+'</span>'+(g.code?' <span class="faint">'+escHtml(String(g.code))+'</span>':'')+'</span></div><div class="tiny faint">'+escHtml(String(g.detail||''))+'</div>').join(''):'<div class="tiny faint">Gate-by-gate outcomes unavailable for this reading.</div>';
  const failed=gates&&Array.isArray(gates.failed)?gates.failed:[];
  return '<div class="card" style="background:var(--surface-2);margin-top:14px">'
    +'<div class="card-head"><div><h3>Signal diagnostics</h3><div class="sub">'+escHtml(String(d.contract||'Initial M1/M5/H1 2-of-3 confirmation, then the mandatory gates on M1/M5/M15 with M15 context.'))+'</div></div></div>'
    +'<div class="az-tiles">'
    +tile('INSTRUMENT',escHtml(c.symbol)+' · '+escHtml(c.name))
    +tile('DATA PROVIDER',escHtml(c.source||'Unavailable'))
    +tile('DATA FRESHNESS',escHtml(freshTxt))
    +tile('MARKET STRUCTURE (M15)',escHtml(ctx&&ctx.structure?String(ctx.structure):'Unavailable'))
    +tile('EMA 9 / 21 (M15)',px(ctx&&ctx.ema9)+' / '+px(ctx&&ctx.ema21)+' — '+rel(ctx&&ctx.ema9,ctx&&ctx.ema21))
    +tile('EMA 50 / 200 (M15)',px(ctx&&ctx.ema50)+' / '+px(ctx&&ctx.ema200)+' — '+rel(ctx&&ctx.ema50,ctx&&ctx.ema200))
    +tile('RSI 14 (M15)',fx(ctx&&ctx.rsi,1))
    +tile('MACD HISTOGRAM (M15)',ctx&&num(ctx.macdHist)!==null?escHtml(Number(ctx.macdHist).toPrecision(4)):'Unavailable')
    +tile('ATR 14 (M15)',px(ctx&&ctx.atr))
    +tile('INITIAL DIRECTION',escHtml(String(d.initialDirection||'—')))
    +tile('FINAL STATE',escHtml(String(d.finalSignal||c.signal)+' · '+String(c.state)))
    +'</div>'
    +'<div class="tiny faint" style="margin-top:8px">Per-timeframe readings (gate frames M1/M5/M15 by strength; H1 by the initial bias vote):</div>'
    +'<table class="tech-diag-table" style="width:100%;border-collapse:collapse;font-size:11px;margin-top:4px"><thead><tr><th style="text-align:left">TF</th><th style="text-align:left">Reading</th><th style="text-align:left">EMA 9 / 21</th><th style="text-align:left">RSI</th><th style="text-align:left">MACD hist</th><th style="text-align:left">ATR</th></tr></thead><tbody>'
    +frameRow('1m')+frameRow('5m')+frameRow('15m')+frameRow('h1')
    +'</tbody></table>'
    +'<div class="tiny faint" style="margin-top:10px"><b>Mandatory gates</b> — every gate, pass or fail:</div>'+gatesHtml
    +(failed.length?'<p class="hint" style="margin-top:8px">Rejection reasons: '+escHtml(failed.map(g=>String(g.detail||g.code||g.gate)).join(' '))+'</p>':'<p class="hint" style="margin-top:8px">No gate rejection on this reading.</p>')
    +'</div>';
}
function renderAnyMarketPanel(){
  const panel=document.getElementById('anyMarketPanel'); if(!panel||goldPick===GOLD_SYMBOL)return;
  const I=bySym[goldPick],t=techCardFor(goldPick); if(!I||!t)return;
  const c=t.card,dig=c.digits,lv=c.levels;
  const q0=commandQuote(goldPick),qState=q0.freshness,age=q0.at?Date.now()-q0.at:null;
  const tile=(k,v,cls)=>'<div class="az-tile"><div class="k">'+k+'</div><div class="v'+(cls?' '+cls:'')+'">'+v+'</div></div>';
  const f=v=>v==null?'—':escHtml(fmtPx(v,dig));
  panel.innerHTML='<div class="card" style="margin-bottom:14px">'
    +'<div class="card-head wrap"><div><h3>'+escHtml(c.symbol)+' · technical signal</h3><div class="sub">M1 / M5 / H1 confirmation from the app\'s market scan — the same reading as the Gold monitor\'s rule, for this market. Analysis only, no orders.</div></div>'
    +'<div class="row wrap" style="gap:8px">'
    +'<button class="btn primary sm" type="button" id="anyMarketRefresh"'+(anyMarketBusy?' disabled':'')+'>'+(anyMarketBusy?'Reading…':'Refresh reading')+'</button>'
    +'<button class="btn ghost sm" type="button" id="anyMarketChart">Open chart</button>'
    +(DERIV_CODE_MAP[c.symbol]?'<button class="btn ghost sm" type="button" id="anyMarketPs">Open in Pro Scalper</button>':'')
    +'<button class="btn ghost sm" type="button" id="anyMarketBack">Back to the Gold monitor</button>'
    +'</div></div>'
    +'<div class="grid c2" style="margin-bottom:14px">'+techCardHtml(t,{big:true,click:false})
    +'<div class="card" style="background:var(--surface-2)"><div class="row between"><span class="faint tiny">LATEST MARKET PRICE</span><span class="badge '+(qState==='LIVE'?'buy':'gray')+'">'+qState+'</span></div>'
    +'<h2 class="mono" style="font-size:28px;margin-top:10px">'+(q0.price==null?'—':escHtml(fmtPx(q0.price,dig)))+'</h2>'
    +'<div class="tiny faint">Source: '+escHtml(q0.sourceLabel||c.source||'price stream')+'</div>'
    +'<div class="tiny faint" style="margin-top:4px">Quote time: '+(q0.at?escHtml(new Date(q0.at).toLocaleTimeString())+' ('+escHtml(ageText(Math.round((age||0)/1000)))+' ago)':'—')+'</div></div></div>'
    +'<div class="az-tiles">'+tile('ENTRY GUIDE',lv?f(lv.entry):'—')+tile('STOP LOSS',lv?f(lv.stop):'—','down')+tile('TP 1',lv?f(lv.tp1):'—','up')+tile('TP 2',lv?f(lv.tp2):'—','up')+'</div>'
    +'<p class="hint">'+(lv?'Entry, stop and targets are the scan\'s reference levels for this '+escHtml(c.signal)+' reading — not an order and not placed anywhere.':c.state==='BUY'||c.state==='SELL'?'This reading carries no complete set of levels, so none are shown.':'No confirmed direction, so there is no entry, stop or target.')+' Confidence measures agreement of the evidence; it is not a probability of profit.</p>'
    +techDiagnosticsHtml(c)
    +'</div>';
  const on=(id,fn)=>{const b=document.getElementById(id);if(b)b.onclick=fn;};
  on('anyMarketRefresh',async()=>{if(anyMarketBusy)return;anyMarketBusy=true;renderAnyMarketPanel();const sym=goldPick;try{const r=await localMarketScan(bySym[sym]);if(r&&(!r.error||signalState(r)))state.mktScan[sym]=r;}finally{anyMarketBusy=false;if(state.view==='gold')renderAnyMarketPanel();}});
  on('anyMarketChart',()=>{const sym=goldPick;if(!openChartDesk(sym)){setChartSymbol(sym);goto('trade');}});
  on('anyMarketPs',()=>openInProScalper(goldPick));
  on('anyMarketBack',()=>setGoldPick(GOLD_SYMBOL));
}
/* Repaint the technical cards after a scan; keep the scan current while a page shows them (one scan per 90 s at most, as before). */
function paintTechSurfaces(){
  if(state.view==='markets')renderTechGrid();
  if(state.view==='gold'&&goldPick!==GOLD_SYMBOL&&!anyMarketBusy)renderAnyMarketPanel();
}
setInterval(()=>{ try{
  if(document.hidden||!enteredWorkspace&&isCloudflareReadonlyMode())return;
  if((state.view==='gold'&&goldPick!==GOLD_SYMBOL)||state.view==='proscalper')mktScanRefresh();
  paintTechSurfaces();
}catch(_e){} },30000);
/* ================================================================
   MARKET SCANNER (React + TypeScript, src/scanner)
   The scanner shows the agreed markets (src/scanner/model.ts SCANNER_UNIVERSE). It reads the existing scan
   (state.mktScan, from scanSignalsPreferred), the existing timeframe
   analysis (historyCandles + analyzeTimeframe + buildAnalysis) and the
   live price stream. It has no order, ticket or position path.
   ================================================================ */
let marketScanner=null;
const SCANNER_SYMBOLS=['XAU/USD','EUR/USD','GBP/USD','USD/JPY','GBP/JPY','AUD/USD','US30','NAS100','SPX500','GER40','BTC/USD','ETH/USD'];
function scannerInstruments(){return SCANNER_SYMBOLS.map(s=>bySym[s]).filter(Boolean);}
function scannerAutoScanOn(){return marketScanner?marketScanner.autoScanEnabled():true;}
function scannerQuote(sym){
  const I=bySym[sym];
  if(!I)return {price:null,at:0,changePct:null};
  const p=Number(I.p),t=Number(I.t);
  return {price:Number.isFinite(p)&&p>0?p:null,at:Number.isFinite(t)&&t>0?(t<1e11?t*1000:t):0,changePct:chgOf(I)};
}
function scannerConnection(){
  const fs=feed.feedStatus(),last=feed.lastTickAt();
  const tickFresh=last>0&&Date.now()-last<60000;
  const feedState=fs==='live'&&tickFresh?'CONNECTED':fs==='live'||fs==='connecting'||fs==='reconnecting'?'DEGRADED':fs==='idle'?'CHECKING':'DISCONNECTED';
  const feedDetail={live:tickFresh?'Live prices are arriving.':'Connected; waiting for fresh ticks.',connecting:'Connecting to the price feed…',reconnecting:'Price feed reconnecting…',stale:'No recent ticks from the price feed.',unavailable:'The price feed could not be opened'+(feedStatusDetail?' ('+feedStatusDetail.slice(0,120)+')':'')+'.',stopped:'Price feed stopped.',idle:'Price feed not started yet.'}[fs]||'';
  const scanned=Object.values(state.mktScan||{});
  const scanHardFailed=mktScanFailAt>mktScanOkAt;
  const backendState=scanHardFailed&&!mktScanOkAt?'DISCONNECTED':state.mktScanFailed?'DEGRADED':!mktScanAt&&!scanned.length?'CHECKING':scanned.some(r=>r&&!r.error)?'CONNECTED':'DEGRADED';
  const backendDetail=scanHardFailed&&!mktScanOkAt?'The last scan attempt failed (service unavailable or busy) and no scan has returned a verified reading yet.':backendState==='CHECKING'?'First scan in progress.':backendState==='CONNECTED'?(isCloudflareReadonlyMode()?'Shelricktech cloud signal service (read-only) and this browser':'Local Shelricktech signal service on this PC'):scanHardFailed?'The latest scan attempt failed (service unavailable or busy); the previous verified scan is still on record.':'The signal service answered, but no market had a verified reading.';
  return {backend:{state:backendState,detail:backendDetail},feed:{state:feedState,detail:feedDetail,lastTickAt:last||0},mode:isCloudflareReadonlyMode()?'WEB':'PC',broker:state.broker?.type||''};
}
function scannerCalendar(sym,nowMs){
  const list=calendarEntries();
  if(!list)return {phase:'unknown',detail:'Economic calendar not loaded'};
  let ex=null; try{ex=exposureFor(sym,list,nowMs,{dayUtc:state.calDay||''});}catch(_e){ex=null;}
  if(!ex)return {phase:'clear',detail:'No high-impact release within 3 hours'};
  const names=(ex.events||[]).map(e=>e.country+' '+e.event).slice(0,2).join(', ');
  if(ex.phase==='aside')return {phase:'aside',detail:'High-impact release '+names+' — stand aside until '+eatClock(ex.until)+' EAT'};
  return {phase:'ahead',detail:'High-impact release '+names+' at '+eatClock(ex.t)+' EAT'};
}
function scannerAnalysis(sym,tf){
  const gran=SA_TIMEFRAMES[tf];
  /* Cloud viewer: while this browser's Deriv connection is known to fail, read through the Shelricktech cloud at once. */
  const browser=!(hostedScannerInstance&&hostedScannerInstance.browserPaused&&hostedScannerInstance.browserPaused());
  return historyCandles(sym,gran,SA_CANDLE_COUNT,{acrossClosures:true,browser}).then(history=>buildAnalysis({symbol:sym,timeframe:tf,history,analyze:analyzeTimeframe,nowMs:Date.now()}));
}
function ensureMarketScanner(){
  if(marketScanner)return marketScanner;
  const root=document.getElementById('marketScannerRoot');
  if(!root)return null;
  try{
    marketScanner=mountMarketScanner(root,{
      instruments:INSTR,
      quote:scannerQuote,
      market:sym=>marketStateFor(bySym[sym]),
      pinned:sym=>state.watchlist.some(w=>w.id===sym),
      togglePin:sym=>{
        const I=INSTRUMENT_MAP[sym]; if(!I)return;
        if(state.watchlist.some(w=>w.id===sym))state.watchlist=state.watchlist.filter(w=>w.id!==sym);
        else { state.watchlist.push({id:I.s,n:I.n,tv:I.tv,live:true}); toast('Pinned','Added to your Watchlist page — find it in the sidebar.','ok'); }
        saveWatchlist();
      },
      reading:sym=>{const r=state.mktScan[sym];return r?currentFallbackReading(r,Date.now()):null;},
      signalCell:sym=>signalCellFor(bySym[sym]),
      scanState:()=>({busy:mktScanBusy,lastAt:mktScanAt,failed:!!state.mktScanFailed,lastOkAt:mktScanOkAt,lastFailAt:mktScanFailAt,lastMs:mktScanMs||null}),
      scanNow:force=>{ if(force&&hostedScannerInstance)hostedScannerInstance.retryBrowser(); return mktScanRefresh(force); },
      /* The same coverage rule as the Command Centre: stock indices read Yahoo DAILY candles (D1), every Deriv or
         MT5 market reads all timeframes. The scanner used to refuse indices entirely, so their rows never had an
         analysis, ATR or volatility class on any timeframe. */
      canAnalyze:(sym,tf)=>commandCanAnalyze(sym,tf),
      analyze:sharedAnalysis,
      connection:scannerConnection,
      calendar:scannerCalendar,
      lease:raw=>{try{const l=createSignalLease(raw);return {expiresAt:l.expiresAtMs||null};}catch(_e){return {expiresAt:null};}},
      notify:(title,body,kind)=>notify(title,body,{tag:'scanner-'+title,kind}),
      openSignalAnalyzer:sym=>{goto('signals');initSignalAnalyzer()?.select(sym);},
      openProScalper:sym=>openInProScalper(sym),
      proScalperSupports:sym=>!!DERIV_CODE_MAP[sym],
      publishScores:scores=>{state.scannerScores=scores;},
      storage:(()=>{try{return window.localStorage;}catch(_e){return null;}})(),
      now:()=>Date.now(),
      setTimeout:(fn,ms)=>setTimeout(fn,ms),
      clearTimeout:id=>clearTimeout(id)
    });
    window.addEventListener('pagehide',()=>{marketScanner?.dispose();marketScanner=null;},{once:true});
  }catch(e){
    root.innerHTML='<div class="empty"><b>Market Scanner failed to start</b>'+escHtml(String(e&&e.message||e).slice(0,160))+'</div>';
    marketScanner=null;
  }
  return marketScanner;
}
/* One timeframe analysis per market and timeframe for the whole page: the Market Scanner and the Command
   Centre both read through sharedAnalysis, so a series is requested once and kept until its next candle closes. */
const sharedAnalyses=new Map();
function sharedAnalysisExpiry(tf,nowMs,ok){
  if(!ok)return nowMs+60000;
  const g=(Number(SA_TIMEFRAMES[tf])||3600)*1000;
  return Math.min(nowMs+15*60000,Math.max(nowMs+30000,Math.floor(nowMs/g)*g+g+20000));
}
/* options.retry (the Command Centre's REFRESH): a cached FAILURE is read again at once instead of being
   replayed for up to a minute; a cached success and a read in flight are still shared. */
function sharedAnalysis(sym,tf,options){
  const key=sym+'|'+tf,now=Date.now(),hit=sharedAnalyses.get(key);
  /* A settled entry is reused only while unexpired — and a resolved entry with no expiry set yet
     (pending just flipped false) is only in flight, never a read result. */
  if(hit&&(hit.pending||(hit.expires>0&&now<hit.expires&&!(options&&options.retry&&hit.failed))))return hit.promise;
  const entry={pending:true,failed:false,expires:0,promise:null};
  entry.promise=scannerAnalysis(sym,tf).then(
    v=>{const ok=!!v&&v.status!=='UNAVAILABLE';entry.pending=false;entry.failed=!ok;entry.expires=sharedAnalysisExpiry(tf,Date.now(),ok);return v;},
    e=>{entry.pending=false;entry.failed=true;entry.expires=Date.now()+60000;throw e;});
  sharedAnalyses.set(key,entry);
  return entry.promise;
}
/* ================================================================
   MARKET COMMAND CENTRE (React + TypeScript, src/command)
   Presentation and monitoring only. It reads the same price stream, engine
   scan (state.mktScan), timeframe analyses (sharedAnalysis), calendar and
   headlines as the rest of the page; it opens no feed of its own, computes
   no signal and has no order path.
   ================================================================ */
let commandCentre=null;
let commandNews={items:null,error:'',at:0,pending:null};
function commandLoadNews(){
  if(commandNews.pending)return commandNews.pending;
  if(commandNews.at&&Date.now()-commandNews.at<(commandNews.error?60000:10*60000))return Promise.resolve();
  commandNews.pending=(async()=>{
    try{
      const r=await api('/api/news/feed');
      const j=await r.json().catch(()=>({}));
      if(!r.ok)throw new Error(j.detail||j.error||('HTTP '+r.status));
      const items=Array.isArray(j.items)?j.items:[];
      state.newsItems=items;
      commandNews.items=items.filter(it=>it&&typeof it.title==='string').slice(0,20).map(it=>({title:String(it.title).slice(0,200),link:safeHref(it.link),source:String(it.source||'').slice(0,60),t:Number(it.t)>0?(Number(it.t)<1e11?Number(it.t)*1000:Number(it.t)):null}));
      commandNews.error='';
    }catch(e){ commandNews.error=String((e&&e.message)||e).slice(0,160)||'Headlines unavailable'; }
    finally{ commandNews.at=Date.now(); commandNews.pending=null; }
  })();
  return commandNews.pending;
}
function commandQuote(sym){
  /* The shared quote store: newest quote of any source, its own time, source and freshness. */
  if(!bySym[sym])return {price:null,bid:null,ask:null,at:0,source:null,sourceLabel:null,freshness:'UNAVAILABLE'};
  const q=quotes.get(sym);
  return {price:q.price,bid:q.bid,ask:q.ask,at:q.at||0,source:q.source,sourceLabel:q.sourceLabel,freshness:q.freshness};
}
function commandHosted(){ return isCloudflareReadonlyMode()||!!document.querySelector('meta[name="shelrickteck-cloud"]'); }
function commandRuntime(){
  if(document.querySelector('meta[name="shelrickteck-cloud"]'))return 'render-readonly';
  if(isCloudflareReadonlyMode())return 'cloudflare-readonly';
  return ['localhost','127.0.0.1','[::1]'].includes(location.hostname)?'local':'';
}
function commandBroker(){
  const hosted=commandHosted();
  let st=null;
  try{ st=systemStatus({hosted,transport:bridge.bridgeStatus().status,account:state.readOnlyIdentityPending?null:state.broker?.type==='mt5'?state.broker.account:null,snapshotFailed:state.mt5SnapshotFailed,market:feed.feedStatus(),lastTickAt:feed.lastTickAt()}); }catch(_e){ st=null; }
  return {hosted,transport:st?st.transport:'UNKNOWN',broker:st?st.broker:'UNKNOWN',mode:st?st.mode:null,snapshotAt:st?st.snapshotAt:null,execution:st?st.execution:'UNAVAILABLE',releaseCode:st?st.releaseCode:''};
}
async function commandProbe(path,options){
  const t0=(typeof performance!=='undefined'&&performance.now)?performance.now():Date.now();
  const ms=()=>((typeof performance!=='undefined'&&performance.now)?performance.now():Date.now())-t0;
  try{
    const signal=typeof AbortSignal!=='undefined'&&AbortSignal.timeout?AbortSignal.timeout(8000):undefined;
    const r=path==='/build.json'?await fetch(path,{cache:'no-store',...(signal?{signal}:{})}):await api(path,{timeoutMs:8000,cache:'no-store',...(options?.method?{method:options.method}:{}),...(options?.body!==undefined?{body:options.body}:{})});
    const body=await r.json().catch(()=>null);
    if(path==='/api/operating-mode/status'&&r.ok&&body?.killSwitch===true&&typeof sniperExecConfig!=='undefined'&&!sniperExecConfig.emergencyHalted)applyBrowserEmergencyStop();
    return {ok:!!r.ok,status:r.status,body,ms:ms(),error:r.ok?'':(body&&(body.detail||body.error||body.code))?String(body.detail||body.error||body.code).slice(0,120):'HTTP '+r.status};
  }catch(e){ return {ok:false,status:0,body:null,ms:ms(),error:String((e&&e.message)||e).slice(0,120)}; }
}
/* Which timeframes the Command Centre can analyse for a market on this surface. Deriv markets (and every
   market with an MT5 terminal attached): all. Stock indices without a Deriv market: D1 only — both the Worker and
   the PC server answer /api/history/candles for them from Yahoo Finance DAILY bars and refuse intraday with 422,
   so asking for H1 would only produce an error. Without tf: whether any timeframe can be analysed. */
function commandCanAnalyze(sym,tf){
  const I=bySym[sym];
  if(!I)return false;
  if(I.deriv||state.broker?.type==='mt5')return true;
  const dailyOnly=!DERIV_CODE_MAP[sym]&&!!(PROVIDER_SYMBOLS[sym]&&PROVIDER_SYMBOLS[sym].yahoo);
  return dailyOnly&&(tf===undefined||tf==='D1'||tf==='W1');
}
function ensureCommandCentre(){
  if(commandCentre)return commandCentre;
  const root=document.getElementById('commandCentreRoot');
  if(!root)return null;
  try{
    commandCentre=mountCommandCentre(root,{
      instruments:INSTR,
      quote:commandQuote,
      reading:sym=>{const r=state.mktScan[sym];return r?currentFallbackReading(r,Date.now()):null;},
      signalCell:sym=>{const I=bySym[sym];return I?signalCellFor(I):null;},
      scanState:()=>({busy:mktScanBusy,lastAt:mktScanAt,failed:!!state.mktScanFailed,lastOkAt:mktScanOkAt,lastFailAt:mktScanFailAt}),
      scanNow:force=>{ if(force&&hostedScannerInstance)hostedScannerInstance.retryBrowser(); return mktScanRefresh(force); },
      canAnalyze:commandCanAnalyze,
      analyze:sharedAnalysis,
      dailyCandles:sym=>{
        const browser=!(hostedScannerInstance&&hostedScannerInstance.browserPaused&&hostedScannerInstance.browserPaused());
        return historyCandles(sym,SA_TIMEFRAMES.D1,SA_CANDLE_COUNT,{acrossClosures:true,browser}).then(h=>({candles:Array.isArray(h&&h.candles)?h.candles:[],source:typeof h?.source==='string'&&h.source.trim()?h.source.trim().slice(0,80):'Provider candle history'}));
      },
      lease:raw=>{try{const l=createSignalLease(raw);return {expiresAt:l.expiresAtMs||null};}catch(_e){return {expiresAt:null};}},
      setupScore:sym=>{const s=marketScanner?marketScanner.scoreFor(sym):(state.scannerScores||{})[sym];return s&&Number.isFinite(Number(s.score))?Number(s.score):null;},
      calendar:()=>({entries:calendarEntries(),source:state.calSource||'',fetchedAt:Number(state.calFetched)>0?(Number(state.calFetched)<1e11?Number(state.calFetched)*1000:Number(state.calFetched)):null,error:state.calError||''}),
      loadCalendar:()=>loadCalendar(),
      news:()=>({items:commandNews.items,error:commandNews.error}),
      loadNews:commandLoadNews,
      headlineMarkets:title=>{try{return (headlineConcerns(title).markets||[]).map(s=>s==='SPX500'?'US500':String(s).replace('/',''));}catch(_e){return [];}},
      feed:()=>({status:feed.feedStatus(),detail:feedStatusDetail||'',lastTickAt:feed.lastTickAt()||0}),
      broker:commandBroker,
      probe:commandProbe,
      operatingStop:()=>triggerEmergencyStopAll('Main operating mode'),
      hosted:commandHosted,
      buildId:pageBuildId,
      expectedRuntime:commandRuntime,
      pinned:sym=>state.watchlist.some(w=>w.id===sym),
      togglePin:sym=>{
        const I=INSTRUMENT_MAP[sym]; if(!I)return;
        if(state.watchlist.some(w=>w.id===sym))state.watchlist=state.watchlist.filter(w=>w.id!==sym);
        else { state.watchlist.push({id:I.s,n:I.n,tv:I.tv,live:true}); toast('Pinned','Added to your Watchlist page — find it in the sidebar.','ok'); }
        saveWatchlist();
      },
      openSignalAnalyzer:sym=>{goto('signals');initSignalAnalyzer()?.select(sym);},
      storage:(()=>{try{return window.localStorage;}catch(_e){return null;}})(),
      now:()=>Date.now(),
      setTimeout:(fn,ms)=>setTimeout(fn,ms),
      clearTimeout:id=>clearTimeout(id)
    });
    window.addEventListener('pagehide',()=>{commandCentre?.dispose();commandCentre=null;},{once:true});
  }catch(e){
    const legacy=document.getElementById('commandLegacy'); if(legacy)legacy.hidden=false;
    const note=document.createElement('div'); note.className='empty'; note.setAttribute('role','alert');
    note.innerHTML='<b>Market Command Centre failed to start</b>'+escHtml(String(e&&e.message||e).slice(0,160));
    root.appendChild(note);
    commandCentre=null;
  }
  return commandCentre;
}
/* Paper trading (src/paper): one hub per page holds the Settings & Automation Centre config, the
   hash-chained PAPER ledger and the PAPER automation. Simulation only: it reads candle history and the
   page's price stream and has no broker, bridge-trade or order function. The Settings & Automation
   Centre (src/settingscentre) is a view onto it. The Manual Trading Centre page itself is the MT5
   broker workstation (src/manual): its account mode is the verified DEMO or REAL snapshot (or
   NO ACCOUNT / execution blocked until one is verified), never a paper simulation. */
let paperHub=null, settingsCentre=null, mt5WorkstationOpen=true;
function ensurePaperHub(){
  if(paperHub)return paperHub;
  let storage=null; try{ storage=window.localStorage; }catch(_e){ storage=null; }
  try{
    paperHub=createPaperHub({
      catalogue:INSTR,
      app:(sym,granularity,count)=>historyCandles(sym,granularity,count,{acrossClosures:true}),
      mt5:(symbol,tf,count)=>bridge.bridgeHistory(symbol,tf,count),
      mt5Ready:chartDeskMt5Ready,
      quote:sym=>{ const q=commandQuote(sym); return {price:q.price,at:q.at}; },
      feed:()=>({status:String(feed.feedStatus()||'idle'),lastTickAt:Number(feed.lastTickAt())||0}),
      storage,
      visible:()=>!document.hidden,
      now:()=>Date.now(),
      setInterval:(fn,ms)=>setInterval(fn,ms), clearInterval:id=>clearInterval(id),
      setTimeout:(fn,ms)=>setTimeout(fn,ms),
      notify:n=>notify(n.title,n.body,{kind:n.kind==='error'?'err':'',tag:'paper',source:'PAPER SIMULATION',browser:n.browser,sound:n.sound})
    });
    window.addEventListener('storage',e=>{ try{ paperHub?.onStorage(e.key); }catch(_e){} });
    window.addEventListener('pagehide',()=>{ paperHub?.stop(); },{once:true});
  }catch(e){ safeConsoleError('Paper hub failed to start',e); paperHub=null; }
  return paperHub;
}
/* Start the hub at sign-in only when paper records or paper automation already exist in this browser. */
function paperHubWanted(){
  try{
    const ls=window.localStorage;
    if(ls.getItem('shelricktech-paper-ledger-v1'))return true;
    const c=JSON.parse(ls.getItem('shelricktech-settings-centre-v1')||'null'), cfg=c&&(c.config||c);
    return !!(cfg&&((cfg.automation&&cfg.automation.enabled)||(cfg.scanner&&cfg.scanner.enabled)));
  }catch(_e){ return false; }
}
function ensureSettingsCentre(){
  if(settingsCentre)return settingsCentre;
  const root=document.getElementById('settingsCentreRoot'); const hub=ensurePaperHub();
  if(!root||!hub)return null;
  try{
    settingsCentre=mountSettingsCentre(root,{
      hub, now:()=>Date.now(),
      setTimeout:(fn,ms)=>setTimeout(fn,ms), setInterval:(fn,ms)=>setInterval(fn,ms), clearInterval:id=>clearInterval(id),
      nav:{
        manual:sym=>{ goto('trade'); const mc=ensureManualCentre(); if(mc&&sym)mc.select(String(sym).replace('/','')); },
        security:()=>goto('security'),
        connections:()=>document.querySelector('#settingsSubnav [data-set-jump="settingsConnections"]')?.click()
      }
    });
    window.addEventListener('pagehide',()=>{ settingsCentre?.dispose(); settingsCentre=null; },{once:true});
  }catch(e){
    safeConsoleError('Settings & Automation Centre failed to start',e);
    const note=document.createElement('div'); note.className='empty'; note.setAttribute('role','alert');
    note.innerHTML='<b>Settings &amp; Automation Centre failed to start</b>'+escHtml(safeText(e?.message||e).slice(0,160));
    root.appendChild(note);
    settingsCentre=null;
  }
  return settingsCentre;
}
function refreshSettingsCentre(){
  if(state.view!=='settings'){ settingsCentre?.stop(); controlCentre?.stop(); return; }
  const cc=ensureControlCentre();
  if(cc){ ensurePaperHub()?.start(); cc.start(); return; }
  const sc=ensureSettingsCentre(); if(!sc)return;
  ensurePaperHub()?.start(); sc.start();
}
/* Settings → System updates (local Windows installation; reads the automatic updater records). */
let systemUpdates=null;
function isLoopbackPage(){ return ['127.0.0.1','localhost','[::1]'].includes(location.hostname); }
function ensureSystemUpdates(){
  if(systemUpdates)return systemUpdates;
  const root=document.getElementById('systemUpdatesRoot'); if(!root)return null;
  try{
    systemUpdates=mountSystemUpdates(root,{
      request:(path,init={})=>api(path,{method:init.method||'GET',body:init.body,timeoutMs:15000}),
      hosted:()=>!isLoopbackPage(), now:()=>Date.now(), setTimeout:(fn,ms)=>setTimeout(fn,ms),
      storage:(()=>{try{return localStorage;}catch(_e){return null;}})(),
      notify:(title,body,kind)=>toast(title,body,kind)
    });
    window.addEventListener('pagehide',()=>{ systemUpdates?.dispose(); systemUpdates=null; },{once:true});
  }catch(e){
    safeConsoleError('System updates panel failed to start',e);
    const note=document.createElement('div'); note.className='empty'; note.setAttribute('role','alert');
    note.textContent='System updates panel failed to start: '+safeText(e?.message||e).slice(0,160);
    root.appendChild(note); systemUpdates=null;
  }
  return systemUpdates;
}
/* Local update checks are app-wide, not tied to Settings or the selected route.
   The scheduled mode respects the user's saved cadence and autoCheck switch.
   While any local service is running the updater only stages a verified package;
   installation remains restricted to the next safe app start. */
if(typeof window!=='undefined'&&isLoopbackPage()){
  const runScheduledLocalUpdateCheck=()=>{
    if(document.hidden)return;
    api('/api/system/updates/check',{method:'POST',body:{mode:'scheduled'},timeoutMs:15000}).catch(()=>{});
  };
  setTimeout(()=>{
    ensureSystemUpdates()?.checkNews().catch(()=>{});
    runScheduledLocalUpdateCheck();
  },15000);
  setInterval(runScheduledLocalUpdateCheck,5*60*1000);
}
/* Settings & Control Centre (src/controlcentre). The runtime starts with the page: it applies the
   appearance options, the notification policy (categories, frequency, quiet hours), the optional idle
   sign-out and the scheduled read-only health checks / settings restore points. The centre itself is
   mounted on the first visit to Settings and edits the settings in the modules that own them
   (paper scanner & strategy, AI Market Intelligence, Chart Desk). No order, broker or trade path. */
const ccStorage=(()=>{ try{ return window.localStorage; }catch(_e){ return null; } })();
const ccIntelPort=createIntelPort(ccStorage,()=>intelCentre?intelCentre.store:null,()=>Date.now());
function ccRequest(path){
  return api(path,{timeoutMs:12000}).then(async r=>{ let data=null; try{ data=await r.json(); }catch(_e){ data=null; } return {ok:!!r.ok,status:Number(r.status)||0,data}; });
}
try{
  controlRuntime=new ControlRuntime({
    storage:ccStorage, now:()=>Date.now(),
    setInterval:(fn,ms)=>setInterval(fn,ms), clearInterval:id=>clearInterval(id),
    request:ccRequest, hosted:()=>!isLoopbackPage(), doc:document,
    paperExport:()=>{ const h=ensurePaperHub(); return h?h.settings.exportJson():null; },
    paperRestore:text=>{ const h=ensurePaperHub(); return h?h.settings.restore(text):{ok:false,errors:['The paper engine is not available.']}; },
    intelRead:()=>ccIntelPort.read(), intelWrite:v=>ccIntelPort.replace(v),
    signedIn:()=>!!state.user, signOut:()=>signOut(),
    /* Every restore point and every Save: to Google Drive through the PC app, else downloaded (src/drivebackup.js). */
    offsite:createDriveBackupClient({api, hosted:()=>!isLoopbackPage(), download:ccDownload})
  });
  controlRuntime.apply();
  setNotificationPolicy(meta=>controlRuntime.policy(meta));
  window.addEventListener('error',e=>{ try{ controlRuntime.noteError(safeText(e?.message||'Script error')); }catch(_e){} });
  window.addEventListener('unhandledrejection',e=>{ try{ const r=e?.reason; controlRuntime.noteError('Unhandled promise rejection: '+safeText(r?.message||r||'unknown')); }catch(_e){} });
  window.addEventListener('beforeunload',e=>{ if(controlCentre&&controlCentre.dirty()){ e.preventDefault(); e.returnValue=''; } });
}catch(e){ safeConsoleError('Control runtime failed to start',e); controlRuntime=null; }
function ccCredentials(){
  const k=getKeys(), cloud=cloudConfig();
  return [
    {name:'Claude API key (this tab)',present:!!k.claude,where:'Tab memory only — cleared when the page closes'},
    {name:'OpenAI API key (this tab)',present:!!k.openai,where:'Tab memory only — cleared when the page closes'},
    {name:'Perplexity API key (this tab)',present:!!k.perplexity,where:'Tab memory only — cleared when the page closes'},
    {name:'Cloud sync publishable key',present:!!cloud,where:'This browser (publishable key; not a secret key)'},
    {name:'MT5 account password',present:false,where:'Never stored — typed for each verification session'},
    {name:'Server AI keys',present:!!(controlRuntime&&controlRuntime.state().facts.engines&&Object.values(controlRuntime.state().facts.engines).some(Boolean)),where:'Server environment (never sent to this page)'}
  ];
}
function ccDownload(name,text,type){
  try{ const url=URL.createObjectURL(new Blob([text],{type})); const a=document.createElement('a'); a.href=url; a.download=name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(()=>URL.revokeObjectURL(url),2000); }catch(e){ toast('Download failed',String(e&&e.message||e).slice(0,120),'err'); }
}
function ensureControlCentre(){
  if(controlCentre)return controlCentre;
  const root=document.getElementById('controlCentreRoot'); const view=document.getElementById('view-settings');
  if(!root||!view||!controlRuntime)return null;
  const hub=ensurePaperHub();
  try{
    const paper=hub?new ScStore({hub,now:()=>Date.now(),setTimeout:(fn,ms)=>setTimeout(fn,ms),setInterval:(fn,ms)=>setInterval(fn,ms),clearInterval:id=>clearInterval(id)},{draft:true}):null;
    const chart=hub?createChartPort(ccStorage,()=>chartDesk?chartDesk.store:null,()=>Date.now(),s=>!!hub.inst(s)):null;
    controlCentre=mountControlCentre(root,{
      runtime:controlRuntime, paper, intel:ccIntelPort, chart,
      now:()=>Date.now(), setInterval:(fn,ms)=>setInterval(fn,ms), clearInterval:id=>clearInterval(id), setTimeout:(fn,ms)=>setTimeout(fn,ms),
      hosted:()=>!isLoopbackPage(),
      session:()=>({signedIn:!!state.user,name:state.user||null,mode:state.mode==='live'?'Live markets · no trading':String(state.mode||'—'),broker:state.broker?.type==='mt5'?'Exness MT5 bridge (read-only verification)':state.broker?.type==='deriv'?'Deriv (read-only)':'None'}),
      sessionLog:()=>sessLog.entries(), signOut:()=>signOut(), go:v=>goto(v),
      openUpdates:()=>{ ensureSystemUpdates()?.open(); },
      browserPermission:()=>notifState(), requestPermission:()=>enableNotifications(),
      testNotify:(t,b)=>notify(t,b,{tag:'system-test',source:'SETTINGS & CONTROL CENTRE',dedupeMs:0}),
      credentials:ccCredentials, cloudStatus:()=>String(document.getElementById('cloudStatus')?.textContent||'').trim(),
      mt5Ready:chartDeskMt5Ready,
      feed:()=>({status:String(feed.feedStatus()||'idle'),lastTickAt:Number(feed.lastTickAt())||0}),
      quote:sym=>hub?hub.quote(sym):null,
      download:ccDownload,
      host:id=>/^cc:[a-z]+$/.test(id)?view.querySelector('[data-cc-host="'+id.slice(3)+'"]'):document.getElementById(id),
      park:()=>view.querySelector('.split > .grid'),
      confirm:t=>window.confirm(t),
      nav:{
        manual:sym=>{ goto('trade'); const mc=ensureManualCentre(); if(mc&&sym)mc.select(String(sym).replace('/','')); },
        security:()=>goto('security'),
        connections:()=>controlCentre?.open('marketData')
      }
    });
    view.classList.add('cc-mode');
    document.getElementById('settingsSubnav')?.addEventListener('click',e=>{ const b=e.target.closest('[data-set-jump]'); if(b&&controlCentre)controlCentre.openLegacy(b.dataset.setJump); });
    window.addEventListener('pagehide',()=>{ controlCentre?.dispose(); controlCentre=null; },{once:true});
  }catch(e){
    safeConsoleError('Settings & Control Centre failed to start; the previous settings layout is shown',e);
    view.classList.remove('cc-mode'); controlCentre=null;
  }
  return controlCentre;
}
/* The MT5 bridge workstation (src/manual) IS the Manual Trading Centre: open by default, its mode is the verified DEMO or REAL account (or NO ACCOUNT / execution blocked until one is verified). */
function toggleMt5Workstation(){
  mt5WorkstationOpen=!mt5WorkstationOpen;
  const root=document.getElementById('manualCentreRoot'), btn=document.getElementById('mt5WorkstationToggle');
  if(root)root.hidden=!mt5WorkstationOpen;
  if(btn){ btn.setAttribute('aria-expanded',String(mt5WorkstationOpen)); btn.textContent=mt5WorkstationOpen?'Hide the MT5 bridge workstation':'Show the MT5 bridge workstation (existing screen, local app)'; }
  if(!mt5WorkstationOpen&&manualCentre){ manualCentre.dispose(); manualCentre=null; }
  refreshManualCentre();
}
document.getElementById('mt5WorkstationToggle')?.addEventListener('click',toggleMt5Workstation);
/* Manual Trading Centre workstation (src/manual). Broker data and execution go through the
   local MT5 bridge only (src/bridge.js); hosted pages see it read-only with a clear notice. */
let manualCentre=null;
function ensureManualCentre(){
  if(manualCentre)return manualCentre;
  const root=document.getElementById('manualCentreRoot');
  if(!root)return null;
  try{
    manualCentre=mountManualCentre(root,manualDeps(),ensureSharedManualStore());
  }catch(e){
    safeConsoleError('Manual Trading Centre failed to start',e);
    const note=document.createElement('div'); note.className='empty'; note.setAttribute('role','alert');
    note.innerHTML='<b>Manual Trading Centre failed to start</b>'+escHtml(safeText(e?.message||e).slice(0,160))+' The classic ticket below is still available.';
    root.appendChild(note);
    manualCentre=null;
  }
  return manualCentre;
}
/* Dependencies of the app's single execution store (src/manual): the workstation and the
   Trading & Portfolio pages use the SAME store, so there is one preview → confirm path, one
   execution log and one audit trail. Its broker book is the shared Trading & Portfolio book. */
function manualDeps(){
  return {
      instruments:INSTR,
      feedQuote:commandQuote,
      canAnalyze:sym=>{const I=bySym[sym];return !!I&&(!!I.deriv||state.broker?.type==='mt5');},
      analyze:sharedAnalysis,
      dailyCandles:sym=>historyCandles(sym,SA_TIMEFRAMES.D1,SA_CANDLE_COUNT,{acrossClosures:true}).then(h=>({candles:Array.isArray(h&&h.candles)?h.candles:[],source:typeof h?.source==='string'&&h.source.trim()?h.source.trim().slice(0,80):'Provider candle history'})),
      bridge:{
        status:()=>bridge.bridgeStatus().status,
        quotes:syms=>bridge.quoteBridge(syms),
        positions:()=>bridge.bridgePositions(),
        pending:()=>bridge.bridgePendingOrders(),
        deals:days=>bridge.bridgeDealsHistory(days),
        history:(sym,tf,count)=>bridge.bridgeHistory(sym,tf,count),
        previewOrder:o=>bridge.previewBridgeOrder(o),
        placeOrder:o=>bridge.placeBridgeOrder(o),
        closeOrder:o=>bridge.closeBridgeOrder(o),
        previewPending:o=>bridge.previewBridgePendingOrder(o),
        placePending:o=>bridge.placeBridgePendingOrder(o),
        management:(stage,payload)=>bridge.localManagementCommand(stage,payload)
      },
      account:()=>state.readOnlyIdentityPending?null:(state.broker?.type==='mt5'?state.broker.account:null),
      brokerType:()=>state.broker?.type||null,
      capability:()=>localManualCapability(),
      localApp:()=>isLocalAppOrigin(),
      hosted:()=>isCloudflareReadonlyMode(),
      snapshotFailed:()=>!!state.mt5SnapshotFailed,
      refreshAccount:()=>refreshMt5Snapshot(false),
      audit:(action,detail)=>{ if(typeof recordPlatformAudit==='function')recordPlatformAudit('MANUAL_TRADING',action,detail); },
      notify:(title,body,kind)=>toast(title,body,kind),
      openConnections:()=>goto('settings'),
      storage:(()=>{try{return window.localStorage;}catch(_e){return null;}})(),
      now:()=>Date.now(),
      setInterval:(fn,ms)=>setInterval(fn,ms),
      clearInterval:id=>clearInterval(id),
      setTimeout:(fn,ms)=>setTimeout(fn,ms),
      book:ensurePortfolioBook()||undefined
  };
}
/* Sniper Entry desk (src/sniperdesk): discovery, house decision S1 and execution on the existing
   services — the Exness automation (origin 'sniper'; DEMO, and REAL after its own typed phrase
   "ENABLE SNIPER REAL AUTO", owner 18 Dec) and the single execution store (preview → explicit confirm). */
let sniperDesk=null;
function brokerAnalysis(name,tf){
  return bridge.bridgeHistory(name,tf,300).then(h=>{
    if(!h||h.type==='error'||!Array.isArray(h.candles))return {status:'UNAVAILABLE',detail:String((h&&h.message)||'No broker candles.').slice(0,160)};
    return buildAnalysis({symbol:name,timeframe:tf,history:{candles:h.candles,source:'Exness MT5 local candles'},analyze:analyzeTimeframe,nowMs:Date.now()});
  });
}
/* Sniper Entry multi-market scanner (owner correction 21 Dec 2026): selected timeframe drives the analysis
   (src/sniperdesk/decision.ts on sharedAnalysis), several markets in parallel, DEMO orders only through the shared
   execution store (fresh preview + explicit confirmation per order). */
let sniperScanner=null, sniperCommand=null;
let sccStartTimer=null; /* pending dashboard auto-start of the Sniper Command Centre scanner */
function ensureSniperCommand(){
  if(sniperCommand)return sniperCommand;
  const root=document.getElementById('sniperCommandRoot'); if(!root)return null;
  let storage=null; try{storage=window.localStorage;}catch(_e){}
  try{
    sniperCommand=mountSniperCommand(root,{
      markets:commandMarkets(INSTR), analyze:(symbol,tf)=>sharedAnalysis(symbol,tf), quote:commandQuote,
      brokerQuotes:symbols=>isLocalAppOrigin()&&!isCloudflareReadonlyMode()&&bridge.bridgeStatus().status==='connected'?bridge.quoteBridge(symbols):Promise.resolve({quotes:[]}),
      hub:ensurePaperHub, account:()=>{
        const b=bridge.bridgeStatus(), p=accountPresentation(b), verified=p.connection.startsWith('VERIFIED');
        const account=verified&&state.broker?.type==='mt5'?state.broker.account:null;
        return {mode:verified&&['DEMO','REAL'].includes(p.mode)?p.mode:null,identity:verified?p.identity:null,connection:p.connection,verifiedAt:verified?p.verifiedAt:null,source:verified?'Exness MT5 · read-only':isCloudflareReadonlyMode()?'Hosted surface · broker unavailable':'No verified broker account',balance:account&&Number.isFinite(account.balance)?account.balance:null,equity:account&&Number.isFinite(account.equity)?account.equity:null,currency:verified?p.currency:null};
      },
      request:(path,options={})=>api(path,options), hosted:()=>isCloudflareReadonlyMode(), storage,
      now:()=>Date.now(), setInterval:(fn,ms)=>setInterval(fn,ms), clearInterval:id=>clearInterval(id),
      setTimeout:(fn,ms)=>setTimeout(fn,ms), clearTimeout:id=>clearTimeout(id),
      notify:(text,kind)=>{if(text)notify('Sniper Command Centre',text,{kind:kind==='bad'?'err':kind==='warn'?'warn':'ok',tag:'sniper-command'});}
    });
    window.addEventListener('pagehide',()=>{sniperCommand?.dispose();sniperCommand=null;},{once:true});
  }catch(e){safeConsoleError('Sniper Command Centre failed to start',e);root.textContent='The Sniper Command Centre could not start. No financial order can be sent.';sniperCommand=null;}
  return sniperCommand;
}
function ensureSniperScanner(){
  if(sniperScanner)return sniperScanner;
  const root=document.getElementById('sniperScanRoot');
  if(!root)return null;
  try{
    sniperScanner=mountSniperScanner(root,{
      analyze:(sym,tf)=>sharedAnalysis(sym,tf),
      quotes:syms=>bridge.quoteBridge(syms),
      manual:ensureSharedManualStore(),
      localApp:()=>isLocalAppOrigin()&&!isCloudflareReadonlyMode(),
      hosted:()=>isCloudflareReadonlyMode(),
      audit:(action,detail)=>{ if(typeof recordPlatformAudit==='function')recordPlatformAudit('SNIPER_SCAN',action,detail); },
      storage:(()=>{try{return window.localStorage;}catch(_e){return null;}})(),
      now:()=>Date.now(),
      onSize:display=>sniperDashboardController?.size(display),
      stopped:()=>Boolean(sniperExecConfig.emergencyHalted),
      /* Alerts share the live terminal's dedupe keys and sound/desktop preferences so one event
         is never delivered twice to the browser notification centre. */
      onAlerts:events=>{
        let sound=true,desktop=false;
        try{const v=JSON.parse(localStorage.getItem('sniperLiveAlerts.v1')||'null');if(v&&typeof v==='object'){sound=v.sound!==false;desktop=v.desktop===true;}}catch(_e){}
        for(const e of events)notify('Sniper · '+e.kind.replace(/_/g,' '),e.message.slice(0,180),
          {tag:'sniper-live',kind:e.kind==='INVALIDATED'||e.kind==='EXPIRED'||e.kind.includes('FAIL')||e.kind==='CONNECTION_LOST'?'err':e.kind==='NEW_SELL'?'sell':'buy',
           dedupeKey:'sniper-live|'+e.key,generatedAtMs:e.at,sound,browser:desktop,symbol:e.display,direction:e.direction,source:'sniper-desk',
           status:e.kind==='INVALIDATED'||e.kind==='EXPIRED'?e.kind:'ACTIVE'});
      },
      onExecutionRejection:(display,detail)=>notify('Sniper · EXECUTION REJECTION',display+' · '+detail.slice(0,160),
        {tag:'sniper-live',kind:'err',dedupeKey:'sniper-live|ORDER|REJECT|'+display+'|'+detail.slice(0,60),symbol:display,source:'sniper-desk'})
    });
    window.addEventListener('pagehide',()=>{sniperScanner?.dispose();sniperScanner=null;},{once:true});
  }catch(e){
    safeConsoleError('Sniper scanner failed to start',e);
    root.textContent='The Sniper Entry scanner could not start. No order can be sent from it; the desk below is unaffected.';
    sniperScanner=null;
  }
  return sniperScanner;
}
function ensureSniperDesk(){
  if(sniperDesk)return sniperDesk;
  const root=document.getElementById('sniperDeskRoot');
  if(!root)return null;
  try{
    sniperDesk=mountSniperDesk(root,{
      instruments:INSTR,
      localApp:()=>isLocalAppOrigin()&&!isCloudflareReadonlyMode(),
      hosted:()=>isCloudflareReadonlyMode(),
      bridgeStatus:()=>bridge.bridgeStatus().status,
      brokerType:()=>state.broker?.type||null,
      account:()=>state.readOnlyIdentityPending?null:(state.broker?.type==='mt5'?state.broker.account:null),
      refreshAccount:()=>refreshMt5Snapshot(false),
      quotes:syms=>bridge.quoteBridge(syms),
      search:q=>bridge.searchBridge(q),
      symbols:()=>bridge.bridgeSymbols(),
      houseReading:sym=>exnessSignalFor(bySym[sym]||{s:sym}),
      analyze:(sym,tf)=>sharedAnalysis(sym,tf),
      analyzeBroker:brokerAnalysis,
      autotrade:(stage,payload)=>bridge.autotradeCommand(stage,payload),
      feeConfig:payload=>bridge.feeConfigCommand(payload),
      manual:ensureSharedManualStore(),
      openTicket:()=>goto('trade'),
      prompt:text=>window.prompt(text),
      confirm:text=>window.confirm(text),
      audit:(action,detail)=>{ if(typeof recordPlatformAudit==='function')recordPlatformAudit('SNIPER_DESK',action,detail); },
      storage:(()=>{try{return window.localStorage;}catch(_e){return null;}})(),
      now:()=>Date.now(),
      setInterval:(fn,ms)=>setInterval(fn,ms),
      clearInterval:id=>clearInterval(id)
    });
    window.addEventListener('pagehide',()=>{sniperDesk?.dispose();sniperDesk=null;},{once:true});
  }catch(e){
    safeConsoleError('Sniper desk failed to start',e);
    root.textContent='The Sniper desk could not start. No order can be sent from it; the analysis dashboard below is unaffected.';
    sniperDesk=null;
  }
  return sniperDesk;
}
/* Market-execution panel (owner request 18 Dec 2026): one "Market execution" button in the header of
   approved analysis views. It opens src/execpanel — direction BUY / SELL / WAIT from the house engine, SL/TP
   filled from the analysis, risk-sized editable lots — and executes only through the shared execution
   store (fresh preview → explicit per-order confirmation, PC-local app only). Signal Analyzer is explicitly
   read-only and never opens this panel. Pro Scalper, Calculator Lab and Backtesting stay simulation-only. */
function ensureExecPanel(){
  if(execPanel)return execPanel;
  try{
    execPanel=mountExecPanel(document,{
      manual:ensureSharedManualStore(),
      houseReading:sym=>exnessSignalFor(bySym[sym]||{s:sym}),
      analyze:(sym,tf)=>sharedAnalysis(sym,tf),
      localApp:()=>isLocalAppOrigin()&&!isCloudflareReadonlyMode(),
      hosted:()=>isCloudflareReadonlyMode(),
      audit:(action,detail)=>{ if(typeof recordPlatformAudit==='function')recordPlatformAudit('EXEC_PANEL',action,detail); },
      now:()=>Date.now(),
      storage:(()=>{try{return window.localStorage;}catch(_e){return null;}})()
    });
    window.addEventListener('pagehide',()=>{execPanel?.dispose();execPanel=null;},{once:true});
  }catch(e){ safeConsoleError('Market execution panel failed to start; no order can be sent from it',e); execPanel=null; }
  return execPanel;
}
/* Owner-set risk limits (owner decision 18 Dec 2026): risk per trade 0.1-5 %, daily loss stop 1-80 %, one
   setting for manual / Market-execution orders, REAL automation and Sniper AUTO. The bridge
   (bridge/ownerlimits.py) validates, needs the typed phrase to raise and journals every change; this card
   shows its answer only. Changes are PC-local; the Cloudflare viewer never asks the bridge. */
let riskLimitsPanel=null;
function syncRiskLimits(view){
  if(view!=='settings')return;
  const root=document.getElementById('ownerRiskLimitsCard'); if(!root)return;
  if(!riskLimitsPanel){
    try{
      riskLimitsPanel=mountRiskLimitsPanel(root,{
        command:payload=>isCloudflareReadonlyMode()?Promise.reject(new Error('risk limits live in the PC app bridge (http://127.0.0.1:8788/app)')):bridge.riskLimitsCommand(payload),
        isLocalApp:()=>isLocalAppOrigin()&&!isCloudflareReadonlyMode(),
        prompt:text=>window.prompt(text),
        confirm:text=>window.confirm(text),
        audit:(action,detail)=>{ if(typeof recordPlatformAudit==='function')recordPlatformAudit('RISK_LIMITS',action,detail); }
      });
    }catch(e){ safeConsoleError('Risk limits card failed to start',e); root.textContent='Risk limits are UNVERIFIED here; the bridge still enforces them.'; return; }
  }
  void riskLimitsPanel.refresh();
}
function execContextSymbol(view){ return view==='gold'?'XAU/USD':(state.chart&&state.chart.sym)||null; }
function syncExecButton(view){
  const b=document.getElementById('topExecBtn');
  if(b){
    b.hidden=!EXEC_PANEL_VIEWS.has(view);
    b.textContent=view==='overview'?'Market execution status':'Market execution';
    b.setAttribute('aria-label',view==='overview'?'Open market execution status':'Open market execution');
    b.title=view==='overview'?'Read-only market execution status and system integrity':'Market execution: direction, lot size, Buy / Sell with SL and TP from the analysis';
    if(view==='overview')b.setAttribute('aria-controls','mccHealth');else b.removeAttribute('aria-controls');
  }
  if(!EXEC_PANEL_VIEWS.has(view)&&execPanel&&execPanel.isOpen())execPanel.close();
  if(view==='overview'&&execPanel&&execPanel.isOpen())execPanel.close();
}
document.getElementById('topExecBtn')?.addEventListener('click',()=>{
  const view=state.view;
  if(!EXEC_PANEL_VIEWS.has(view))return;
  if(view==='overview'){
    ensureCommandCentre();
    const panel=document.getElementById('mccHealth');
    if(panel){panel.scrollIntoView?.({behavior:'smooth',block:'start'});panel.focus?.({preventScroll:true});}
    return;
  }
  ensureExecPanel()?.open(execContextSymbol(view),(VIEW_META[view]||[view])[0]);
});
/* Sniper Entry workspace (23 Nov 2026 redesign): one page, six tabs. The shell only toggles static panels and shows a
   status strip from the scanner's own summary; the dashboard, scanner and desk keep running unchanged underneath. */
function syncSniperDesk(view){
  if(view==='automation'){
    const command=ensureSniperCommand();
    if(command){ command.start(); return; }
    /* Fail closed: the redesigned Command Centre replaces the legacy broker desk/scanner
       on this page. Never fall back to exposing manual/AUTO broker controls here. */
    if(sniperDesk)sniperDesk.hide(); if(sniperScanner)sniperScanner.hide();
    const root=document.getElementById('sniperCommandRoot');
    if(root&&!root.textContent.trim())root.textContent='The Sniper Command Centre could not start. No order can be sent from this page.';
  } else { if(sniperDesk)sniperDesk.hide(); if(sniperScanner)sniperScanner.hide(); }
}
function ensureSharedManualStore(){
  if(sharedManualStore)return sharedManualStore;
  try{ sharedManualStore=createManualStore(manualDeps()); }
  catch(e){ safeConsoleError('Execution store failed to start; management actions stay unavailable',e); sharedManualStore=null; }
  return sharedManualStore;
}
/* The shared broker book: one account service, one broker sync (refreshMt5Snapshot), one set of
   repositories, one risk and one analytics engine, keyed by the verified account identity. */
function ensurePortfolioBook(){
  if(portfolioBook)return portfolioBook;
  try{
    portfolioBook=createPortfolioStore({
      identity:()=>getActiveBrokerIdentity(),
      account:()=>state.readOnlyIdentityPending?null:(state.broker?.type==='mt5'?state.broker.account:null),
      bridgeStatus:()=>bridge.bridgeStatus().status,
      hosted:()=>isCloudflareReadonlyMode(),
      localApp:()=>isLocalAppOrigin(),
      capability:()=>localManualCapability(),
      snapshotFailed:()=>!!state.mt5SnapshotFailed,
      syncBroker:()=>refreshMt5Snapshot(false),
      deals:days=>bridge.bridgeDealsHistory(days),
      ordersHistory:days=>bridge.bridgeOrdersHistory(days),
      quotes:syms=>bridge.quoteBridge(syms),
      integrations:()=>portfolioIntegrations(),
      now:()=>Date.now(),
      setInterval:(fn,ms)=>setInterval(fn,ms),
      clearInterval:id=>clearInterval(id)
    });
  }catch(e){ safeConsoleError('Trading & Portfolio book failed to start',e); portfolioBook=null; }
  return portfolioBook;
}
/* Every broker integration with its real state (Account Management). Nothing is combined. */
function portfolioIntegrations(){
  const id=getActiveBrokerIdentity(), bs=bridge.bridgeStatus().status, hosted=isCloudflareReadonlyMode();
  const env=id&&id.environment?String(id.environment).toUpperCase():'';
  const mt5=id&&id.connected&&id.broker==='mt5', deriv=id&&id.connected&&id.broker==='deriv';
  return [
    {id:'mt5',label:'Exness MT5 (PC-local bridge)',
      status:hosted?'PC-LOCAL ONLY':mt5?'VERIFIED · '+env:bs==='connected'?'BRIDGE CONNECTED · ACCOUNT NOT VERIFIED':'NOT CONNECTED',
      tone:hosted?'mute':mt5?'good':bs==='connected'?'warn':'mute',
      detail:hosted?'Positions, orders and deals are read only by the PC-local app next to MetaTrader 5.':mt5?'Account '+id.accountId+' · positions, orders and deals in this centre come from this account only.':'Connect in Settings → Connections (PC-local app).'},
    {id:'deriv',label:'Deriv',status:deriv?'READ-ONLY · '+env:'NOT CONNECTED',tone:deriv?'warn':'mute',
      detail:'Account facts only; all Deriv financial transactions are disabled. Deriv figures are never added to MT5 figures.'},
    {id:'paper',label:'Paper trading (simulation)',status:'SEPARATE',tone:'mute',
      detail:'Simulated (PAPER) records stay in the paper module and never enter these figures or real balances.'}
  ];
}
const PORTFOLIO_VIEWS=new Set(['portfolio','positions','pending','history','risk','analytics','accounts']);
function ensurePortfolioCentre(){
  if(portfolioCentre)return portfolioCentre;
  const book=ensurePortfolioBook(); if(!book)return null;
  try{
    portfolioCentre=mountPortfolio(document,book,ensureSharedManualStore(),{
      goto:v=>goto(v),
      openConnections:()=>goto('settings'),
      netTarget:{
        enabled:()=>{ try{ return !!sniperExecConfig; }catch(_e){ return false; } },
        get:key=>{ if(!sniperExecConfig)return null; const v=sniperExecConfig.perPositionTargets?.[key]??sniperExecConfig.netProfitTargetUsd; return Number.isFinite(Number(v))?Number(v):null; },
        set:(key,value)=>{
          const val=Math.max(0.25,Number(value)||sniperExecConfig.netProfitTargetUsd);
          sniperExecConfig.perPositionTargets=sniperExecConfig.perPositionTargets||{};
          sniperExecConfig.perPositionTargets[key]=val;
          saveSniperExecConfig();
          recordPlatformAudit('POSITION_PROFIT_TARGET','OVERRIDE_NET_TARGET',{position:key,targetUsd:val});
          void runDynamicProfitTargetWatcher().catch(()=>{});
          toast('Position net target updated',key+' will auto-close at +$'+val.toFixed(2)+' net profit when Auto-Close is enabled.','ok');
        }
      }
    });
    window.addEventListener('pagehide',()=>{ portfolioCentre?.dispose(); portfolioCentre=null; },{once:true});
  }catch(e){
    safeConsoleError('Trading & Portfolio failed to start; the classic panels stay available',e);
    portfolioCentre=null;
    document.querySelectorAll('details[data-pf-legacy]').forEach(d=>{ d.open=true; });
  }
  return portfolioCentre;
}
function syncPortfolio(view){
  if(PORTFOLIO_VIEWS.has(view)){ const pc=ensurePortfolioCentre(); if(pc)pc.start(); }
  else if(portfolioCentre)portfolioCentre.stop();
}
function refreshManualCentre(){
  /* The Manual Trading Centre is the MT5 broker workstation: DEMO or REAL from the verified
     account snapshot (NO ACCOUNT / execution blocked until one is verified). No paper simulation
     is mounted on this page. */
  if(!mt5WorkstationOpen)return manualCentre;
  const mc=ensureManualCentre(); if(!mc)return null;
  if(state.view==='trade'&&enteredWorkspace)mc.start(); else mc.stop();
  mc.refresh();
  return mc;
}
/* Exness MT5 automatic trading (owner-authorised; runs in the local bridge, bridge/autotrader.py).
   The panel shows the bridge-reported state and journal and sends ON / OFF / STOP only. */
let autoTradePanel=null,autoTradeOpen=false;
function toggleAutoTrade(){
  autoTradeOpen=!autoTradeOpen;
  const root=document.getElementById('autoTradeRoot'),btn=document.getElementById('autoTradeToggle');
  if(!root)return;
  root.hidden=!autoTradeOpen;
  if(btn){btn.setAttribute('aria-expanded',String(autoTradeOpen));btn.textContent=autoTradeOpen?'Hide Exness MT5 automatic trading':'Show Exness MT5 automatic trading (local app, live broker)';}
  if(autoTradeOpen){
    if(!autoTradePanel){
      try{
        autoTradePanel=mountAutoTradePanel(root,{
          command:(stage,payload)=>bridge.autotradeCommand(stage,payload),
          stop:()=>triggerEmergencyStopAll('Exness automatic trading panel'),
          isLocalApp:()=>isLocalAppOrigin()&&!isCloudflareReadonlyMode(),
          connected:()=>bridge.bridgeStatus().account||null,
          confirm:text=>window.confirm(text)
        });
      }catch(e){safeConsoleError('Automation panel failed to start',e);root.textContent='The automation panel could not start; automation state is UNVERIFIED here. Use MT5 directly.';return;}
    }
    autoTradePanel.start();
  }else if(autoTradePanel){autoTradePanel.stop();}
}
document.getElementById('autoTradeToggle')?.addEventListener('click',toggleAutoTrade);
/* System Health (#/health): the Command Centre's own health facts in full, from the same store. */
/* Multi-provider market data coverage (System Health) and canonical signals (Signal Analyzer): read-only panels
   over /api/market/* and /api/signals (src/marketcoverage, src/services). Mounted once, on first view. */
let coveragePanel=null, canonicalSignalsPanel=null;
function ensureMarketDataPanels(view){
  try{
    if(view==='health'&&!coveragePanel){const root=document.getElementById('marketDataCoverageRoot');if(root)coveragePanel=mountCoveragePanel(root);}
    if(view==='signals'&&!canonicalSignalsPanel){const root=document.getElementById('canonicalSignalsRoot');if(root)canonicalSignalsPanel=mountSignalsPanel(root);}
  }catch(e){safeConsoleError('Market data panel failed to start',e);}
}
function renderSystemHealth(){
  ensureMarketDataPanels('health');
  const cc=ensureCommandCentre(), root=document.getElementById('systemHealthRoot'); if(!cc||!root)return;
  cc.mountHealth(root);
  void platformWorkspace?.refresh();
  refreshCommandCentre();
}
/* Analysis History (#/records): the analysis records of this device in one read-only list (src/analysishistory). */
let analysisHistory=null, platformWorkspace=null;
/** Build identity stamped into this page by the build; null on an unstamped development page. */
function pageBuildId(){ const id=pageBuildMeta(document); return id&&id!=='dev'?id:null; }
function renderAnalysisHistory(){
  const root=document.getElementById('analysisHistoryRoot'); if(!root)return;
  if(!analysisHistory){
    let storage=null; try{ storage=window.localStorage; }catch(_e){ storage=null; }
    analysisHistory=mountAnalysisHistory(root,{
      storage, now:()=>Date.now(), signalRows:historyRows,
      service:async()=>{
        if(isCloudflareReadonlyMode())return null;
        const r=await api('/api/sniper/signals/history?limit=100',{timeoutMs:8000});
        if(r.status===404)return null;
        const j=r.ok?await r.json():null;
        if(!j||!Array.isArray(j.signals))throw new Error('HTTP '+r.status);
        return j.signals;
      },
      download:(name,text)=>ccDownload(name,text,'text/csv;charset=utf-8')
    });
    window.addEventListener('pagehide',()=>{ analysisHistory?.dispose(); analysisHistory=null; },{once:true});
  }
  void analysisHistory.refresh();
}
function refreshCommandCentre(){
  const cc=ensureCommandCentre(); if(!cc)return;
  if((state.view==='overview'||state.view==='health')&&enteredWorkspace)cc.start(); else cc.stop();
  cc.refresh();
}
/* ================================================================
   WATCHLIST TERMINAL (React + TypeScript, src/watch)
   Monitoring and discovery only. It reads the same price stream (bySym),
   engine scan (state.mktScan), shared timeframe analyses (sharedAnalysis)
   and, on the PC, the MT5 bridge's own quotes; it has no order path.
   Favourites is the same list as the old pins (state.watchlist), which the
   Command Centre star and the Scanner pin keep writing.
   ================================================================ */
/* Sniper Watch (src/sniperwatch + bridge/watch.html): whole-market scan above the Watchlist, PC app only.
   DEMO is a paper account on the local server; REAL uses the shared execution store and its MT5 review. */
let sniperHost=null;
function ensureSniperHost(){
  if(sniperHost||!isLocalAppOrigin()||isCloudflareReadonlyMode())return sniperHost;
  const view=document.getElementById('view-watch');
  if(!view)return null;
  try{
    const json=async(path,opts)=>{ const r=await api(path,{timeoutMs:15000,...opts}); return {ok:!!r.ok,body:await r.json().catch(()=>({}))}; };
    sniperHost=mountSniperHost(view,{
      store:ensureSharedManualStore,
      markets:MANUAL_MARKETS,
      report:async body=>{ const r=await json('/api/execute/result',{method:'POST',body}); return {ok:r.ok,detail:r.body&&r.body.detail}; },
      status:async()=>{ const r=await json('/api/execute/status'); return r.ok?r.body:null; },
      quote:async name=>{
        const r=await bridge.quoteBridge([name]), q=r&&Array.isArray(r.quotes)?r.quotes[0]:null;
        return q&&q.bid>0&&q.ask>0?{bid:q.bid,ask:q.ask}:null; /* the bridge itself refuses an order on a quote older than 60 s */
      },
      now:()=>Date.now(),
      openConnections:()=>goto('settings')
    });
    window.addEventListener('pagehide',()=>{sniperHost?.dispose();sniperHost=null;},{once:true});
  }catch(e){ safeConsoleError('Sniper Entry dashboard failed to start; the Watchlist stays available',e); sniperHost=null; }
  return sniperHost;
}
let watchCentre=null;
let watchWa={configured:false,hint:'Checking the local server…',at:0,pending:false};
function watchWaRefresh(){
  if(watchWa.pending||isCloudflareReadonlyMode())return;
  if(watchWa.at&&Date.now()-watchWa.at<10*60000)return;
  watchWa.pending=true;
  waServerStatus().then(s=>{watchWa={configured:!!(s&&s.configured),hint:String((s&&s.hint)||'').slice(0,160),at:Date.now(),pending:false};}).catch(()=>{watchWa={configured:false,hint:'Local server not reachable.',at:Date.now(),pending:false};});
}
function watchTarget(t){ return t&&t.symbol&&bySym[t.symbol]?t.symbol:null; }
function ensureWatchlistCentre(){
  if(watchCentre)return watchCentre;
  const root=document.getElementById('watchlistRoot');
  if(!root)return null;
  try{
    watchWaRefresh();
    watchCentre=mountWatchlist(root,{
      instruments:INSTR,
      quote:commandQuote,
      reading:sym=>{const r=state.mktScan[sym];return r?currentFallbackReading(r,Date.now()):null;},
      signalCell:sym=>{const I=bySym[sym];return I?signalCellFor(I):null;},
      scanState:()=>({busy:mktScanBusy,lastAt:mktScanAt,failed:!!state.mktScanFailed,lastOkAt:mktScanOkAt,lastFailAt:mktScanFailAt}),
      canAnalyze:sym=>{const I=bySym[sym];return !!I&&(!!I.deriv||state.broker?.type==='mt5');},
      analyze:sharedAnalysis,
      dailyCandles:sym=>historyCandles(sym,SA_TIMEFRAMES.D1,SA_CANDLE_COUNT,{acrossClosures:true}).then(h=>({candles:Array.isArray(h&&h.candles)?h.candles:[],source:typeof h?.source==='string'&&h.source.trim()?h.source.trim().slice(0,80):'Provider candle history'})),
      feed:()=>({status:feed.feedStatus(),detail:feedStatusDetail||'',lastTickAt:feed.lastTickAt()||0}),
      brokerConnected:()=>!isCloudflareReadonlyMode()&&bridge.bridgeStatus().status==='CONNECTED'&&state.broker?.type==='mt5'&&!state.readOnlyIdentityPending,
      brokerLabel:()=>{const a=state.broker?.type==='mt5'?state.broker.account:null;return a?('MT5 '+(a.server||'')+(a.login?' · '+String(a.login).slice(-4).padStart(String(a.login).length,'•'):'')).trim():'MT5 bridge';},
      brokerQuotes:names=>bridge.quoteBridge(names),
      brokerSearch:q=>bridge.searchBridge(q),
      hosted:()=>isCloudflareReadonlyMode(),
      legacyPins:()=>state.watchlist.map(w=>String(w.id)),
      legacyRaw:()=>state.watchlist,
      legacyTvOnly:()=>state.watchlist.filter(w=>!INSTRUMENT_MAP[w.id]).map(w=>String(w.id)),
      setLegacyPins:ids=>{
        const byId=new Map(state.watchlist.map(w=>[w.id,w]));
        state.watchlist=ids.map(id=>byId.get(id)||(INSTRUMENT_MAP[id]?{id:INSTRUMENT_MAP[id].s,n:INSTRUMENT_MAP[id].n,tv:INSTRUMENT_MAP[id].tv,live:true}:null)).filter(Boolean);
        saveWatchlist();
      },
      notify:(title,body,o)=>{
        notify(title,body,{tag:'watch-alert-'+o.symbol,kind:o.kind,dedupeKey:o.dedupeKey,dedupeMs:24*3600000,symbol:o.symbol,source:'Watchlist',sound:o.sound,browser:o.browser});
      },
      notifyExternal:async(title,body)=>{
        if(isCloudflareReadonlyMode())return {ok:false,detail:'WhatsApp is sent by the local server only.'};
        try{ const r=await api('/api/wa/push',{method:'POST',body:{text:title+'\n'+body}}); const j=await r.json().catch(()=>({})); return r.ok?{ok:true,detail:'WhatsApp message sent.'}:{ok:false,detail:'WhatsApp not sent: '+String(j.detail||j.hint||j.error||('HTTP '+r.status)).slice(0,140)}; }
        catch(e){ return {ok:false,detail:'WhatsApp not sent: local server not reachable.'}; }
      },
      externalStatus:()=>{ watchWaRefresh(); return isCloudflareReadonlyMode()?{available:false,detail:'local server only (not on the hosted site)'}:watchWa.configured?{available:true,detail:'configured on the local server'}:{available:false,detail:watchWa.hint||'not configured on the local server'}; },
      logAlert:(title,body)=>{ try{ if(cloudAuthStatus().signedIn)void saveAlert('watchlist',title,body); }catch(_e){} },
      browserPermission:()=>notifState(),
      requestBrowserPermission:()=>enableNotifications(),
      cloud:{
        status:()=>{const c=cloudConfig();const a=cloudAuthStatus();return {configured:!!c,signedIn:!!(c&&a.signedIn),email:a.email||''};},
        get:()=>cloudGetDoc('watchlist_state'),
        put:doc=>cloudPutDoc('watchlist_state',doc)
      },
      nav:{
        chart:t=>{
          const sym=watchTarget(t);
          if(sym&&openChartDesk(sym))return;
          if(sym){ setChartSymbol(sym); goto('trade'); return; }
          toast('No chart','No chart source is mapped for '+t.display+'.','warn');
        },
        scanner:t=>{ const sym=watchTarget(t); goto('markets'); const sc=ensureMarketScanner(); if(sc&&sym)sc.select(sym); },
        signals:t=>{ const sym=watchTarget(t); goto('signals'); if(sym)initSignalAnalyzer()?.select(sym); },
        analysis:t=>{
          const sym=watchTarget(t);
          if(sym&&DERIV_CODE_MAP[sym]){ goto('state'); if(marketStateCentreMode()==='centre'){ const mc=ensureMarketStateCentre(); if(mc&&mc.setSymbol(sym))return; } const sel=$('#msSym'); if(sel&&sel.value!==sym&&[...sel.options].some(o=>o.value===sym)){ sel.value=sym; sel.dispatchEvent(new Event('change')); } return; } /* through the view's own selector: the Market State block stays self-contained */
          goto('signals'); if(sym)initSignalAnalyzer()?.select(sym);
          toast('Signal Analyzer','The Market State view reads Deriv candles only; '+t.display+' opens in the Signal Analyzer.','info');
        },
        /* Prepare only: the Manual Trading Centre opens with the instrument selected. Nothing is sent. */
        manual:t=>{ const sym=watchTarget(t); if(!sym)return; setChartSymbol(sym); goto('trade'); const mc=ensureManualCentre(); if(mc)mc.select(sym.replace('/','')); },
        sniper:t=>{ const sym=watchTarget(t); goto('sniper'); if(sym){ sniperSelectedSymbol=sym; try{ renderSniperSelectedDetail(); }catch(_e){} } },
        gold:()=>goto('gold'),
        command:()=>goto('overview'),
        portfolio:()=>goto('portfolio')
      },
      isSniperWatched:sym=>sniperWatchSymbols.has(sym),
      storage:(()=>{try{return window.localStorage;}catch(_e){return null;}})(),
      subscribeStorage:fn=>{const h=e=>fn(e.key);window.addEventListener('storage',h);return ()=>window.removeEventListener('storage',h);},
      now:()=>Date.now(),
      setTimeout:(fn,ms)=>setTimeout(fn,ms),
      clearTimeout:id=>clearTimeout(id),
      random:()=>Math.random()
    });
    window.addEventListener('pagehide',()=>{watchCentre?.dispose();watchCentre=null;},{once:true});
  }catch(e){
    safeConsoleError('Watchlist failed to start',e);
    const legacy=document.getElementById('watchLegacy'); if(legacy)legacy.hidden=false;
    const note=document.createElement('div'); note.className='empty'; note.setAttribute('role','alert');
    note.innerHTML='<b>Watchlist terminal failed to start</b>'+escHtml(safeText(e?.message||e).slice(0,160))+' The previous Watchlist below is still available.';
    root.appendChild(note);
    watchCentre=null;
  }
  return watchCentre;
}
function refreshWatchCentre(){
  if(state.view==='watch')ensureSniperHost()?.show(); else sniperHost?.hide();
  const wc=ensureWatchlistCentre(); if(!wc)return null;
  if(state.view==='watch')wc.start(); else wc.stop();
  return wc;
}
/* Alerts keep running on the page's tick when the Watchlist is not on screen: the terminal is mounted at the first tick when active alerts exist. */
const watchAlertsStored=(()=>{try{const d=JSON.parse(window.localStorage.getItem('shelricktech-watchlist-v2')||'null');return !!(d&&Array.isArray(d.alerts)&&d.alerts.some(a=>a&&a.active!==false));}catch(_e){return false;}})();
function watchTick(){
  if(chartDesk)chartDesk.onTick();
  if(watchCentre){ watchCentre.onTick(); return; }
  if(watchAlertsStored){ const wc=ensureWatchlistCentre(); if(wc){ wc.stop(); wc.onTick(); } }
}
/* ================================================================
   News & Economic Intelligence (src/news, React). Reads the central
   server service (/api/news/intel/*: provider adapters, cache, retry,
   health). Informational only: it has no order path. The shared calendar
   (calendarEntries) that the Command Centre, Scanner, Signal Analyzer and
   Sniper read is unchanged; this module links to them and shows their
   stand-aside warnings.
   ================================================================ */
let newsIntel=null;
function ensureNewsIntel(){
  if(newsIntel)return newsIntel;
  const root=document.getElementById('newsIntelRoot');
  if(!root)return null;
  try{
    newsIntel=mountNewsIntel(root,{
      request:(path,signal)=>api(path,{signal}),
      notify:(title,body,o)=>notify(title,body,{tag:'news-intel-'+o.dedupeKey,kind:o.kind,dedupeKey:o.dedupeKey,dedupeMs:24*3600000,source:'News',browser:o.browser}),
      browserPermission:()=>notifState(),
      requestBrowserPermission:()=>enableNotifications(),
      nav:(target,sym)=>{
        if(target==='command'){ goto('overview'); return true; }
        if(!sym||!bySym[sym])return false;
        if(target==='chart'){ if(openChartDesk(sym)){ /* opened in the Chart Desk */ } else { setChartSymbol(sym); goto('trade'); } return true; }
        if(target==='scanner'){ goto('markets'); const sc=ensureMarketScanner(); if(sc)sc.select(sym); return true; }
        if(target==='signals'){ goto('signals'); initSignalAnalyzer()?.select(sym); return true; }
        if(target==='sniper'){ goto('sniper'); sniperSelectedSymbol=sym; try{ renderSniperSelectedDetail(); }catch(_e){} return true; }
        return false;
      },
      standAside:sym=>{ const c=scannerCalendar(sym,Date.now()); return c&&(c.phase==='aside'||c.phase==='ahead')?c.detail:null; },
      refreshShared:()=>{ loadCalendar(true).catch(()=>{}); renderNewsFeed(); },
      measured:()=>releaseMeasuredText(),
      hosted:()=>isCloudflareReadonlyMode(),
      storage:(()=>{try{return window.localStorage;}catch(_e){return null;}})(),
      now:()=>Date.now(),
      setInterval:(fn,ms)=>setInterval(fn,ms),
      clearInterval:id=>clearInterval(id),
      setTimeout:(fn,ms)=>setTimeout(fn,ms)
    });
    window.addEventListener('pagehide',()=>{newsIntel?.dispose();newsIntel=null;},{once:true});
  }catch(e){
    safeConsoleError('News module failed to start',e);
    const legacy=document.getElementById('newsLegacy'); if(legacy)legacy.hidden=false;
    const note=document.createElement('div'); note.className='empty'; note.setAttribute('role','alert');
    note.innerHTML='<b>News module failed to start</b>'+escHtml(safeText(e?.message||e).slice(0,160))+' The previous News view below is still available.';
    root.appendChild(note);
    newsIntel=null;
  }
  return newsIntel;
}
function refreshNewsIntel(){
  const ni=ensureNewsIntel(); if(!ni)return null;
  if(state.view==='news')ni.start(); else ni.stop();
  return ni;
}

/* ================================================================
   AI MARKET INTELLIGENCE (React + TypeScript, src/intel)
   Analysis and presentation only. It reuses the app's history path, the
   Strategy Builder engine, the shared timeframe analyses (sharedAnalysis),
   the News & Economic Intelligence service, the price stream and the
   Watchlist. It has no order, bridge-trade or broker function.
   ================================================================ */
let intelCentre=null;
/* Market State Intelligence Centre (src/marketstate): seven timeframes (1D–1M, 2H built from closed 1H)
   from closed candles of the app's own history path — the path the Timeframe Strength Matrix uses.
   Read-only analysis: no order, bridge or broker path. The classic four-timeframe live-tick view
   (#view-state, src/marketstate.js) stays available through the view switch above it. */
let marketStateCentre=null, marketStateCentreFailed=false;
function marketStateCentreMode(){
  if(marketStateCentre)return marketStateCentre.mode();
  if(marketStateCentreFailed)return 'classic';
  let storage=null; try{ storage=window.localStorage; }catch(_e){ storage=null; }
  return loadMarketStatePrefs(storage).mode;
}
function ensureMarketStateCentre(){
  if(marketStateCentre||marketStateCentreFailed)return marketStateCentre;
  const root=document.getElementById('msCentreRoot');
  if(!root)return null;
  let storage=null; try{ storage=window.localStorage; }catch(_e){ storage=null; }
  try{
    marketStateCentre=mountMarketStateCentre(root,{
      instruments:()=>INSTR.filter(I=>DERIV_CODE_MAP[I.s]).map(I=>({symbol:I.s,name:I.n,digits:Number.isInteger(I.d)?I.d:2})),
      candles:(symbol,granularity,count)=>historyCandles(symbol,granularity,count,{acrossClosures:true}),
      /* the shared quote store: the newest of the app's price stream and this view's own tick subscription; never estimated */
      quote:symbol=>{ const q=commandQuote(symbol); return {price:q.price,at:q.at}; },
      subscribe:(symbol,onTick)=>{
        const code=DERIV_CODE_MAP[symbol]; if(!code)return null;
        const off=feed.subscribeDerivCode(code,q=>{ const px=Number(q&&q.quote), at=Number(q&&q.time); if(q&&q.status==='live'&&px>0&&at>0){ quotes.put(symbol,{price:px,at,source:'deriv'}); onTick(); } });
        return ()=>{ try{ if(typeof off==='function')off(); }catch(_e){} };
      },
      storage,
      notify:(title,body)=>notify(title,body,{tag:'market-state-'+title,kind:'info',source:'Market State'}),
      now:()=>Date.now(),
      hidden:()=>document.hidden,
      setInterval:(fn,ms)=>setInterval(fn,ms),
      clearInterval:id=>clearInterval(id)
    });
  }catch(_e){ marketStateCentre=null; marketStateCentreFailed=true; return null; } /* the classic view keeps working */
  const host=document.getElementById('msCentreHost');
  if(host)host.addEventListener('click',e=>{
    const b=e.target.closest('[data-ms-mode]'); if(!b||!marketStateCentre)return;
    const mode=b.dataset.msMode==='classic'?'classic':'centre';
    if(mode===marketStateCentre.mode())return;
    marketStateCentre.setMode(mode);
    syncMarketStateCentre(state.view);
    if(state.view==='state'&&mode==='classic')msInit();
  });
  window.addEventListener('pagehide',()=>{marketStateCentre?.dispose();marketStateCentre=null;},{once:true});
  return marketStateCentre;
}
/* Shows the centre or the classic view for the Market state page; the centre reads only while it is shown. */
function syncMarketStateCentre(view){
  const shown=view==='state';
  const centre=shown?ensureMarketStateCentre():marketStateCentre;
  const mode=centre?centre.mode():'classic';
  const host=document.getElementById('msCentreHost'), section=document.getElementById('view-state'), rootEl=document.getElementById('msCentreRoot');
  if(host)host.hidden=!shown||!centre;
  if(rootEl)rootEl.hidden=mode!=='centre';
  if(section)section.classList.toggle('ms-off',shown&&mode==='centre');
  if(host)host.querySelectorAll('[data-ms-mode]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.msMode===mode)));
  try{ const crumb=document.getElementById('topCrumb'); if(shown&&crumb)crumb.textContent=mode==='centre'?'Seven timeframes · closed-candle intelligence · analysis only':VIEW_META.state[1]; }catch(_e){}
  if(centre){ if(shown&&mode==='centre')centre.start(); else centre.stop(); }
}
/* ORB Intelligence (src/orbintelligence.js): the read-only opening-range + smart-money panel that lives
   inside the Strategy Backtesting Lab page. It calls only /api/orb/* — routes that are analysis-only by construction,
   refuse to be served under any other release policy, and write nothing. There is deliberately no control
   here that can place, modify or close a trade, and no locally invented level: when the service has no
   answer the panel says so and shows nothing else. */
let orbIntel=null, orbIntelFailed=false;
function orbIntelPost(path,body){
  if(!/^\/api\/orb\/(config|sessions|analyze|smc|playbooks|combined|backtest)$/.test(String(path||'')))return Promise.reject(new Error('orb endpoint not allowed by the panel'));
  return api(path,{method:'POST',body,headers:keyHeaders(),timeoutMs:45000}).then(async(res)=>{
    const json=await Promise.resolve(res&&typeof res.json==='function'?res.json():res).catch(()=>null);
    if(res&&res.ok===false)throw new Error((json&&json.error)||('analysis service returned '+res.status));
    if(json&&json.error)throw new Error(json.error);
    return json;
  });
}
function ensureOrbIntelligence(){
  if(orbIntel||orbIntelFailed)return orbIntel;
  const root=document.getElementById('orbIntelRoot');
  if(!root)return null;
  try{
    orbIntel=mountOrbPanel(root,{
      /* the shared instrument catalogue, not the Market state block's own
         selector list: this panel must stay independent of that view */
      symbols:()=>INSTRUMENTS.filter(I=>DERIV_CODE_MAP[I.s]).map(I=>({s:I.s,n:I.n})),
      timeframes:['5M','15M','1H'],
      durations:[5,15,30,60],
      post:orbIntelPost
    });
    const fb=document.getElementById('oiFallback'); if(fb)fb.hidden=true;
    const about=document.getElementById('oiMeasured');
    if(about&&!about.textContent)about.textContent='Engine '+ORB_UI_VERSION+'; the panel reads closed candles only.';
  }catch(e){
    orbIntelFailed=true; orbIntel=null;
    const fb=document.getElementById('oiFallback'); if(fb)fb.hidden=false;
  }
  return orbIntel;
}
/* The panel is only read while its page is on screen, so it cannot pile up
   analysis requests while the user is somewhere else. */
function syncOrbIntelligence(view){
  const host=document.getElementById('orbIntelHost');
  if(!host)return;
  /* the Market state page keeps exactly one control (its own tests enforce that);
     this panel belongs to the Backtesting Lab, where validation already lives */
  const shown=view==='backtest';
  if(!shown){ if(orbIntel)orbIntel.state.symbol=orbIntel.state.symbol; return; }
  const panel=ensureOrbIntelligence();
  if(!panel){ const fb=document.getElementById('oiFallback'); if(fb)fb.hidden=false; return; }
  if(!panel.state.symbol&&!panel.state.busy)panel.read();
}

/* Pro Scalper (src/proscalper): the AI Scalping Intelligence Centre — seven timeframes from their own closed
   candles (the Market State loader on the app's history path), the shared Chart Desk indicator library and the
   shared Market State analysis, a documented weighted confidence score and hypothetical levels only. Analysis
   and simulation only: no transaction path. The classic Pro Scalper (#view-proscalper) stays one switch away. */
let proScalper=null, proScalperFailed=false;
function proScalperMode(){
  if(proScalper)return proScalper.mode();
  if(proScalperFailed)return 'classic';
  let storage=null; try{ storage=window.localStorage; }catch(_e){ storage=null; }
  return storedProScalperMode(storage);
}
function ensureProScalper(){
  if(proScalper||proScalperFailed)return proScalper;
  const root=document.getElementById('psCentreRoot');
  if(!root)return null;
  let storage=null; try{ storage=window.localStorage; }catch(_e){ storage=null; }
  try{
    proScalper=mountProScalper(root,{
      instruments:()=>INSTR.filter(I=>DERIV_CODE_MAP[I.s]).map(I=>({symbol:I.s,name:I.n,digits:Number.isInteger(I.d)?I.d:2,category:String(I.c||'')})),
      technical:sym=>{const t=techCardFor(sym);return t?t.card:null;},
      candles:(symbol,granularity,count)=>historyCandles(symbol,granularity,count,{acrossClosures:true}),
      /* the shared quote store: newest quote of any source; bid / ask only when that same quote carried them */
      quote:symbol=>{ const q=commandQuote(symbol); return {price:q.price,at:q.at,bid:q.bid??null,ask:q.ask??null}; },
      subscribe:(symbol,onTick)=>{
        const code=DERIV_CODE_MAP[symbol]; if(!code)return null;
        const off=feed.subscribeDerivCode(code,q=>{ const px=Number(q&&q.quote), at=Number(q&&q.time); if(q&&q.status==='live'&&px>0&&at>0){ quotes.put(symbol,{price:px,at,source:'deriv'}); onTick(); } });
        return ()=>{ try{ if(typeof off==='function')off(); }catch(_e){} };
      },
      storage,
      notify:(title,body)=>notify(title,body,{tag:'pro-scalper-'+title,kind:'info',source:'Pro Scalper'}),
      now:()=>Date.now(),
      hidden:()=>document.hidden,
      setInterval:(fn,ms)=>setInterval(fn,ms),
      clearInterval:id=>clearInterval(id),
      openMarketState:symbol=>{ goto('state'); if(marketStateCentreMode()==='centre'){ const mc=ensureMarketStateCentre(); if(mc)mc.setSymbol(symbol); } }
    });
  }catch(_e){ proScalper=null; proScalperFailed=true; return null; } /* the classic Pro Scalper keeps working */
  const host=document.getElementById('psCentreHost');
  if(host)host.addEventListener('click',e=>{
    const b=e.target.closest('[data-ps-mode]'); if(!b||!proScalper)return;
    const mode=b.dataset.psMode==='classic'?'classic':'centre';
    if(mode===proScalper.mode())return;
    proScalper.setMode(mode);
    syncProScalper(state.view);
    if(state.view==='proscalper'&&mode==='classic')renderProScalper();
  });
  window.addEventListener('pagehide',()=>{proScalper?.dispose();proScalper=null;},{once:true});
  return proScalper;
}
/* Shows the centre or the classic Pro Scalper; the centre loads candles only while it is shown. */
function syncProScalper(view){
  const shown=view==='proscalper';
  const centre=shown?ensureProScalper():proScalper;
  const mode=centre?centre.mode():'classic';
  const host=document.getElementById('psCentreHost'), section=document.getElementById('view-proscalper'), rootEl=document.getElementById('psCentreRoot');
  if(host)host.hidden=!shown||!centre;
  if(rootEl)rootEl.hidden=mode!=='centre';
  if(section)section.classList.toggle('ps-off',shown&&mode==='centre');
  if(host)host.querySelectorAll('[data-ps-mode]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.psMode===mode)));
  try{ const crumb=document.getElementById('topCrumb'); if(shown&&crumb)crumb.textContent=mode==='centre'?'AI Scalping Intelligence Centre · seven timeframes · analysis & simulation only':VIEW_META.proscalper[1]; }catch(_e){}
  if(centre){ if(shown&&mode==='centre')centre.start(); else centre.stop(); }
}
/* Opens an instrument in Pro Scalper (used by the Market Scanner); false when it has no candles here. */
function openInProScalper(symbol){
  goto('proscalper');
  if(proScalperMode()!=='centre')return false;
  const c=ensureProScalper(); return !!(c&&c.setSymbol(symbol));
}
/* Calculator Lab (src/calclab): the Quantitative Calculator Centre — 45 calculators in 12 categories,
   Decimal arithmetic, formulas and steps on every result, closed candles from the app's own history path
   (the Market State loader), quotes from the app's price stream, contract specs from the Paper Trading table.
   Education and simulation only: no order, bridge or broker path. The classic lab (#view-learn) stays one
   switch away and keeps working. */
let calcLab=null, calcLabFailed=false;
function calcLabMode(){
  if(calcLab)return calcLab.mode();
  if(calcLabFailed)return 'classic';
  let storage=null; try{ storage=window.localStorage; }catch(_e){ storage=null; }
  return storedCalcLabMode(storage);
}
function ensureCalcLab(){
  if(calcLab||calcLabFailed)return calcLab;
  const root=document.getElementById('clCentreRoot');
  if(!root)return null;
  let storage=null; try{ storage=window.localStorage; }catch(_e){ storage=null; }
  try{
    calcLab=mountCalcLab(root,{
      instruments:()=>INSTR.map(I=>({symbol:I.s,name:I.n,digits:Number.isInteger(I.d)?I.d:2,category:String(I.c||''),candles:!!DERIV_CODE_MAP[I.s]})),
      candles:(symbol,granularity,count)=>historyCandles(symbol,granularity,count,{acrossClosures:true}),
      quote:symbol=>{ const q=commandQuote(symbol); return {price:q.price,at:q.at}; },
      storage,
      now:()=>Date.now(),
      download:(name,mime,text)=>{ const url=URL.createObjectURL(new Blob([text],{type:mime})); const a=document.createElement('a'); a.href=url; a.download=name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(()=>URL.revokeObjectURL(url),1000); },
      copy:async text=>{ try{ await navigator.clipboard.writeText(text); return true; }catch(_e){ return false; } }
    });
  }catch(_e){ calcLab=null; calcLabFailed=true; return null; } /* the classic lab keeps working */
  const host=document.getElementById('clCentreHost');
  if(host)host.addEventListener('click',e=>{
    const b=e.target.closest('[data-cl-mode]'); if(!b||!calcLab)return;
    const mode=b.dataset.clMode==='classic'?'classic':'lab';
    if(mode===calcLab.mode())return;
    calcLab.setMode(mode);
    syncCalcLab(state.view);
    if(state.view==='learn'&&mode==='classic'){ learnInit(); refreshDrawdownOutlook(); }
  });
  window.addEventListener('pagehide',()=>{calcLab?.dispose();calcLab=null;},{once:true});
  return calcLab;
}
/* Shows the Calculator Lab or the classic lab for the Calculator Lab page; the lab loads data only while shown. */
function syncCalcLab(view){
  const shown=view==='learn';
  const lab=shown?ensureCalcLab():calcLab;
  const mode=lab?lab.mode():'classic';
  const host=document.getElementById('clCentreHost'), section=document.getElementById('view-learn'), rootEl=document.getElementById('clCentreRoot');
  if(host)host.hidden=!shown||!lab;
  if(rootEl)rootEl.hidden=mode!=='lab';
  if(section)section.classList.toggle('cl-off',shown&&mode==='lab');
  if(host)host.querySelectorAll('[data-cl-mode]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.clMode===mode)));
  try{ const crumb=document.getElementById('topCrumb'); if(shown&&crumb)crumb.textContent=mode==='lab'?'Quantitative Calculator Centre · education & simulation only':VIEW_META.learn[1]; }catch(_e){}
  if(lab){ if(shown&&mode==='lab')lab.start(); else lab.stop(); }
}
function ensureIntelCentre(){
  if(intelCentre)return intelCentre;
  const root=document.getElementById('intelCentreRoot');
  if(!root)return null;
  let storage=null; try{ storage=window.localStorage; }catch(_e){ storage=null; }
  try{
    intelCentre=mountIntelCentre(root,{
      catalogue:INSTR,
      candles:(sym,granularity,count)=>historyCandles(sym,granularity,count,{acrossClosures:true}),
      coreReading:(sym,tf)=>sharedAnalysis(sym,tf),
      canAnalyze:sym=>{const I=bySym[sym];return !!I&&(!!I.deriv||state.broker?.type==='mt5');},
      quote:sym=>{const q=commandQuote(sym);return {price:q.price,at:q.at};},
      feed:()=>({status:String(feed.feedStatus()||'idle'),lastTickAt:Number(feed.lastTickAt())||0}),
      request:(path,signal)=>api(path,signal?{signal}:{}),
      pinned:()=>state.watchlist.map(w=>w.id),
      togglePin:sym=>{
        const I=INSTRUMENT_MAP[sym]; if(!I)return;
        if(state.watchlist.some(w=>w.id===sym))state.watchlist=state.watchlist.filter(w=>w.id!==sym);
        else { state.watchlist.push({id:I.s,n:I.n,tv:I.tv,live:true}); toast('Pinned','Added to your Watchlist.','ok'); }
        saveWatchlist();
      },
      storage,
      hosted:()=>isCloudflareReadonlyMode(),
      now:()=>Date.now(),
      hidden:()=>document.hidden,
      setTimeout:(fn,ms)=>setTimeout(fn,ms),
      clearTimeout:id=>clearTimeout(id),
      download:(name,mime,text)=>{ const url=URL.createObjectURL(new Blob([text],{type:mime})); const a=document.createElement('a'); a.href=url; a.download=name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(()=>URL.revokeObjectURL(url),1000); },
      notify:(title,body)=>notify(title,body,{tag:'intel-class',kind:'info',source:'AI Market Intelligence'}),
      nav:(target,sym)=>{ if(target==='news')goto('news'); else if(target==='gold')goto('gold'); else if(target==='watch')goto('watch'); else if(target==='signals'){ goto('signals'); if(sym)initSignalAnalyzer()?.select(sym); } else if(target==='tv')goto('tv'); }
    });
    window.addEventListener('pagehide',()=>{intelCentre?.dispose();intelCentre=null;},{once:true});
  }catch(e){
    const legacy=document.getElementById('intelLegacy'); if(legacy)legacy.hidden=false;
    const note=document.createElement('div'); note.className='empty'; note.setAttribute('role','alert');
    note.textContent='AI Market Intelligence failed to start: '+String(e&&e.message||e).slice(0,160);
    root.appendChild(note);
    intelCentre=null;
  }
  return intelCentre;
}

/* ================================================================
   SNIPER ALERT CENTRE — React + TypeScript module (src/alerts/**).
   Alert delivery only: it receives the durable engine stream and each
   Sniper monitor scan, keeps the alert lifecycle and notifies. It has no
   route to orders, the bridge's trade commands or Sniper Entry execution.
   ================================================================ */
let sniperAlerts=null;
let strategyBuilder=null; /* Strategy Builder | Gold / USD (src/strategy) — mounted on the first visit to the Gold view */
let chartDesk=null; /* Chart Desk (src/chartdesk) — the TradingView Command Centre view, mounted on its first visit */
function sniperAlertAsset(sym){
  const I=bySym[sym]||INSTRUMENT_MAP[sym]; const c=I&&I.c;
  if(/^XA[UG]\//.test(String(sym)))return 'metals';
  return ['forex','indices','crypto','stocks','commodities','synthetics'].includes(c)?c:'other';
}
function ensureSniperAlerts(){
  if(sniperAlerts)return sniperAlerts;
  const root=document.getElementById('sniperAlertsRoot');
  if(!root)return null;
  try{
    sniperAlerts=mountSniperAlerts(root,{
      request:(path,signal)=>api(path,{signal}),
      hosted:()=>isCloudflareReadonlyMode(),
      health:()=>{
        const b=commandBroker(),c=atCfg(),fetched=Number(state.calFetched)>0?(Number(state.calFetched)<1e11?Number(state.calFetched)*1000:Number(state.calFetched)):null;
        return {feed:{status:String(feed.feedStatus()||'idle'),detail:String(feedStatusDetail||''),lastTickAt:Number(feed.lastTickAt())||0},
          broker:{transport:String(b.transport||'UNKNOWN'),broker:String(b.broker||'UNKNOWN'),execution:String(b.execution||'UNAVAILABLE')},
          monitor:{on:!!atTimer,intervalMs:AT_INTERVAL,minConfidence:Number(c.conf)||70,watched:[...sniperWatchSymbols]},
          calendar:{loaded:!!calendarEntries(),fetchedAt:fetched,error:String(state.calError||'')}};
      },
      news:sym=>scannerCalendar(sym,Date.now()),
      market:sym=>{const q=commandQuote(sym);if(!bySym[sym])return null;return {price:q.price,bid:q.bid,ask:q.ask,at:q.at,digits:bySym[sym].d||2,source:q.bid!==null?'Broker bid/ask (MT5 bridge)':'Public price feed'};},
      session:now=>sniperAlertSession(now),
      assetClassOf:sniperAlertAsset,
      inApp:(title,body,o)=>notify(title,body,{tag:o.tag,kind:o.kind,browser:false,sound:false,source:'Sniper Alert Centre',symbol:o.symbol,timeframe:o.timeframe,dedupeMs:60000}),
      browserPermission:()=>notifState(),
      requestBrowserPermission:()=>enableNotifications(),
      browserNotify:(title,body,tag)=>new Notification(title,{body,tag}),
      chime:kind=>playSignalChime(kind),
      nav:(target,sym)=>{
        if(target==='sniper-entry'){ goto('automation'); return true; }
        if(target==='command'){ goto('overview'); return true; }
        if(target==='watchlist'){ goto('watch'); return true; }
        if(target==='news'){ goto('news'); return true; }
        if(!sym||!bySym[sym])return false;
        if(target==='chart'){ if(openChartDesk(sym)){ /* opened in the Chart Desk */ } else { setChartSymbol(sym); goto('trade'); } return true; }
        if(target==='scanner'){ goto('markets'); const sc=ensureMarketScanner(); if(sc)sc.select(sym); return true; }
        if(target==='signals'){ goto('signals'); initSignalAnalyzer()?.select(sym); return true; }
        return false;
      },
      subscribe:h=>createSignalSubscription({request:(path,{signal})=>api(path,{signal}),onSnapshot:h.onSnapshot,onEvent:h.onEvent,onStatus:h.onStatus}),
      storage:(()=>{try{return window.localStorage;}catch(_e){return null;}})(),
      now:()=>Date.now(),
      setInterval:(fn,ms)=>setInterval(fn,ms),
      clearInterval:id=>clearInterval(id),
      setTimeout:(fn,ms)=>setTimeout(fn,ms),
      clearTimeout:id=>clearTimeout(id)
    });
    window.addEventListener('pagehide',()=>{sniperAlerts?.dispose();sniperAlerts=null;},{once:true});
  }catch(e){
    const note=document.createElement('div'); note.className='empty'; note.setAttribute('role','alert');
    note.innerHTML='<b>Sniper Alert Centre failed to start</b>'+escHtml(String(e&&e.message||e).slice(0,160))+' The monitored-markets controls below still work.';
    root.appendChild(note);
    sniperAlerts=null;
  }
  return sniperAlerts;
}
/* The Sniper monitor notifier asks the alert centre which channels to use (category switches, scope, rate limit). */
function sniperNotify(cat,symbol,title,body,opts){
  let d=null;
  try{ const c=ensureSniperAlerts(); d=c?c.monitorDelivery(cat,symbol,title):null; }catch(_e){ d=null; }
  if(!d){ notify(title,body,opts); return; }
  if(!d.allowed)return;
  if(d.inApp){ notify(title,body,Object.assign({},opts,{browser:d.browser,sound:d.sound})); return; }
  if(d.browser){ try{ new Notification('SHELRICKTECH · '+title,{body,tag:opts&&opts.tag}); }catch(_e){} }
  if(d.sound)playSignalChime(opts&&opts.kind==='warn'?'warn':'buy');
}
/* Alerts keep arriving from other views once the centre has been used on this device. */
const sniperAlertsUsed=(()=>{try{return !!window.localStorage.getItem('shelricktech-sniper-alerts-v1');}catch(_e){return false;}})();
if(sniperAlertsUsed)setTimeout(()=>{ const c=ensureSniperAlerts(); if(c){ c.start(); if(state.view!=='sniper')c.stop(); } },9000);
/* News alerts keep checking from other views: the module is mounted (hidden, slower refresh) when its alerts are on. */
const newsIntelAlertsStored=(()=>{try{const d=JSON.parse(window.localStorage.getItem('shelricktech-news-v1')||'null');return !!(d&&d.alerts&&d.alerts.enabled&&!d.demo);}catch(_e){return false;}})();
if(newsIntelAlertsStored)setTimeout(()=>{ if(!newsIntel){ const ni=ensureNewsIntel(); if(ni&&state.view!=='news')ni.stop(); } },8000);
function renderMarkets(_soft){
  const sc=ensureMarketScanner();
  if(sc){ if(state.view==='markets')sc.start(); else sc.refresh(); }
  renderMarketScanStatus();
  wireTechGrid(); renderTechGrid();
}
/* Cloud viewer: the Markets scan also repeats on a clock, and when the tab is
   looked at again. The scan above is started by incoming ticks only, so with a
   silent price feed the last readings would stay on screen with nothing to mark
   them as old. mktScanRefresh() itself allows one scan per 90 seconds. */
function hostedMarketsRescan(){
  if(isCloudflareReadonlyMode()&&enteredWorkspace&&state.view==='markets'&&!document.hidden&&scannerAutoScanOn())mktScanRefresh();
}
setInterval(hostedMarketsRescan,30000);
document.addEventListener('visibilitychange',hostedMarketsRescan);
{ const hn=document.getElementById('mktHoursNote'); if(hn)hn.textContent=MARKET_HOURS_NOTE; }
/* market session state: OPEN (green) / BREAK (amber) / CLOSED (red), plus an
   honest QUIET state when the schedule says open but the feed stopped ticking */
function marketStateFor(I){
  if(!I)return {label:'UNKNOWN',tone:'muted',detail:'Unknown market.'};
  let st=marketStatus(I);
  if(I.c==='indices'){
    const age=I.t?Date.now()-I.t:Infinity;
    const fresh=state.broker&&state.broker.type==='mt5'&&age>=0&&age<30000&&I.mt5QuoteSymbol;
    const mode=Number(I.mt5TradeMode);
    if(fresh&&[1,2,4].includes(mode)) st={status:'open',label:'OPEN*',detail:'Fresh Exness MT5 tick; terminal trade mode permits at least one entry side. Confirm exact symbol hours and restrictions in MT5.'};
    else if(fresh&&mode===3) st={status:'break',label:'CLOSE ONLY',detail:'Fresh Exness MT5 tick; terminal is in close-only mode, so new entries are not indicated.'};
    else if(fresh&&mode===0) st={status:'closed',label:'NO ENTRY',detail:'Fresh Exness MT5 tick; terminal reports this symbol disabled for trading.'};
    else st={status:null,label:'UNKNOWN',detail:'No fresh Exness MT5 tick with a verified terminal trade mode; market open/closed is not confirmed.'};
  }
  let label=st.label, detail=st.detail;
  if(st.open&&I.p!=null&&I.t&&(Date.now()-I.t)>300000){ label='QUIET'; detail='Typical schedule says open, but the quote is stale by 5+ minutes; this does not prove the market is closed.'; }
  const tone=label==='QUIET'?'muted':st.status==='open'?'good':st.status==='closed'?'bad':st.status==='break'?'gold':'muted';
  return {label,tone,detail:String(detail||'')+' Typical: '+typicalActiveWindow(I)};
}

/* ---------- broker-discovered, analysis-only catalogue ---------- */
let discoveredMarkets=[];
let brokerAnalysisSeq=0;
const LIVE_DERIV_MARKET_CAP=20;
const liveDerivCodes=new Set((Array.isArray(store.get('liveDerivCatalogCodes',[]))?store.get('liveDerivCatalogCodes',[]):[]).filter((code)=>/^[A-Za-z0-9_]{2,32}$/.test(String(code))).slice(0,LIVE_DERIV_MARKET_CAP));
const liveDerivUnsubs=new Map();
const liveDerivQuotes=new Map();
function liveDerivQuoteText(code){
  if(!liveDerivCodes.has(code))return 'Not subscribed';
  const q=liveDerivQuotes.get(code);
  if(!q)return 'CONNECTING · waiting for first tick';
  if(q.status==='error')return 'UNAVAILABLE · '+q.error;
  if(!Number.isFinite(Number(q.quote)))return 'CONNECTING · waiting for first tick';
  const freshness=quoteFreshness(Number(q.time||0));
  return freshness+' · '+Number(q.quote).toLocaleString(undefined,{maximumFractionDigits:8})+(q.time?' · '+new Date(q.time).toLocaleTimeString():'');
}
function refreshLiveMarketCells(code){
  document.querySelectorAll('[data-live-code]').forEach((el)=>{if(el.dataset.liveCode===code)el.textContent=liveDerivQuoteText(code);});
}
setInterval(()=>{for(const code of liveDerivCodes)refreshLiveMarketCells(code);if(isCloudflareReadonlyMode())updateFeedPill(feed.feedStatus());},10000);
function updateSelectedDerivQuote(code,q){
  liveDerivQuotes.set(code,q);refreshLiveMarketCells(code);
  if(isCloudflareReadonlyMode()){
    updateFeedPill(feed.feedStatus());
    if(q.status==='live'&&!feedLiveAnnounced){feedLiveAnnounced=true;notify('Selected Deriv quotes live',code+' is receiving public ticks directly in this browser. Unselected catalogue markets are not streamed.','ok',{tag:'feed'});}
  }
  const status=$('#brokerMarketsStatus');if(status)status.textContent='Deriv public feed · '+liveDerivCodes.size+'/'+LIVE_DERIV_MARKET_CAP+' selected market(s) subscribed in this browser. Quotes are live only after a tick arrives; catalogue availability is not a promise of a current quote.';
}
function followDerivMarket(m){
  if(m.source!=='Deriv')return;
  const code=String(m.code||'');
  if(liveDerivCodes.has(code)){
    const stop=liveDerivUnsubs.get(code);if(stop)stop();
    liveDerivUnsubs.delete(code);liveDerivCodes.delete(code);liveDerivQuotes.delete(code);
    store.set('liveDerivCatalogCodes',[...liveDerivCodes]);
    renderBrokerMarkets();
    const status=$('#brokerMarketsStatus');if(status)status.textContent='Live subscriptions: '+liveDerivCodes.size+'/'+LIVE_DERIV_MARKET_CAP+'. Removed '+code+'; only selected Deriv markets stream quotes.';
    return;
  }
  if(liveDerivCodes.size>=LIVE_DERIV_MARKET_CAP){toast('Live-feed limit','Select up to '+LIVE_DERIV_MARKET_CAP+' Deriv catalogue markets at once. Unfollow one first; the full catalogue remains available.','warn');return;}
  liveDerivCodes.add(code);liveDerivQuotes.set(code,{status:'connecting'});
  store.set('liveDerivCatalogCodes',[...liveDerivCodes]);
  try{
    const stop=feed.subscribeDerivCode(code,(q)=>updateSelectedDerivQuote(code,q));
    liveDerivUnsubs.set(code,stop);
  }catch(e){liveDerivQuotes.set(code,{status:'error',error:String(e.message||e)});}
  renderBrokerMarkets();
}
function resumeLiveDerivSelections(rows){
  const available=new Set(rows.filter((row)=>row.source==='Deriv').map((row)=>row.code));
  for(const code of [...liveDerivCodes])if(!available.has(code)){const stop=liveDerivUnsubs.get(code);if(stop)stop();liveDerivUnsubs.delete(code);liveDerivCodes.delete(code);liveDerivQuotes.delete(code);}
  store.set('liveDerivCatalogCodes',[...liveDerivCodes]);
  for(const code of liveDerivCodes){
    const m=rows.find((row)=>row.source==='Deriv'&&row.code===code);
    if(m&&!liveDerivUnsubs.has(code)){
      liveDerivQuotes.set(code,{status:'connecting'});
      try{liveDerivUnsubs.set(code,feed.subscribeDerivCode(code,(q)=>updateSelectedDerivQuote(code,q)));}
      catch(e){liveDerivQuotes.set(code,{status:'error',error:String(e.message||e)});}
    }
  }
}
const brokerCatLabels={forex:'Forex',commodities:'Commodities',metals:'Metals',energies:'Energies',indices:'Indices',stocks:'Stocks',etfs:'ETFs',bonds:'Bonds',crypto:'Crypto',synthetics:'Synthetics',other:'Other / unclassified'};
function derivCatalogCategory(m){
  const market=String(m.market||'').toLowerCase(), sub=String(m.submarket||'').toLowerCase();
  if(market==='forex')return 'forex';
  if(market==='commodities')return /metal/.test(sub)?'metals':/energy|oil|gas/.test(sub)?'energies':'commodities';
  if(market==='indices')return 'indices';
  if(market==='synthetic_index')return 'synthetics';
  if(market==='cryptocurrency')return 'crypto';
  if(/\bstock\b|equity/.test(market))return 'stocks';
  if(/\betf\b/.test(market))return 'etfs';
  if(/bond/.test(market))return 'bonds';
  return 'other';
}
function renderBrokerMarkets(){
  const body=$('#brokerMarketsBody'), empty=$('#brokerMarketsEmpty'); if(!body)return;
  const q=String($('#brokerMarketSearch')?.value||'').trim().toLowerCase();
  const source=$('#brokerMarketSource')?.value||'all', category=$('#brokerMarketCategory')?.value||'all';
  const rows=discoveredMarkets.filter(m=>(source==='all'||m.source===source)&&(category==='all'||m.category===category)&&(!q||(m.code+' '+m.name+' '+(m.path||m.submarket||'')).toLowerCase().includes(q)))
    .sort((a,b)=>a.category.localeCompare(b.category)||a.name.localeCompare(b.name)||a.source.localeCompare(b.source));
  body.replaceChildren();
  for(const m of rows){
    const tr=document.createElement('tr');
    const add=(value,cls='')=>{const td=document.createElement('td');if(cls)td.className=cls;td.textContent=value;tr.appendChild(td);return td;};
    add(m.code,'mono');
    add(m.name+(m.path?' · '+m.path:(m.submarket?' · '+m.submarket:'')),'tiny');
    add(brokerCatLabels[m.category]||m.category,'tiny');
    add(m.source+' · '+m.status,'tiny');
    const live=add(m.source==='Deriv'?liveDerivQuoteText(m.code):'PC-local only · no Cloudflare feed','tiny mono');
    if(m.source==='Deriv')live.dataset.liveCode=m.code;
    const action=add('','num');
    if(m.source==='Deriv'){
      const follow=document.createElement('button');follow.type='button';follow.className='btn sm';follow.textContent=liveDerivCodes.has(m.code)?'Stop live':'Follow live';follow.onclick=()=>followDerivMarket(m);action.appendChild(follow);
    }else{
      const local=document.createElement('span');local.className='tiny faint';local.textContent='Analyze on PC';action.appendChild(local);
    }
    const b=document.createElement('button');b.type='button';b.className='btn sm';b.textContent='Analyze';b.onclick=()=>analyzeBrokerMarket(m);action.appendChild(b);
    body.appendChild(tr);
  }
  if(empty)empty.classList.toggle('hidden',rows.length>0);
}
async function loadDerivMarkets(){
  const status=$('#brokerMarketsStatus'), button=$('#loadDerivMarkets');
  if(button){button.disabled=true;button.textContent='Loading…';}
  if(status)status.textContent='Fetching Deriv’s current public active-symbol catalogue…';
  try{
    const r=await api('/api/markets/deriv');const j=await r.json().catch(()=>({}));
    if(!r.ok||!Array.isArray(j.markets))throw new Error(j.detail||j.error||'Deriv catalogue unavailable');
    const rows=j.markets.map(m=>({source:'Deriv',code:m.code,name:m.name,category:derivCatalogCategory(m),market:m.market,submarket:m.submarket,
      status:m.suspended?'suspended':m.open?'exchange open':'exchange closed',raw:m}));
    discoveredMarkets=discoveredMarkets.filter(m=>m.source!=='Deriv').concat(rows);
    resumeLiveDerivSelections(rows);
    if(status)status.textContent='Deriv catalogue loaded: '+rows.length+' broker-listed symbols · public catalogue · '+liveDerivCodes.size+'/'+LIVE_DERIV_MARKET_CAP+' selected live feeds. Select Follow live per market; unselected symbols are not streamed.';
    renderBrokerMarkets();
  }catch(e){if(status)status.textContent='Deriv catalogue unavailable: '+String(e.message||e)+' · existing markets remain visible.';}
  finally{if(button){button.disabled=false;button.textContent='Refresh Deriv catalogue';}}
}
async function loadMt5Markets(){
  const status=$('#brokerMarketsStatus'), button=$('#loadMt5Markets');
  if(button){button.disabled=true;button.textContent='Loading…';}
  if(status)status.textContent='Reading the connected PC-local MT5 symbol catalogue…';
  try{
    const r=await bridge.bridgeSymbols();
    if(!r||!Array.isArray(r.symbols))throw new Error('MT5 symbol catalogue unavailable; connect the local Exness bridge first.');
    const rows=r.symbols.map(m=>({source:'Exness / MT5',code:m.symbol,name:m.name||m.symbol,category:brokerCatLabels[m.category]?m.category:'other',path:m.path||'',
      status:'listed on local terminal',raw:m}));
    discoveredMarkets=discoveredMarkets.filter(m=>m.source!=='Exness / MT5').concat(rows);
    if(status)status.textContent='Local MT5 catalogue loaded: '+rows.length+' symbols'+(r.truncated?' · list capped at 5,000':'')+' · names and category metadata remain on this PC.';
    renderBrokerMarkets();
  }catch(e){if(status)status.textContent='Exness/MT5 catalogue unavailable: '+String(e.message||e)+' · the bridge must be running and authenticated on this PC.';}
  finally{if(button){button.disabled=false;button.textContent='Load Exness / MT5 symbols';}}
}
async function analyzeBrokerMarket(m){
  const panel=$('#brokerMarketAnalysis'),title=$('#brokerAnalysisTitle'),meta=$('#brokerAnalysisMeta'),priceEl=$('#brokerAnalysisPrice'),framesEl=$('#brokerAnalysisFrames'),votesEl=$('#brokerAnalysisVotes');
  if(!panel||!m)return;
  const seq=++brokerAnalysisSeq;panel.classList.remove('hidden');title.textContent=m.code+' · '+m.name;meta.textContent=m.source+' · '+(brokerCatLabels[m.category]||m.category)+' · analysis only';
  priceEl.textContent='Loading verified broker candles and latest quote…';framesEl.replaceChildren();votesEl.textContent='';
  const timeframes=[['M1',60,'1m'],['M5',300,'5m'],['H1',3600,'1h']];
  const getBars=async([mt5tf,gran,tag])=>{
    try{
      if(m.source==='Exness / MT5'){
        const r=await bridge.bridgeHistory(m.code,mt5tf,120);
        if(!r||!Array.isArray(r.candles))throw new Error('history unavailable');
        return {tag,candles:r.candles,source:'local MT5'};
      }
      const r=await api('/api/markets/deriv/candles',{method:'POST',body:{code:m.code,granularity:gran,count:120}});
      const j=await r.json().catch(()=>({}));if(!r.ok||!Array.isArray(j.candles))throw new Error(j.detail||j.error||'history unavailable');
      return {tag,candles:j.candles,source:j.source||'Deriv public'};
    }catch(e){return {tag,candles:null,error:String(e.message||e)};}
  };
  const quoteTask=(async()=>{
    try{
      if(m.source==='Exness / MT5'){
        const q=await bridge.quoteBridge([m.code]);const row=q?.quotes?.[0];if(!row)throw new Error('No current MT5 tick');
        const mid=row.bid>0&&row.ask>0?(row.bid+row.ask)/2:(row.bid||row.ask);return {price:Number(mid),time:Number(row.time||0)*1000,source:'local MT5'};
      }
      const r=await api('/api/markets/deriv/tick',{method:'POST',body:{code:m.code}});const j=await r.json().catch(()=>({}));
      if(!r.ok||!Number.isFinite(Number(j.quote)))throw new Error(j.detail||j.error||'No current Deriv tick');
      return {price:Number(j.quote),time:Number(j.epoch||0)*1000,source:'Deriv public'};
    }catch(_e){return null;}
  })();
  const [bars,quote]=await Promise.all([Promise.all(timeframes.map(getBars)),quoteTask]);
  if(seq!==brokerAnalysisSeq)return;
  const byTf=Object.fromEntries(bars.map(x=>[x.tag,x]));
  const analyses={m1:analyzeTimeframe(m.code,byTf['1m']?.candles||[],'1m'),m5:analyzeTimeframe(m.code,byTf['5m']?.candles||[],'5m'),h1:analyzeTimeframe(m.code,byTf['1h']?.candles||[],'1h')};
  const verdict=confirmMultiTimeframe(analyses);
  const last=bars.find(x=>x.candles?.length)?.candles?.at(-1);
  const closes=(byTf['1m']?.candles||[]).slice(-80).map(c=>Number(c.close)).filter(Number.isFinite);
  const line=$('#brokerAnalysisLine');
  if(line&&closes.length>1){const mn=Math.min(...closes),mx=Math.max(...closes),rg=mx-mn||1;line.setAttribute('points',closes.map((v,i)=>(8+i*624/(closes.length-1)).toFixed(1)+','+(112-(v-mn)*104/rg).toFixed(1)).join(' '));line.setAttribute('stroke',closes.at(-1)>=closes[0]?'var(--green)':'var(--red)');}
  else if(line)line.setAttribute('points','');
  let priceText='UNAVAILABLE · no current quote or candle history';
  if(quote&&quote.price>0){const rule=quoteFreshness(quote.time);const freshness=rule==='LIVE'||rule==='DELAYED'?rule:'HISTORICAL';priceText=freshness+' quote '+fmtPx(quote.price,Number.isInteger(m.raw?.digits)?m.raw.digits:5)+' · '+quote.source+(quote.time?' · '+new Date(quote.time).toLocaleString():'');}
  else if(last)priceText='HISTORICAL · last candle close '+fmtPx(Number(last.close),Number.isInteger(m.raw?.digits)?m.raw.digits:5)+' · quote unavailable';
  priceEl.textContent=priceText;
  framesEl.replaceChildren();
  for(const tag of ['1m','5m','1h']){
    const a=analyses[tag==='1m'?'m1':tag==='5m'?'m5':'h1'];const box=document.createElement('div');box.className='card';box.style.cssText='padding:10px;min-width:120px;flex:1';
    const label=document.createElement('b');label.textContent=tag.toUpperCase()+' · '+(a.error?'UNAVAILABLE':a.signal);box.appendChild(label);
    const detail=document.createElement('div');detail.className='tiny faint';detail.textContent=a.error?(byTf[tag]?.error||'Insufficient verified candle history'):'score '+(a.biasScore>=0?'+':'')+a.biasScore+' · '+a.trend;box.appendChild(detail);framesEl.appendChild(box);
  }
  const count=bars.filter(x=>x.candles?.length).length;
  votesEl.textContent='MTF result: '+verdict.replace(/_/g,' ')+' · '+votesSummary(analyses)+' · candles: '+count+'/3 timeframes · source '+(m.source==='Exness / MT5'?'PC-local MT5':'Deriv public feed')+'.';
  /* MARKET STRENGTH for this catalogue instrument — computed from the same three candle sets just fetched. */
  try{
    const bsets={m1:byTf['1m']?.candles||[],m5:byTf['5m']?.candles||[],h1:byTf['1h']?.candles||[]};
    const bsrc=m.source==='Exness / MT5'?'Exness MT5 local candles':'Deriv public candles';
    const blast=bsets.m1[bsets.m1.length-1];
    paintStrengthBox($('#brokerStrength'), marketStrength(bsets,{currentPresent:true}), {
      msg:'Verified candle history is unavailable for all three timeframes.',
      provRows:goldProvenanceRows({source:bsrc,lastUpdateMs:blast&&Number(blast.time)>0?(Number(blast.time)>1e12?Number(blast.time):Number(blast.time)*1000):0,analysisSource:'client-side shared analyzer (analyzeTimeframe + marketStrength)'})
    });
  }catch(_bs){/* strength is additive — never breaks the analysis card */}
}
$('#loadDerivMarkets')?.addEventListener('click',loadDerivMarkets);
$('#loadMt5Markets')?.addEventListener('click',loadMt5Markets);
$('#brokerMarketSearch')?.addEventListener('input',renderBrokerMarkets);
$('#brokerMarketSource')?.addEventListener('change',renderBrokerMarkets);
$('#brokerMarketCategory')?.addEventListener('change',renderBrokerMarkets);
$('#brokerAnalysisClose')?.addEventListener('click',()=>{brokerAnalysisSeq++;$('#brokerMarketAnalysis')?.classList.add('hidden');});

/* ================================================================
   CHART & TRADE (TradingView chart + broker-routed orders)
   ================================================================ */
const INDEX_TV={NAS100:'TVC:NDX',NASDAQ:'TVC:NDX',US100:'TVC:NDX',US30:'TVC:DJI',SPX500:'TVC:SPX'};
function openSignalSymbol(sym){
  const scope='This index is not orderable through Deriv. '+RELEASE_POLICY.reason+' REAL remains read-only. Exness DEMO orders require a broker-resolved tradable instrument, fresh preview and explicit confirmation; these prerequisites alone do not authorize this execution-disabled release.';
  if(INSTRUMENT_MAP[sym]){
    setChartSymbol(sym); goto('trade');
    if(INSTRUMENT_MAP[sym].c==='indices')toast('Index CFD · analysis only',scope,{kind:'warn'});
    return;
  }
  const tv=INDEX_TV[sym];
  if(tv)window.open('https://www.tradingview.com/chart/?symbol='+encodeURIComponent(tv),'_blank','noopener');
  toast('Index — no Deriv order route',scope,{kind:'warn'});
}
function setChartSymbol(sym,keepLevels){
  if(!bySym[sym])return;
  const previousSym=state.chart.sym;
  state.chart.sym=sym;
  $('#chartSymbol').value=sym;
  updateTradeHeader();
  if(chartDisplayMode==='tv')tv.switchChartSymbol(sym);else if(state.view==='trade')refreshChartSignalPlot(true);
  if(!keepLevels&&previousSym!==sym){
    /* Never leave another instrument's prices beside the newly selected chart. */
    levelsForSym=null;
    ['orderSL','orderTP','orderTP2'].forEach((id)=>{ const el=$('#'+id); if(el)el.value=''; });
    const note=$('#levelsNote');
    if(note)note.textContent='Changed to '+sym+' — prior symbol levels cleared. Waiting for a current verified setup.';
    updateRisk();
  }else if(!keepLevels&&levelsForSym!=='__manual__'){
    levelsForSym=null; /* refresh the same symbol without discarding user edits */
  }
  autofillLevels(sym);
  if(previousSym!==sym&&state.broker?.type==='mt5'){
    const lots=$('#orderLots');if(lots){lots.value='0.01';lots.min='0';lots.step='0.01';lots.removeAttribute('max');} // Start each market at the user-requested default, not another market's size.
    renderSizePlan();refreshMt5SizePlan();
  }
  if(state.view==='trade'&&DERIV_CODE_MAP[sym])msInit({followChart:true});
  else if(state.view==='trade')updateChartMarketState();
  if(state.view==='trade')refreshChartOutlook(true);
}
/* auto-fill SL/TP in the order ticket from the LIVE analysis of the selected
   market (scan result levels — entry/stop/tp1/tp2 from the 1m/5m/1h engine).
   Only confirmed setups fill the fields; a WAIT says so instead of inventing
   levels. User-edited fields are only overwritten on symbol change or via
   the "Use signal levels" button. */
let levelsForSym=null;
let levelsRequestSeq=0;
['orderSL','orderTP','orderTP2'].forEach((id)=>{ const el=document.getElementById(id); if(el)el.addEventListener('input',()=>{ levelsForSym='__manual__'; }); });
function clearTicketLevels(){
  ['orderSL','orderTP','orderTP2'].forEach(id=>{const el=$('#'+id);if(el)el.value='';});
  levelsForSym=null;updateRisk();
}
/* Risk template when the analysis has no confirmed setup for the chosen side: SL 1.5×ATR, TP1 2.5R, TP2 4R
   around the fresh Exness quote (ask for BUY, bid for SELL) or the live price. A protection/sizing aid, not a
   signal — it never picks the direction and every order still needs the bridge preview and confirmation. */
function applyRiskTemplate(sym,sig,why){
  const note=$('#levelsNote');
  const I=bySym[sym],d=(I&&I.d)!=null?I.d:5;
  const spec=state.cfdSpec&&state.cfdSpec.sym===sym?state.cfdSpec:null;
  const quoteAge=spec&&Number.isFinite(spec.quoteAt)?Date.now()-spec.quoteAt:Infinity;
  const fresh=!!spec&&quoteAge>=-5000&&quoteAge<=60000;
  const ref=templateEntry({side:state.side,brokerBid:fresh?spec.bid:null,brokerAsk:fresh?spec.ask:null,livePrice:I&&I.p,readingPrice:sig&&(sig.price??sig.entry)});
  const unit=atrUnitFromReading(sig);
  const lv=ref&&unit?riskTemplateLevels({side:state.side,entry:ref.price,unit,digits:d}):null;
  if(!lv){
    clearTicketLevels();
    if(note)note.textContent=why+' Volatility for a risk template is unavailable right now — enter SL/TP yourself.';
    return false;
  }
  $('#orderSL')&&($('#orderSL').value=lv.sl.toFixed(d));
  $('#orderTP')&&($('#orderTP').value=lv.tp1.toFixed(d));
  $('#orderTP2')&&($('#orderTP2').value=lv.tp2.toFixed(d));
  levelsForSym=sym;
  if(note)note.textContent=why+' Auto-filled a '+state.side+' risk template from the '+ref.source+' '+ref.price.toFixed(d)
    +': SL '+TEMPLATE_STOP_ATR+'×ATR, TP1 '+lv.rr1.toFixed(1)+'R, TP2 '+lv.rr2.toFixed(1)+'R. Not a signal — review the levels, then preview; the bridge rechecks caps, spread and costs.';
  updateRisk();
  if(typeof renderSizePlan==='function')renderSizePlan();
  return true;
}
/* The template follows the BUY/SELL choice; levels the trader typed are kept. */
function refillTicketLevelsForSide(){
  if(levelsForSym==='__manual__'||!state.chart?.sym)return;
  autofillLevels(state.chart.sym);
}
async function autofillLevels(sym){
  loadCalendar().catch(()=>{}); /* scheduled releases for the line above the chart; at most one read in ten minutes */
  const requestId=++levelsRequestSeq;
  const isCurrent=()=>requestId===levelsRequestSeq&&state.chart.sym===sym;
  const note=$('#levelsNote'); if(!note)return;
  try{
    let sig;
    const shown=state.mktScan[sym];
    if(await isCloudflareHostedApp()){
      /* Cloud viewer: the same reading the Markets table shows (this browser first, Shelricktech cloud as labelled fallback). */
      sig=(await hostedSignalBatch([sym]))[0];
      if(!isCurrent())return; /* a slower answer for the previous symbol is stale */
    }else{
      sig=(await localMarketScan(bySym[sym]||{s:sym}));
      if(!isCurrent())return; /* a slower response for the previous symbol is stale */
      /* A market that has just resumed after a pause has no reading yet (closedcandles.js): nothing from before
         the pause may fill the ticket. The PC's server sends a row without a reading; one that is only marked is
         withheld here, by the decision the Markets table uses (withheldReading). */
      sig=(sig&&withheldReading(sig))||sig;
      /* The request itself failed (busy or unreachable), not a market state: keep using the fresh reading the
         chart strip already shows for this market rather than leaving the ticket empty. */
      if((!sig||(sig.error&&!signalState(sig)))&&ticketReadingFresh(shown))sig=shown;
    }
    /* shared: chart strip + markets badges. A cloud-viewer state (stale, no data, unavailable) replaces
       an older reading too, so levels from before a market closed never stay on screen as current. */
    if(sig&&(!sig.error||signalState(sig)))state.mktScan[sym]=sig;
    updateChartLevels();
    if(!sig||sig.error){
      /* The market is closed, paused or has just resumed: levels that came from an earlier reading go with it.
         Levels the trader typed, or took over from the analysis panel, stay (levelsForSym '__manual__'); so does
         everything when the answer merely failed. */
      if(sig&&signalState(sig)==='stale'&&levelsForSym!=='__manual__'){
        ['orderSL','orderTP','orderTP2'].forEach((id)=>{ const el=$('#'+id); if(el)el.value=''; });
        levelsForSym=null; updateRisk();
      }
      const closed=sig&&signalState(sig)==='stale';
      note.textContent=sig&&signalState(sig)&&sig.detail?String(sig.detail):'Live levels unavailable for '+sym+' right now — trying again in 30 seconds.';
      if(!closed)scheduleTicketLevelsRetry(sym); return;
    }
    ticketReadingFp=ticketReadingFingerprint(sym,sig);
    applyTicketLevels(sym,sig);
  }catch(e){ if(!isCurrent())return; if(note)note.textContent='Live levels unavailable for '+sym+' right now — trying again in 30 seconds.'; scheduleTicketLevelsRetry(sym); }
}
/* A reading the ticket may use as it stands: a BUY/SELL/WAIT row (not an error) read in the last 90 seconds. */
function ticketReadingFresh(r){
  if(!r||r.error)return false;
  const at=Number(r.ts||r.at||0);
  return at>0&&Date.now()-at>=-5000&&Date.now()-at<90000;
}
function ticketReadingFingerprint(sym,r){
  return r&&!r.error?[sym,state.side,r.signal,r.entry,r.stop_loss,r.tp1,r.tp2,r.ts||r.at||''].join('|'):'';
}
let ticketReadingFp='',ticketLevelsRetryTimer=null;
function scheduleTicketLevelsRetry(sym){
  clearTimeout(ticketLevelsRetryTimer);
  ticketLevelsRetryTimer=setTimeout(()=>{ if(state.chart.sym===sym&&levelsForSym!=='__manual__')autofillLevels(sym); },30000);
}
/* When a newer reading for the chart's market arrives from any panel, the ticket follows it (typed levels stay). */
function syncTicketLevelsFromChart(sym,r){
  if(!r||r.error||levelsForSym==='__manual__'||!ticketReadingFresh(r))return;
  const fp=ticketReadingFingerprint(sym,r);
  if(!fp||fp===ticketReadingFp)return;
  ticketReadingFp=fp;
  clearTimeout(ticketLevelsRetryTimer);
  applyTicketLevels(sym,r);
}
function applyTicketLevels(sym,sig){
  const note=$('#levelsNote'); if(!note||!sig)return;
  {
    if(levelsForSym==='__manual__'){ /* user/AI applied levels meanwhile — do not stomp */
      note.innerHTML='Ticket levels kept (applied manually / from the AI signal) — <a href="#" id="levelsAgain">use live signal levels instead</a>.';
      const a=$('#levelsAgain'); if(a)a.onclick=(e)=>{ e.preventDefault(); levelsForSym=null; autofillLevels(sym); };
      return;
    }
    if(sig.signal!=='BUY'&&sig.signal!=='SELL'){
      /* No confirmed setup: fill a volatility-based risk template for the side the trader chose (src/levelstemplate.js). */
      applyRiskTemplate(sym,sig,'No confirmed setup for '+sym+' yet ('+(sig.wait_reason||'waiting').toLowerCase().replace(/_/g,' ')+').');
      return;
    }
    const candidate=createSignalLease(sig),candidateState=signalLeaseState(candidate,{symbol:sym,intendedSide:state.side});
    if(!candidateState.valid){
      applyRiskTemplate(sym,sig,(candidateState.status==='EXPIRED'?'EXPIRED':candidateState.status)+' — '+candidateState.reason+' Direction was not changed.');
      return;
    }
    const I=bySym[sym]; const d=(I&&I.d)!=null?I.d:5;
    const f=(v)=> (v!=null&&Number.isFinite(Number(v)))?String(Number(v).toFixed(d)):'';
    const sl=f(sig.stop_loss), t1=f(sig.tp1), t2=f(sig.tp2);
    if($('#orderSL'))$('#orderSL').value=sl;
    if($('#orderTP'))$('#orderTP').value=t1;
    if($('#orderTP2'))$('#orderTP2').value=t2;
    levelsForSym=sym;
    // Only an explicit signal-card selection may choose a direction. Async analysis never flips it.
    const sigEntry=Number(sig.entry),rr1=Number.isFinite(sigEntry)&&Math.abs(sigEntry-Number(sig.stop_loss))>0?Math.abs(Number(sig.tp1)-sigEntry)/Math.abs(sigEntry-Number(sig.stop_loss)):null;
    note.textContent='Levels from live analysis — '+candidate.direction+' · '+(candidate.strength??'unknown')+'% confidence. Analytical references only; no order authorized.'
      +(rr1!=null&&rr1<2&&state.broker?.type==='mt5'?' TP1 is about '+rr1.toFixed(1)+'R; the Exness preview needs at least 2.0 net reward:risk and may refuse it.':'');
    const a=$('#levelsAgain'); if(a)a.onclick=(e)=>{ e.preventDefault(); autofillLevels(sym); };
    updateRisk();
  }
}
function setChartDisplayMode(mode,refresh=true){
  const nextMode=mode==='tv'?'tv':'signal';
  if(nextMode!==chartDisplayMode&&chartSignalPlotPending){chartSignalPlotSeq++;chartSignalPlotPending=false;}
  chartDisplayMode=nextMode;
  store.set('chartDisplayMode',chartDisplayMode);
  const tvHost=$('#tvChart'),signalView=$('#chartSignalView');
  if(tvHost)tvHost.hidden=chartDisplayMode!=='tv';
  if(signalView)signalView.hidden=chartDisplayMode!=='signal';
  $$('#chartModeSwitch [data-chart-mode]').forEach(button=>{
    const active=button.dataset.chartMode===chartDisplayMode;
    button.classList.toggle('active',active);button.setAttribute('aria-pressed',String(active));
  });
  const signalOverlay=$('#chartSignalOverlay');if(signalOverlay)signalOverlay.hidden=true;
  if(!refresh||state.view!=='trade')return;
  if(chartDisplayMode==='tv')tv.mountChart(tvHost,state.chart.sym);
  else refreshChartSignalPlot(true);
  updateChartLevels();
}
async function refreshChartSignalPlot(force=false){
  if(chartDisplayMode!=='signal'||state.view!=='trade')return;
  if(chartSignalPlotPending){
    if(chartSignalPlotSymbol===state.chart.sym)return;
    chartSignalPlotSeq++;chartSignalPlotPending=false;
  }
  const now=Date.now();if(!force&&now-chartSignalPlotAt<45000)return;
  chartSignalPlotAt=now;chartSignalPlotPending=true;
  const seq=++chartSignalPlotSeq,symbol=state.chart.sym,I=bySym[symbol],canvas=$('#chartSignalCanvas'),status=$('#chartSignalStatus');
  chartSignalPlotSymbol=symbol;
  const current=()=>seq===chartSignalPlotSeq&&state.chart.sym===symbol&&chartDisplayMode==='signal';
  if(status)status.textContent='Reading verified '+symbol+' M5 candles and its current signal…';
  try{
    if(!I)throw new Error('Select a supported market to show its signal chart.');
    let reading=state.mktScan[symbol];
    if(!reading||reading.error||!marketCandleFresh(reading.latest_candle_time,5*60000))reading=await localMarketScan(I);
    if(!current())return;
    if(!reading||reading.error)throw new Error(reading&&reading.detail||'No verified signal reading is available for '+symbol+'.');
    state.mktScan[symbol]=reading;updateChartLevels();
    const source=String(reading.data_source||reading.source||'');
    const isExness=/^Exness MT5 local candles/i.test(source);
    const isDeriv=/^Deriv public (candles|candle)/i.test(source);
    if(isExness){
      const reply=await bridge.bridgeHistory(symbol,'M5',160);
      if(!reply||reply.type==='error'||!Array.isArray(reply.candles))throw new Error(reply&&reply.message||'Exness M5 candle history is unavailable.');
      var candles=reply.candles;
    }else if(isDeriv&&DERIV_CODE_MAP[symbol]){
      candles=await candleHistory.fetchCandles(symbol,300,160,{acrossClosures:true});
    }else{
      throw new Error(source.includes('Yahoo')?'This is a daily index fallback; no M5 chart is available from that source.':'No matching intraday candle source for this signal ('+(source||'unknown source')+').');
    }
    if(!current())return;
    if(!Array.isArray(candles)||candles.length<20)throw new Error('Only '+(candles&&candles.length||0)+' verified M5 candles are available; at least 20 are needed to plot this chart.');
    const candle=candles.at(-1),signal=String(reading.signal||'WAIT'),entry=Number(reading.entry),sl=Number(reading.stop_loss),tp=Number(reading.tp1);
    const plotFresh=!!candle&&marketCandleFresh(candle.time,15*60000);
    const fresh=plotFresh&&marketCandleFresh(reading.latest_candle_time,5*60000)&&!isDailyReading(reading)&&(!signalState(reading)||signalState(reading)==='live');
    const directional=signal==='BUY'||signal==='SELL';
    const confirmed=reading.mtf_signal===(signal+'_CONFIRMED');
    const ordered=signal==='BUY'?sl<entry&&entry<tp:tp<entry&&entry<sl;
    const complete=fresh&&directional&&confirmed&&Number.isFinite(entry)&&entry>0&&Number.isFinite(sl)&&sl>0&&Number.isFinite(tp)&&tp>0&&ordered;
    const frame={candles,overlays:{signal:complete?signal:'WAIT',entry:complete?entry:null,sl:complete?sl:null,tp1:complete?tp:null,tp2:complete?reading.tp2:null}};
    const drawn=renderAnnotatedCandlestickChart(canvas,frame,{symbol,timeframe:'M5',showTradeMarkers:true});
    const markerNote=complete?'Fresh confirmed '+signal+' · Entry / SL / TP1 shown on-chart.':!plotFresh?'M5 chart candles are stale · trade markers withheld.':'No fresh confirmed BUY/SELL setup · Entry / SL / TP markers withheld.';
    if(status)status.textContent='Source: '+source+' · M5 verified candles · '+markerNote;
    if(!drawn.drawn&&status)status.textContent=drawn.reason||'Verified M5 chart unavailable.';
  }catch(error){
    if(current()){
      if(canvas){const ctx=canvas.getContext('2d');if(ctx){canvas.width=Math.max(320,canvas.clientWidth||640);canvas.height=378;ctx.clearRect(0,0,canvas.width,canvas.height);ctx.fillStyle='#98a3b6';ctx.font='14px system-ui';ctx.fillText('Signal chart unavailable',18,30);}}
      if(status)status.textContent=String(error&&error.message||'Verified signal chart unavailable.');
    }
  }finally{if(seq===chartSignalPlotSeq)chartSignalPlotPending=false;}
}
function updateChartLevels(){
  const el=document.getElementById('chartLevels'); if(!el)return;
  const I=bySym[state.chart.sym];updateChartSignalOverlay(I);if(!I){ el.innerHTML=''; return; }
  const r=state.mktScan[I.s];
  let out;
  if(!r||r.error){
    /* no reading, or a market that is closed, stale or unavailable: nothing is called live */
    out='<span class="faint">'+(r&&r.detail?escHtml(String(r.detail)):'No confirmed levels yet \u2014 the scan fills entry/SL/TP when timeframes align.')+'</span>';
  }else{
    /* Direction first: Buy, Sell or Wait with the agreement score, then what each timeframe shows now,
       then the levels (a Buy or Sell only) and what was measured for signals of this rule. */
    const raw=scanLevelsHtml(I);
    const levels=raw?raw.replace(/^<div[^>]*>/,'<span>').replace(/<\/div>$/,'</span>'):'';
    const trend=isDailyReading(r)?'':trendWords(r.votes);
    const measured=measuredText(r,{short:true});
    out='<span class="faint">LIVE SIGNAL LEVELS</span>&nbsp; '+readingChip(I.s).html
      +(trend?' <span data-chart-trend title="What the finished candles of each timeframe show at the last 5-minute close. It describes the market now; it does not say that the direction will continue.">now: '+escHtml(trend)+'</span>':'')
      +(levels?' '+levels:' <span class="faint">no entry, stop or target: they come only with a Buy or Sell reading</span>')
      +(measured?' <span class="faint" data-chart-measured title="'+escHtml(measuredText(r)||'')+'">'+escHtml(measured)+'</span>':'')
      +' <span class="faint" data-chart-score-note>% = how strongly the timeframes agree, not the chance of profit</span>';
  }
  out+=chartEventHtml(I.s);
  if(el.dataset.h!==out){ el.innerHTML=out; el.dataset.h=out; }
  syncTicketLevelsFromChart(I.s,r);
}
function updateChartSignalOverlay(I){
  const overlay=$('#chartSignalOverlay');if(!overlay)return;
  if(chartDisplayMode==='signal'||!I){overlay.hidden=true;return;}
  const r=state.mktScan[I.s],source=String(r&&(r.data_source||r.source)||'');
  const set=(kind,title,levels='',note='')=>{
    overlay.hidden=false;overlay.className='chart-signal-overlay '+kind;
    overlay.innerHTML='<div class="chart-signal-title">'+escHtml(title)+'</div>'+(levels?'<div class="chart-signal-levels">'+levels+'</div>':'')+(note?'<span class="chart-signal-note">'+escHtml(note)+'</span>':'');
  };
  if(!r||r.error){set('wait','WAIT · no fresh verified signal');return;}
  if(!/deriv/i.test(source)||/exness|yahoo/i.test(source)||!marketCandleFresh(r.latest_candle_time,5*60000)){
    set('wait','WAIT · signal source is stale or does not match the chart','',source||'No verified source timestamp');return;
  }
  if(r.signal!=='BUY'&&r.signal!=='SELL'){
    set('wait','WAIT · no confirmed BUY / SELL entry');return;
  }
  const entry=Number(r.entry),stop=Number(r.stop_loss),target=Number(r.tp1),buy=r.signal==='BUY';
  if(!(entry>0&&stop>0&&target>0&&(buy?stop<entry&&entry<target:target<entry&&entry<stop))){
    set('wait','WAIT · validated entry / stop / target unavailable');return;
  }
  const price=value=>fmtPx(value,I.d==null?5:I.d),kind=buy?'buy':'sell';
  const levels='<span>ENTRY '+price(entry)+'</span><span>SL '+price(stop)+'</span><span>TP1 '+price(target)+'</span>';
  set(kind,r.signal+' · CONFIRMED DIRECTION',levels,'Fresh Deriv candle analysis · corner label, not a TradingView price-axis line · '+Number(r.confidence||0)+'/100 confluence, not probability');
}
/* The line above the chart: a high-impact release that concerns this market that concerns this market, now or within three hours.
   Without a calendar the line says so: an unknown calendar is not an empty one. */
function chartEventHtml(sym){
  if(!currenciesOf(sym).length)return '';
  const entries=calendarEntries();
  if(entries==null)return state.calAt?' <span class="faint" data-chart-event="unknown" title="'+escHtml(state.calError||'')+'">calendar not available: scheduled releases unknown</span>':'';
  const now=Date.now();
  const x=exposureFor(sym,entries,now,{aheadMin:180});
  if(!x)return '';
  const what=x.events.slice(0,2).map(e=>(e.country||'')+' '+(e.event||'')).join(', ')+(x.events.length>2?' and '+(x.events.length-2)+' more':'');
  return x.phase==='aside'
    ?' <span class="chart-event on" data-chart-event="aside" title="'+escHtml(releaseMeasuredText())+'">Stand aside · '+escHtml(what)+' at '+escHtml(eatStamp(x.t,now))+' · no new trade until '+eatClock(x.until)+' EAT</span>'
    :' <span class="chart-event" data-chart-event="ahead" title="'+escHtml(releaseMeasuredText())+'">High-impact release '+escHtml(eatStamp(x.t,now))+' · '+escHtml(what)+' · no new trade from '+eatClock(x.from)+' EAT</span>';
}
function updateTradeHeader(){
  const I=bySym[state.chart.sym]; if(!I)return;
  const ch=chgOf(I);
  $('#chartPrice').textContent=fmtPx(I.p,I.d);
  const chEl=$('#chartChg');
  chEl.textContent=fmtPct(ch,true);
  chEl.className='mono small '+(ch==null?'':(ch>=0?'up':'down'));
  /* Under BUY the price a buy fills at (ask), under SELL the bid: the fresh Exness quote when the bridge has one,
     otherwise the live public price. */
  const q=state.cfdSpec&&state.cfdSpec.sym===I.s&&Number.isFinite(state.cfdSpec.quoteAt)&&Math.abs(Date.now()-state.cfdSpec.quoteAt)<=60000?state.cfdSpec:null;
  $('#bidPx').textContent=fmtPx(q&&Number(q.ask)>0?Number(q.ask):I.p,I.d);
  $('#askPx').textContent=fmtPx(q&&Number(q.bid)>0?Number(q.bid):I.p,I.d);
  updateRisk();
  const mode=$('#ticketMode');
  const ocTag=state.settings.oneClick?' · 1-click':'';
  if(state.broker?.type==='deriv'){
    const a=state.broker.account||{};
    const demo=!!a.is_virtual||/^VR/i.test(a.loginid||'')||/demo|virtual/i.test(a.account_type||'');
    mode.textContent='Deriv · '+(demo?'DEMO':'REAL')+ocTag; mode.className='badge '+(demo?'demo':'buy');
  }
  else if(state.broker?.type==='mt5'){ const env=state.broker.account?.environment;mode.textContent=env==='demo'?'Exness · DEMO'+(state.settings.oneClick?' · 1-click':' · manual'):env==='real'?'Exness · REAL'+(state.settings.oneClick?' · 1-click':' · manual'):'Exness · mode unverified';mode.className='badge '+(env==='demo'?'demo':env==='real'?'buy':'gray'); }
  else { mode.textContent='No broker'; mode.className='badge gray'; }
  renderResaleNote(I);
  const info=$('#instrInfo');
  const ms=marketStatus(I);
  const rows=[['Market status',ms.label+(ms.detail?' \u00b7 '+ms.detail:'')],
    ['Category',I.c.charAt(0).toUpperCase()+I.c.slice(1)],
    ['Last',fmtPx(I.p,I.d)],
    ['Session change',fmtPct(ch,true)],
    ['Feed','Deriv public · live'],
    ['Contract','1 unit'],['Chart','TradingView']];
  info.innerHTML=rows.map(r=>'<li><span class="k">'+r[0]+'</span><span class="v">'+r[1]+'</span></li>').join('');
}
/* early-exit (resale) guidance for the ticket — family-level, honest, live-verified after buy */
function renderResaleNote(I){
  const el=$('#resaleNote'); if(!el)return;
  el.textContent=!I?'Early exit: UNVERIFIED — select a market for analysis.'
    :'Early exit: UNVERIFIED / BLOCKED. Deriv decides per contract; a symbol family is not proof of resale capability. Exness closes require a current owned position, fresh quote and broker confirmation. No automatic close is available in this release.';
}

function syncSide(){
  const buy=state.side==='BUY';
  $('#sideBuy').classList.toggle('sel-buy',buy);
  $('#sideSell').classList.toggle('sel-sell',!buy);
  const btn=$('#placeOrderBtn');
  btn.textContent='Place '+state.side+' order';
  btn.classList.toggle('buy',buy); btn.classList.toggle('sell',!buy);
}
$('#sideBuy').onclick=()=>{ const changed=state.side!=='BUY'; state.side='BUY'; syncSide(); renderSizePlan(); if(changed)refillTicketLevelsForSide(); };
$('#sideSell').onclick=()=>{ const changed=state.side!=='SELL'; state.side='SELL'; syncSide(); renderSizePlan(); if(changed)refillTicketLevelsForSide(); };
$$('#view-trade .quick-amts button').forEach(b=>b.onclick=()=>{ $('#orderAmount').value=b.dataset.amt; updateRisk(); renderSizePlan(); });
/* duration chips + live settle preview: the time frame is a visible choice,
   never a dropdown silently left on yesterday's value */
function syncDurChips(){
  const v=$('#orderDuration')?$('#orderDuration').value:'';
  $$('#durChips button').forEach(b=>b.classList.toggle('active',b.dataset.dur===v));
}
function durPreviewUpdate(){
  const el=$('#durPreview'); if(!el)return;
  const sym=state.chart.sym; const I=bySym[sym];
  const du=readDurationSel(sym);
  const sel=$('#orderDuration')?$('#orderDuration').value:'';
  const autoNote=sel===''?' (Auto: 15m forex · 5m synthetics)':'';
  const txt='This order settles '+settleText(du)+autoNote+'.'+longLockWarn(du,I);
  if(el.textContent!==txt)el.textContent=txt;
  syncDurChips();
}
$$('#durChips button').forEach(b=>b.onclick=()=>{ const sel=$('#orderDuration'); if(sel)sel.value=b.dataset.dur; durPreviewUpdate(); });
$('#orderDuration').addEventListener('change',()=>durPreviewUpdate());
function updateRisk(){
  const el=$('#riskTxt'); if(!el)return;
  // Public last prices and dollar notional do not establish broker-lot loss.
  // Do not label a balance-based approximation as account-equity risk.
  el.textContent='UNVERIFIED — fresh broker loss, costs, currency and margin calculation required';
  el.className='';
}

['orderAmount','orderSL','orderTP','orderTP2'].forEach(id=>{ const el=$('#'+id); if(el)el.addEventListener('input',updateRisk); });

/* ---------- daily loss guard: cap how much a bad day can cost ---------- */
function histPersist(){ try{ store.set('history',state.history.slice(0,200)); }catch(e){} }
function atHealth(){
  const rows=state.history.filter((h)=>h.at&&h.pl!=null);
  const w=rows.filter((h)=>h.pl>0).length, l=rows.length-w;
  const net=rows.reduce((a,h)=>a+h.pl,0);
  return {n:rows.length,w,l,net};
}
function atHealthHtml(){
  const h=atHealth();
  if(!h.n)return '<span class="tiny faint">Auto-trade record: no closed sniper trades yet.</span>';
  const be=h.w+h.l>0?(h.l/(h.w+h.l)*100).toFixed(0):'—';
  return '<span class="tiny '+(h.net>=0?'up':'down')+'">Auto-trade record: '+h.w+'W / '+h.l+'L \u00b7 net '+fmtMoney(h.net,true)
    +' \u00b7 win rate '+(h.w+h.l?Math.round(h.w/(h.w+h.l)*100):0)+'%</span>'
    +' <span class="tiny faint">(need &gt;'+be+'% just to break even at this payout)</span>';
}
function guardStatusHtml(){
  const day=dayRealized(), L=lossGuardLimit();
  const on=L>0;
  return '<span class="tiny">Today\u2019s closed P&amp;L: <b class="'+(day<0?'down':'up')+'">'+fmtMoney(day,true)+'</b> \u00b7 guard '
    +(on?('at \u2212'+fmtMoney(L)+' \u2192 <b class="'+(lossGuardTripped()?'down':'up')+'">'+(lossGuardTripped()?'TRIPPED \u2014 orders stand down':'active')+'</b>'):
    '<b class="down">OFF \u2014 nothing stops a bad day</b>')
    +'</span>';
}
function guardRecheckAfterClose(){
  if(lossGuardTripped()){
    disableAutoTrade('loss','Daily loss guard hit ('+fmtMoney(dayRealized(),true)+') \u2014 sniper stood down until tomorrow.');
    notify('Daily loss guard hit','Today '+fmtMoney(dayRealized(),true)+' reached your \u2212'+fmtMoney(Math.abs(lossGuardLimit()))+' stop \u2014 sniper stood down until tomorrow.','err'==='err'?{tag:'auto',kind:'err'}:{tag:'auto',kind:'err'});
  }
}
function dayRealized(){
  const d=new Date(); const start=new Date(d.getFullYear(),d.getMonth(),d.getDate()).getTime();
  return state.history.filter((h)=>h.pl!=null&&h.t>=start).reduce((a,h)=>a+h.pl,0);
}
function lossGuardLimit(){ const v=Number(state.settings.lossGuard); return Number.isFinite(v)?v:25; }
function lossGuardTripped(){ const L=lossGuardLimit(); return L>0&&dayRealized()<=-Math.abs(L); }
function guardStopIfTripped(){
  if(!lossGuardTripped())return false;
  toast('Daily loss guard hit','Today '+fmtMoney(dayRealized(),true)+' reached your \u2212'+fmtMoney(Math.abs(lossGuardLimit()))+' stop. New orders stand down until tomorrow (Automation \u2192 Daily loss guard to adjust). Losses cannot be un-made by chasing \u2014 protect the account.','err');
  return true;
}
function beWinRateText(stake,payout){
  stake=Number(stake); payout=Number(payout);
  if(!(payout>stake)||!(stake>0))return '';
  const be=stake/(stake+payout)*100;
  return '\u2265'+be.toFixed(0)+'% of these trades must WIN just to break even \u00b7 pays '+(payout/stake).toFixed(2)+'\u00d7 stake \u2014 size accordingly';
}
{ const lg=$('#lossGuardAmt');
  if(lg&&!lg.__wired){ lg.__wired=true; lg.value=lossGuardLimit();
    lg.addEventListener('change',()=>{ let v=Number(lg.value); if(!Number.isFinite(v)||v<0)v=25; state.settings.lossGuard=v; save(); lg.value=v;
      toast('Daily loss guard',v>0?('Orders stand down at \u2212'+fmtMoney(v)+' closed losses in a day.'):'Guard disabled \u2014 server-side caps remain the only backstop.','ok'); }); } }

function recordConfirmedExecution(fill, signal=null){
  const entry=confirmedEntry(fill,signal);if(!entry)return;
  try{
    const old=JSON.parse(localStorage.getItem(JOURNAL_KEY)||'[]');
    localStorage.setItem(JOURNAL_KEY,JSON.stringify(appendEntry(Array.isArray(old)?old:[],entry)));
  }catch(_){toast('Journal not saved','Broker fill is confirmed, but local storage is unavailable. Inspect MT5 history; do not resend.','warn');}
}
function executionSignalContext(envelope){
  if(!envelope)return null;
  return {side:envelope.signal,entry:envelope.entry,stop_loss:envelope.stop_loss,
    issued_at:Number(envelope.generatedAtMs)/1000,expires_at:Number(envelope.expiresAtMs)/1000,invalidated:Boolean(envelope.invalidatedReason)};
}

async function placeMt5ManualOrder({I,amt,sl,tp}){
  // Owner-authorized local-manual-v1: PC-local app + verified account only; otherwise the READ-ONLY boundary applies.
  if(!localManualAvailable('order',state.broker?.account?.environment))assertExecutionAvailable();
  const acct=state.broker?.account;
  if(state.broker?.type!=="mt5"||!acct||!['demo','real'].includes(acct.environment)||acct.demo!==(acct.environment==='demo')){
    toast('Verified Exness account required','MT5 must explicitly verify whether the connected account is REAL or DEMO before app orders are available.','warn');
    return;
  }
  if(acct.entry_quality_policy!=='protected-entry-v1'||acct.entry_fee_configured!==true){toast('Protected bridge required','Set this account\'s round-trip trading cost once in Sniper Entry → Execution → Trading cost (or update/restart the local MT5 bridge). No order sent.','warn');return;}
  const newsGate=checkHighImpactNewsWindow(getActiveCalendarList(),I.s,{beforeMin:15,afterMin:15});
  if(newsGate.active){toast('WAIT — high-impact news',String(newsGate.title||'A scheduled release is inside the entry exclusion window.')+' No order sent.','warn');return;}
  const demo=acct.demo,environment=demo?'demo':'real',environmentLabel=demo?'DEMO':'REAL';
  const identityKey=getActiveBrokerIdentity().authKey;
  const demoDailyLossOverride=demoDailyLossOverrideActive();
  const intendedSide=state.side;
  const orderKind=($('#orderTypeSelect')?.value||'MARKET').toUpperCase();
  const explicitLotsRaw=parseFloat($('#orderLots')?.value||'');
  const explicitLotsText=$('#orderLots')?.value?.trim()||'';
  if(explicitLotsText!==''&&(!Number.isFinite(explicitLotsRaw)||explicitLotsRaw<=0)){toast('Invalid MT5 lots','Enter positive broker-valid lots, or clear the field to size from USD notional. No order sent.','warn');return;}
  const explicitLots=explicitLotsText===''?null:explicitLotsRaw;
  const maxSlippagePoints=Math.max(1,Math.min(100,parseInt($('#orderSlippage')?.value||'20',10)||20));
  const strictMinVolume=Boolean($('#strictMinLotChk')?.checked);
  const cleanSl=Number.isFinite(sl)&&sl>0?sl:0;
  const cleanTp=Number.isFinite(tp)&&tp>0?tp:0;
  const linkedSignal=$('#linkEntrySignal')?.checked?getOrStampEnvelopeForSymbol(I.s):null;
  if($('#linkEntrySignal')?.checked&&(!linkedSignal||linkedSignal.signal!==intendedSide)){
    toast('WAIT — no matching signal','No valid direction-matched signal is available. Manual-unattributed trading requires explicitly unchecking signal linking. No order sent.','warn');return;
  }
  if(linkedSignal&&(linkedSignal.source!=='Exness MT5 local candles'||linkedSignal.fallback)){toast('WAIT — wrong signal venue','MT5 entries require a signal calculated from the connected Exness candles, not a fallback feed.','warn');return;}
  const signalContext=executionSignalContext(linkedSignal);
  const sizingButton=$('#placeOrderBtn');
  if(sizingButton?.disabled)return;
  const sizingInputs=()=>JSON.stringify([...['#orderAmount','#orderLots','#orderEntryPrice','#orderSL','#orderTP'].map(id=>$(id)?.value),demoDailyLossOverrideActive(),Boolean($('#linkEntrySignal')?.checked)]);
  const sizingSnapshot=sizingInputs();
  let ticketSize=null;
  if(sizingButton)sizingButton.disabled=true;
  try {
    const quote=await freshManualMt5Quote(I.s);
    const price=orderKind==='MARKET'?null:Number($('#orderEntryPrice')?.value);
    if(orderKind!=='MARKET'&&!(Number.isFinite(price)&&price>0))throw new Error('Enter a valid pending trigger price before checking size. No order sent.');
    const sizingQuote=price?{...quote,bid:price,ask:price}:quote;
    const size=checkMt5OrderSize({quote:sizingQuote,side:intendedSide,usdSize:amt,lotSize:explicitLots});
    ticketSize=size;
    if(!size.ok)throw new Error(size.reason+' Use “Review broker minimum lots” in the ticket to explicitly choose a lot size.');
    if(state.chart.sym!==I.s||state.side!==intendedSide||getActiveBrokerIdentity().authKey!==identityKey
      ||!getActiveBrokerIdentity().connected||sizingInputs()!==sizingSnapshot
      ||($('#orderTypeSelect')?.value||'MARKET').toUpperCase()!==orderKind)throw new Error('Account, market, direction or order type changed during sizing. No order sent; review the ticket again.');
  } catch(e) {
    toast('MT5 size needs review',String(e.message||e),'warn');
    return;
  } finally {if(sizingButton)sizingButton.disabled=false;}


  if(cleanSl<=0||cleanTp<=0){toast('Protected entry required','Every new MT5 entry requires broker-side stop-loss AND take-profit. No order sent.','warn');return;}

  if(orderKind!=='MARKET'&&RELEASE_POLICY.executionAvailable!==true&&!localManualAvailable('pending',environment)){
    toast('Market orders only','Pending (limit/stop) orders need the PC-local app with the local-manual-v2 bridge. Switch the ticket to MARKET, or place pending orders directly in MetaTrader 5. No order sent.','warn');
    return;
  }
  if(orderKind!=='MARKET'){
    const entryPrice=parseFloat($('#orderEntryPrice')?.value||'');
    if(!Number.isFinite(entryPrice)||entryPrice<=0){
      toast('Pending trigger price required','Enter a valid limit/stop trigger price for '+orderKind+'.','err');
      return;
    }
    const btnP=$('#placeOrderBtn'),oldP=btnP?btnP.textContent:'';
    if(btnP){btnP.disabled=true;btnP.textContent='Checking '+environmentLabel+' '+orderKind+'…';}
    try{
      const intentId=Date.now().toString(36)+Math.random().toString(36).slice(2,16);
      const pendingOrder={environment,symbol:I.s.replace('/',''),orderType:orderKind,entryPrice,volume:amt,
        lots:explicitLots,strictMinVolume,signalContext,sl:cleanSl,tp:cleanTp};
      // Local manual (v2): fresh bridge preview, then an explicit confirmation of the exact order.
      const pendPreview=await bridge.previewBridgePendingOrder(pendingOrder);
      if(pendPreview?.type!=='pending_preview'||pendPreview.environment!==environment||(RELEASE_POLICY.executionAvailable!==true&&pendPreview.local_manual!==true))throw new Error(pendPreview?.message||'The bridge did not verify a pending preview for the selected account. No order sent.');
      const okP=await askConfirm('Confirm '+environmentLabel+' '+orderKind,
        orderKind+' '+I.s+' · '+pendPreview.lots+' lots @ '+pendPreview.entry_price+' · SL '+pendPreview.sl+' · TP '+pendPreview.tp
        +' · risk '+fmtAcctMoney(pendPreview.risk_amount,pendPreview.currency)+' ('+Number(pendPreview.risk_pct).toFixed(2)+'%) · expiry '+(pendPreview.expiration?new Date(pendPreview.expiration*1000).toLocaleString():'good till cancelled')
        +'. The preview is valid for 30 seconds; the bridge re-checks everything before sending.','Place '+environmentLabel+' pending order');
      if(!okP){toast('Pending order cancelled','Nothing was sent.','ok');return;}
      if(btnP)btnP.textContent='Placing '+environmentLabel+' '+orderKind+'…';
      const pendRes=await bridge.placeBridgePendingOrder({...pendingOrder,previewId:pendPreview.preview_id,intentId,manualConfirmed:true});
      if(pendRes.type!=='pending_placed')throw new Error(pendRes.message||'MT5 pending order was not confirmed.');
      if(typeof recordPlatformAudit==='function')recordPlatformAudit('MANUAL_PENDING',orderKind,{symbol:I.s,ticket:pendRes.ticket,lots:pendRes.lots,entryPrice:pendRes.entry_price,environment});
      toast(environmentLabel+' pending order placed',orderKind+' '+I.s+' · ticket #'+pendRes.ticket+' · '+pendRes.lots+' lots @ '+pendRes.entry_price,'ok');
      notify('Pending order placed',environmentLabel+' '+orderKind+' '+I.s+' · #'+pendRes.ticket+' @ '+pendRes.entry_price,{tag:'mt5-pending',kind:'ok',broker:'MT5',accountMode:environmentLabel,symbol:I.s});
      if(typeof refreshAndRenderPendingOrders==='function')refreshAndRenderPendingOrders();
      await refreshMt5Snapshot(false);
    }catch(e){
      toast('Pending order rejected',String(e.message||e),'err');
    }finally{if(btnP){btnP.disabled=false;btnP.textContent=oldP;}}
    return;
  }

  // One-click stays off unless the generic release ever opens it; local manual orders always preview + confirm.
  const directOneClick=RELEASE_POLICY.executionAvailable===true&&!!state.settings.oneClick&&!isCloudflareReadonlyMode();
  if(cleanSl<=0||cleanTp<=0){
    toast('Stop and target required',environmentLabel+' preview orders require both a valid stop-loss and take-profit (including 1-click execution); no order was sent.','warn');
    return;
  }
  const btn=$('#placeOrderBtn');
  const old=btn?btn.textContent:'';
  if(btn){btn.disabled=true;btn.textContent=directOneClick?('Sending '+environmentLabel+' order…'):('Checking '+environmentLabel.toLowerCase()+' risk…');}
  try{
    if(directOneClick){
      const intentId=Date.now().toString(36)+Math.random().toString(36).slice(2,16);
      const result=await bridge.placeBridgeOrder({environment,symbol:I.s.replace('/',''),side:state.side,volume:amt,lots:explicitLots,strictMinVolume,signalContext,demoDailyLossOverride,maxSlippagePoints,sl:cleanSl,tp:cleanTp,
        direct:true,intentId,manualConfirmed:true});
      if(result.type!=='filled'||result.demo!==demo||result.environment!==environment)throw new Error('The bridge did not verify a fill on the expected '+environmentLabel+' account. Inspect MT5 positions/history before retrying.');
      recordConfirmedExecution(result,linkedSignal);
      if(typeof recordPlatformAudit==='function')recordPlatformAudit('MANUAL_ORDER','MT5_'+state.side,{symbol:I.s,ticket:result.ticket,lots:result.lots,price:result.price,environment});
      const riskSuffix=result.estimated_buffered_risk!=null?(' · buffered risk '+fmtAcctMoney(result.estimated_buffered_risk,result.currency)):'';
      toast(environmentLabel+' order filled',state.side+' '+I.s+' · MT5 ticket '+result.ticket+' · '+result.lots+' lots @ '+fmtPx(result.price,I.d)+riskSuffix,'ok');
      notify('Exness '+environmentLabel+' order filled',state.side+' '+I.s+' · MT5 ticket '+result.ticket+' · '+result.lots+' lots. Close anytime from Open Positions or in MT5.',{tag:'mt5-manual-order',kind:'ok',broker:'MT5',accountMode:environmentLabel,symbol:I.s,direction:state.side,status:'EXECUTED'});
      await refreshMt5Snapshot(false);
      return;
    }
    const preview=await bridge.previewBridgeOrder({environment,symbol:I.s.replace('/',''),side:state.side,volume:amt,lots:explicitLots,strictMinVolume,signalContext,demoDailyLossOverride,sl,tp});
    const gateStatus=$('#entryQualityStatus');if(gateStatus)gateStatus.textContent='TRADE READY at this preview only — broker checks rerun at send. No profit probability implied.';
    if(preview.environment!==environment||preview.demo!==demo||preview.manual_only!==true||(RELEASE_POLICY.executionAvailable!==true&&preview.local_manual!==true))throw new Error('The MT5 preview does not match the verified account mode; no order was sent. Reconnect and inspect the terminal account.');
    if(preview.side!==intendedSide||!Number.isFinite(Number(preview.lots))||Math.abs(Number(preview.lots)-ticketSize.lots)>1e-8)throw new Error('The bridge preview does not match the selected direction/lot size. No order sent. Update the local bridge and review a fresh ticket.');
    const risk=fmtAcctMoney(preview.risk_amount,preview.currency);
    const reward=fmtAcctMoney(preview.reward_amount,preview.currency);
    const margin=fmtAcctMoney(preview.margin,preview.currency);
    const accountLabel=(acct.login||'••••')+' · '+(acct.server||'verified Exness server');
    const accountWarning=demo?'DEMO funds — this order goes to the verified Exness DEMO account.':'REAL MONEY — this sends a market order to the verified Exness REAL account. Losses affect your real balance; check every value below and cancel if anything is unexpected.';
    const details=accountWarning+'\n\n'
      +'Account '+accountLabel+'\n'
      +preview.side+' '+preview.symbol+' · requested notional '+fmtMoney(preview.requested_usd)+' · estimated '+preview.lots+' lots\n'
      +'Actual notional exposure ≈ '+fmtMoney(preview.exposure)+' (not required margin or maximum loss)\n'
      +'Current '+(preview.side==='BUY'?'ask':'bid')+' '+fmtPx(preview.price,I.d)+' · stop '+fmtPx(preview.sl,I.d)+' · target '+fmtPx(preview.tp,I.d)+'\n'
      +'Buffered estimated stop risk '+risk+' ('+Number(preview.risk_pct).toFixed(2)+'% of equity) · target estimate '+reward+' · R:R '+Number(preview.rr).toFixed(2)+' · margin '+margin+'\n\n'
      +(demoDailyLossOverride?'DEMO daily-loss cap override is ON for this order. Other limits remain active.\n':'')
      +(preview.local_manual===true?(localManualLimitsText()||('Local manual limits: at most '+preview.max_lots_per_order+' lots, '+preview.max_risk_pct+'% estimated risk, '+preview.max_daily_loss_pct+'% daily loss.'))+' Pending orders and automatic trading are off.\n':'Protected limits: maximum 0.25% estimated risk including cost reserves, 1% realized daily loss, one account-wide position/pending entry, net estimated reward:risk at least 2.0, spread at most 20% of stop distance. Unknown fee configuration blocks entries. DEMO override cannot bypass these protections. Quote and limits are rechecked by the local MT5 bridge at send time. Preview expires in 30 seconds.\n')
      +'Close positions anytime from Open Positions, Portfolio → Live MT5 positions, or MetaTrader 5. Market orders may slip and a stop does not guarantee the final loss.';
    if(btn)btn.textContent='Waiting for '+environmentLabel+' confirmation…';
    const confirmed=await askConfirm('Confirm Exness '+environmentLabel+' order',details,'Place '+environmentLabel+' order');
    if(!confirmed){toast('Cancelled','No Exness order was sent.');return;}
    if(state.chart.sym!==I.s||state.side!==intendedSide||getActiveBrokerIdentity().authKey!==identityKey
      ||!getActiveBrokerIdentity().connected||sizingInputs()!==sizingSnapshot
      ||($('#orderTypeSelect')?.value||'MARKET').toUpperCase()!==orderKind)throw new Error('Account or ticket changed during confirmation. No order sent; review again.');
    if(btn)btn.textContent='Sending '+environmentLabel+' order…';
    const intentId=Date.now().toString(36)+Math.random().toString(36).slice(2,16);
    const result=await bridge.placeBridgeOrder({environment,symbol:I.s.replace('/',''),side:state.side,volume:amt,lots:explicitLots,strictMinVolume,signalContext,demoDailyLossOverride,maxSlippagePoints,sl:cleanSl,tp:cleanTp,
      previewId:preview.preview_id,intentId,manualConfirmed:true});
    if(result.type!=='filled'||result.demo!==demo||result.environment!==environment)throw new Error('The bridge did not verify a fill on the expected '+environmentLabel+' account. Inspect MT5 positions/history before retrying.');
    recordConfirmedExecution(result,linkedSignal);
    if(typeof recordPlatformAudit==='function')recordPlatformAudit('MANUAL_ORDER','MT5_'+state.side,{symbol:I.s,ticket:result.ticket,lots:result.lots,price:result.price,environment});
    toast(environmentLabel+' order filled',state.side+' '+I.s+' · MT5 ticket '+result.ticket+' · '+result.lots+' lots · buffered risk '+fmtAcctMoney(result.estimated_buffered_risk,result.currency),'ok');
    notify('Exness '+environmentLabel+' order filled',state.side+' '+I.s+' · MT5 ticket '+result.ticket+' · '+result.lots+' lots.',{tag:'mt5-manual-order',kind:'ok',broker:'MT5',accountMode:environmentLabel,symbol:I.s,direction:state.side,status:'EXECUTED'});
    await refreshMt5Snapshot(false);
  }catch(e){
    const message=String(e.message||e);
    const gateStatus=$('#entryQualityStatus');if(gateStatus)gateStatus.textContent='WAIT / NOT SENT: '+message;
    const uncertain=/uncertain|partial or pending/i.test(message);
    const title=uncertain?environmentLabel+' order outcome uncertain':environmentLabel+' order not sent';
    toast(title,message,'err');
    notify(title,message,{tag:'mt5-manual-order',kind:'err'});
  }finally{if(btn){btn.disabled=false;btn.textContent=old;}}
}

async function executeDerivDirect({mode,I,amt,sl,tp,tp2,px,dur}){
  assertExecutionAvailable(); // Retained READ-ONLY boundary: no broker action during historical-code rollback.
  if(isCloudflareReadonlyMode()){toast('Read-only staging','Order execution is disabled on Cloudflare staging.','warn');return false;}
  if(state.broker?.mode==='cloud_readonly'){toast('Read-only session','This Deriv token has Read-only scope; connect with a Trade-scope token on the local app.','warn');return false;}
  const du=dur||derivDurationFor(I.s);
  const side=state.side;
  const btn=$('#placeOrderBtn');
  const old=btn?btn.textContent:'';
  if(btn){btn.disabled=true;btn.textContent='Sending '+side+' order…';}
  try{
    let pos=null;
    if(mode==='proxy'){
      const q=await derivProposal({symbol:I.s,side,amount:amt,duration:du.duration,duration_unit:du.duration_unit});
      const r=await derivConfirm(q.ticket);
      const o=r.order;
      const effDur=(q.quote&&q.quote.duration!=null)?{duration:q.quote.duration,duration_unit:q.quote.duration_unit}:du;
      pos={ id:Date.now()+'_p'+o.contract_id, sym:I.s, side, amt,
        entry:px, sl:sl==null||isNaN(sl)?null:sl, tp1:tp==null||isNaN(tp)?null:tp, tp2:tp2==null||isNaN(tp2)?null:tp2,
        t:Date.now(), broker:'deriv', contract_id:o.contract_id, payout:o.payout,
        dur:effDur, flags:{proxy:true, env:r.environment, demo:!!r.demo} };
      notify('Trade opened',(r.demo?'DEMO · ':'REAL · ')+'Deriv proxy '+side+' '+I.s+' · stake '+fmtMoney(o.stake)+' · payout '+fmtMoney(o.payout)+' · contract #'+o.contract_id+'.',{tag:'trade',kind:'ok'});
      toast('Order filled',(r.demo?'DEMO ':'REAL ')+side+' '+fmtMoney(o.stake)+' '+I.s+' · payout '+fmtMoney(o.payout),'ok');
    }else if(mode==='pat_server'){
      const q=await patCall(()=>patProposal(state.broker,{symbol:I.s,side,amount:amt,duration:du.duration,duration_unit:du.duration_unit}));
      const r=await patConfirm(q.ticket);
      const o=r.order;
      const effDur=(q.quote&&q.quote.duration!=null)?{duration:q.quote.duration,duration_unit:q.quote.duration_unit}:du;
      if(o.balance_after!=null){ state.balance=Number(o.balance_after); updateKpis(); updateSessionInfo(); renderPatAccounts(); }
      const isDemo=/demo|virtual/i.test(state.broker?.account?.account_type||'');
      pos={ id:Date.now()+'_s'+o.contract_id, sym:I.s, side, amt,
        entry:px, sl:sl==null||isNaN(sl)?null:sl, tp1:tp==null||isNaN(tp)?null:tp, tp2:tp2==null||isNaN(tp2)?null:tp2,
        t:Date.now(), broker:'deriv', contract_id:o.contract_id, payout:o.payout,
        buy_price:o.buy_price||amt, settleAt:Date.now()+effDur.duration*(effDur.duration_unit==='m'?60000:effDur.duration_unit==='h'?3600000:effDur.duration_unit==='d'?86400000:1000),
        dur:effDur, flags:{pat_server:true} };
      notify('Trade opened',(isDemo?'DEMO · ':'REAL · ')+'Deriv PAT '+side+' '+I.s+' · stake '+fmtMoney(o.buy_price||amt)+' · payout '+fmtMoney(o.payout)+' · contract #'+o.contract_id+'.',{tag:'trade',kind:'ok'});
      toast('Order filled',(isDemo?'DEMO ':'REAL ')+side+' '+fmtMoney(o.buy_price||amt)+' '+I.s+(o.balance_after!=null?(' · balance '+fmtMoney(Number(o.balance_after))):'')+' · settles in '+effDur.duration+' '+effDur.duration_unit,'ok');
    }else{
      const onceId=Date.now().toString(36)+Math.random().toString(36).slice(2,8);
      const g=await api('/api/deriv/order',{method:'POST',body:{symbol:I.s,amount:amt,side,duration:du.duration,duration_unit:du.duration_unit,once:onceId},headers:{'x-deriv-pat':state.broker.pat,'x-deriv-appid':state.broker.appId||''}});
      const gate=await g.json().catch(()=>({}));
      if(!g.ok)throw new Error(gate.detail||gate.error||'Order rejected by server-side risk limits');
      const dsym=(INSTRUMENT_MAP[I.s]||{}).deriv; if(!dsym)throw new Error('No Deriv symbol mapped for '+I.s);
      const pr=await derivWsProposal(state.broker.appId,state.broker.pat,{derivSymbol:dsym,side,amount:amt,duration:du.duration,duration_unit:du.duration_unit});
      const o=await derivWsBuy(state.broker.appId,state.broker.pat,pr.id,pr.ask_price);
      const acct=state.broker?.account||{};
      const isDemo=!!acct.is_virtual||/^VR/i.test(acct.loginid||'');
      pos={ id:Date.now()+'_d'+o.contract_id, sym:I.s, side, amt,
        entry:px, sl:sl==null||isNaN(sl)?null:sl, tp1:tp==null||isNaN(tp)?null:tp, tp2:tp2==null||isNaN(tp2)?null:tp2,
        t:Date.now(), broker:'deriv', contract_id:o.contract_id, payout:o.payout,
        dur:{duration:du.duration,duration_unit:du.duration_unit}, flags:{pat:true} };
      api('/api/deriv/fill',{method:'POST',body:{kind:'open',contract_id:o.contract_id,stake:o.buy_price},headers:{'x-aurum-user':state.user||'local'}}).catch(()=>{});
      notify('Trade opened',(isDemo?'DEMO · ':'REAL · ')+'Deriv '+side+' '+I.s+' · stake '+fmtMoney(o.stake||amt)+' · payout '+fmtMoney(o.payout)+' · '+du.duration+du.duration_unit+' contract.',{tag:'trade',kind:'ok'});
      toast('Order filled',(isDemo?'DEMO ':'REAL ')+side+' '+fmtMoney(amt)+' '+I.s+' · payout '+fmtMoney(o.payout),'ok');
    }
    state.positions.push(pos); save();
    renderNavCounts(); renderPortfolio();
    return true;
  }catch(e){
    const msg=String(e.message||e);
    toast('Order not placed',msg,'err');
    notify('Order failed',msg,{tag:'trade',kind:'err'});
    return false;
  }finally{if(btn){btn.disabled=false;btn.textContent=old;}}
}

async function placeOrder(){
  if(!(state.broker?.type==='mt5'&&localManualAvailable('order',state.broker?.account?.environment)))assertExecutionAvailable(); // READ-ONLY boundary except the owner-authorized local manual scope.
  if(isCloudflareReadonlyMode()){
    toast('Read-only staging','Cloudflare staging is analysis-only. It cannot request trade quotes, buy, or close Deriv contracts. Use the PC-local app for Exness.','warn');
    return;
  }
  if(state.broker?.mode==='cloud_readonly'){
    toast('Read-only session','This Deriv token has Read-only scope; connect with a Trade-scope token on http://127.0.0.1:8788/app.','warn');
    return;
  }
  if(guardStopIfTripped())return;
  const I=bySym[state.chart.sym];
  if(!I){toast('Market unavailable','Select a supported chart symbol before placing an order.','warn');return;}
  const amt=parseFloat($('#orderAmount').value);
  if(!amt||amt<1){ toast('Invalid amount','Enter at least $1 to place an order.','err'); return; }
  if(typeof preValidateManualTicketDirection==='function'){
    const dirGate=await preValidateManualTicketDirection(I.s,state.side);
    if(!dirGate.ok){
      toast('Order blocked · Signal direction changed',dirGate.reason,'err');
      notify('AI Trade Supervisor blocked stale order',dirGate.reason,{tag:'sup-block',kind:'err',symbol:I.s,status:'INVALIDATED'});
      return;
    }
  }
  const sl=parseFloat($('#orderSL').value), tp=parseFloat($('#orderTP').value), tp2=parseFloat($('#orderTP2').value);
  if(state.broker?.type==='mt5'){
    if(!['demo','real'].includes(state.broker.account?.environment)||state.broker.account?.demo!==(state.broker.account?.environment==='demo')){
      toast('Verified account mode required','MT5 has not verified whether this is a REAL or DEMO account. Refresh/reconnect before placing any order.','warn');return;
    }
    await placeMt5ManualOrder({I,amt,sl,tp});return;
  }
  /* index CFDs route ONLY through Exness — never Deriv */
  if(I.c==='indices'&&state.broker?.type!=='mt5'){
    toast('Index CFDs need Exness','Connect your Exness/MT5 bridge first (Automation → MT5 bridge). Index CFDs are not orderable on Deriv — probe-verified.','err');
    return;
  }
  const px=I.p;
  if(px==null){ toast('No live price',I.s+' has no live quote yet — wait for the feed or pick another symbol.','err'); return; }
  if(!isNaN(sl)&&state.side==='BUY'&&sl>=px){ toast('Invalid stop','Stop-loss must be below the entry for a BUY.','err'); return; }
  if(!isNaN(sl)&&state.side==='SELL'&&sl<=px){ toast('Invalid stop','Stop-loss must be above the entry for a SELL.','err'); return; }

  /* Broker gate: Deriv (1-click or confirmation modal) or Exness MT5 path. */
  const dh=state.derivHealth;
  const proxyReady=!!(dh&&dh.authorized&&dh.tradingEnabled);
  if(!proxyReady&&!state.broker){
    const hint=dh&&dh.tokenSet?' The server proxy has a token but trading is OFF — set DERIV_TRADING_ENABLED=true in the server .env.':'';
    toast('Trading locked','Connect your Deriv account (PAT or Classic token) or Exness (MT5 bridge) to place orders. Live markets stay available for analysis.'+hint,'err');
    notify('Trading locked','No broker connected — connect Deriv or Exness from the Connect screen or Automation.',{tag:'trade',kind:'err'});
    return;
  }
  if(!proxyReady&&state.broker?.type==='deriv'&&state.balance!=null&&amt>state.balance){
    toast('Insufficient balance','Deriv balance is '+fmtMoney(state.balance)+'.','err'); return;
  }
  /* fail fast on the server's stake cap instead of after the quote */
  const lim=(state.broker&&state.broker.limits)||(dh&&dh.limits)||null;
  if(state.broker&&lim&&amt>lim.maxStakeUsd){
    toast('Over server limit','Stake $'+amt.toFixed(2)+' exceeds the server-side limit of $'+lim.maxStakeUsd+' per trade.','err'); return;
  }

  const dur=readDurationSel(I.s);
  if(proxyReady){
    if(state.settings.oneClick)await executeDerivDirect({mode:'proxy',I,amt,sl,tp,tp2,px,dur});
    else openTradeModal({mode:'proxy',I,amt,sl,tp,tp2,px,dur});
    return;
  }
  if(state.broker?.type==='deriv'){
    const mode=state.broker.mode==='pat_server'?'pat_server':'pat';
    if(state.settings.oneClick)await executeDerivDirect({mode,I,amt,sl,tp,tp2,px,dur});
    else openTradeModal({mode,I,amt,sl,tp,tp2,px,dur});
    return;
  }
  toast('Trading locked','No supported broker execution path is available. Connect Deriv or Exness MT5 on http://127.0.0.1:8788/app.','warn');
  return;
}

/* ---------- Deriv trade confirmation modal (trading is OFF until this) ---------- */
let tmCtx=null, tmUnsub=null;
function tmClose(){
  $('#tmModal').classList.remove('open');
  tmUnsub&&tmUnsub(); tmUnsub=null; tmCtx=null;
}
async function openTradeModal({mode,I,amt,sl,tp,tp2,px,dur}){
  if(isCloudflareReadonlyMode()){toast('Read-only staging','Order quotes and execution are disabled on Cloudflare staging.','warn');return;}
  const dh=state.derivHealth||{};
  const du=dur||derivDurationFor(I.s);
  tmCtx={mode,I,amt,sl,tp,tp2,px,dur:du,ticket:null,side:state.side};
  $('#tmSymbol').textContent=I.s;
  const sideEl=$('#tmSide'); sideEl.textContent=state.side; sideEl.className=state.side==='BUY'?'b-buy':'b-sell';
  $('#tmStake').textContent=fmtMoney(amt);
  $('#tmDuration').textContent='requesting '+durHuman(du)+' · settles '+settleText(du)+'…';
  $('#tmBE').textContent='—';
  $('#tmPayout').textContent='—';
  $('#tmLive').textContent=fmtPx(px,I.d);
  $('#tmLimits').textContent=(dh.limits?('stake ≤ $'+dh.limits.maxStakeUsd+' · open ≤ '+dh.limits.maxOpenTrades+' · daily loss ≤ $'+dh.limits.dailyLossLimitUsd):(state.broker&&state.broker.limits?('stake ≤ $'+state.broker.limits.maxStakeUsd+' · open ≤ '+state.broker.limits.maxOpenTrades+' · daily loss ≤ $'+state.broker.limits.dailyLossLimitUsd):'—'));
  const env=$('#tmEnv');
  const demo=mode==='proxy'?!!dh.demo:/demo|virtual/i.test(state.broker?.account?.account_type||'');
  env.textContent=demo?'DEMO (Deriv virtual)':'LIVE (Deriv real)';
  env.className='badge '+(demo?'demo':'live');
  const acctEl=$('#tmAccount');
  if(acctEl){
    const a=(state.broker&&state.broker.account)||{};
    acctEl.textContent=(demo?'DEMO':'REAL')+' · '+(a.currency||'USD')+' · …'+String(a.account_id||'').slice(-4);
  }
  $('#tmGate').classList.add('hidden');
  $('#tmHint').textContent=mode==='pat_server'
    ?'Server checks your risk limits, then fetches a live quote from Deriv’s official API with your PAT (held only in this server’s memory). The FINAL quote is fetched the instant you press Confirm — the payout may differ slightly from the one shown. Your browser never sends the order.'
    :mode==='proxy'
    ?'Server-side quote via /api/deriv — your token never leaves the server. Nothing is executed until you press Confirm.'
    :'Classic token: quote and buy run from your browser over the official Deriv WebSocket (Deriv blocks datacenter servers). Nothing is executed until you press Confirm.';
  const okBtn=$('#tmConfirm'); okBtn.disabled=true; okBtn.textContent='Fetching quote…';
  $('#tmModal').classList.add('open');

  /* live price over the WS relay (real ticks) */
  tmUnsub&&tmUnsub();
  tmUnsub=tickFeed(I.s,(t)=>{ if(t&&t.quote!=null)$('#tmLive').textContent=fmtPx(t.quote,I.d); });

  if(mode==='pat_server'){
    try{
      const q=await patCall(()=>patProposal(state.broker,{symbol:I.s,side:state.side,amount:amt,duration:du.duration,duration_unit:du.duration_unit}));
      if(!tmCtx||tmCtx.mode!=='pat_server')return;
      tmCtx.ticket=q.ticket;
      $('#tmPayout').textContent=fmtMoney(q.quote.payout)+' ('+q.quote.currency+')';
      $('#tmPayout').textContent=fmtMoney(q.quote.payout)+' ('+q.quote.currency+')';
      $('#tmBE').textContent=beWinRateText(amt,q.quote.payout);
      $('#tmStake').textContent=fmtMoney(q.quote.stake);
      $('#tmBE').textContent=beWinRateText(q.quote.stake,q.quote.payout);
      const qdu={duration:q.quote.duration,duration_unit:q.quote.duration_unit};
      $('#tmDuration').textContent=durHuman(qdu)+' contract · settles '+settleText(qdu)+(q.quote.clamped&&q.quote.requested?(' · auto-adjusted from '+q.quote.requested.duration+q.quote.requested.unit+' to match Deriv’s range for '+I.s):'')
        +(q.quote.lineup_note?(' ⚠ '+q.quote.lineup_note):'')+longLockWarn(qdu,I);
      okBtn.disabled=false; okBtn.textContent='Confirm trade';
    }catch(e){
      const g=$('#tmGate'); g.classList.remove('hidden');
      g.innerHTML='<b>'+escHtml(String(e.code||'Quote failed'))+'</b><br>'+escHtml(String(e.message||e))
        +(/duration/i.test(String(e.message||e))?'<br><span class="faint">Pick a different duration in the order ticket and try again.</span>':'')
        +(isNoSessionErr(e)?'<br><button class="btn sm" id="tmRetry" style="margin-top:8px">Reconnect &amp; retry</button>':'');
      const rb=$('#tmRetry');
      if(rb)rb.onclick=async()=>{ rb.disabled=true; rb.textContent='Reconnecting…'; tmClose(); try{await patHeal();}catch(_){} placeOrder(); };
      okBtn.textContent='Quote unavailable';
    }
  }else if(mode==='proxy'){
    try{
      const q=await derivProposal({symbol:I.s,side:state.side,amount:amt,duration:du.duration,duration_unit:du.duration_unit});
      if(!tmCtx||tmCtx.mode!=='proxy')return; /* modal closed while awaiting */
      tmCtx.ticket=q.ticket;

      $('#tmBE').textContent=beWinRateText(amt,q.quote.payout);
      $('#tmStake').textContent=fmtMoney(q.quote.stake);
      const qdu2=(q.quote.duration!=null)?{duration:q.quote.duration,duration_unit:q.quote.duration_unit}:du;
      $('#tmDuration').textContent=durHuman(qdu2)+' contract · settles '+settleText(qdu2)+longLockWarn(qdu2,I);
      okBtn.disabled=false; okBtn.textContent='Confirm trade';
    }catch(e){
      const g=$('#tmGate'); g.classList.remove('hidden');
      g.innerHTML='<b>'+escHtml(String(e.code||'Quote failed'))+'</b><br>'+escHtml(String(e.message||e))+(e.hint?'<br><span class="faint">'+escHtml(e.hint)+'</span>':'')+(/duration/i.test(String(e.message||e))?'<br><span class="faint">Pick a different duration in the order ticket and try again.</span>':'');
      okBtn.textContent='Quote unavailable';
    }
  }else{
    okBtn.disabled=false; okBtn.textContent='Confirm trade';
  }
}
$('#tmCancel').onclick=tmClose;
$('#tmModal').addEventListener('click',(e)=>{ if(e.target===$('#tmModal'))tmClose(); });
$('#tmConfirm').onclick=async ()=>{
  if(isCloudflareReadonlyMode()){tmClose();toast('Read-only staging','Order execution is disabled on Cloudflare staging.','warn');return;}
  const t=tmCtx; if(!t)return;
  const okBtn=$('#tmConfirm'); okBtn.disabled=true; okBtn.textContent='Sending…';
  const g=$('#tmGate'); g.classList.add('hidden');
  try{
    let pos=null;
    if(t.mode==='proxy'){
      const r=await derivConfirm(t.ticket);
      const o=r.order;
      pos={ id:Date.now()+'_p'+o.contract_id, sym:t.I.s, side:t.side, amt:t.amt,
        entry:t.px, sl:isNaN(t.sl)?null:t.sl, tp1:isNaN(t.tp)?null:t.tp, tp2:isNaN(t.tp2)?null:t.tp2,
        t:Date.now(), broker:'deriv', contract_id:o.contract_id, payout:o.payout,
        dur:{duration:t.dur.duration,duration_unit:t.dur.duration_unit},
        flags:{proxy:true, env:r.environment, demo:!!r.demo} };
      notify('Trade opened',(r.demo?'DEMO · ':'')+'Deriv proxy '+t.side+' '+t.I.s+' · stake '+fmtMoney(o.stake)+' · payout '+fmtMoney(o.payout)+' · contract #'+o.contract_id+'.',{tag:'trade',kind:'ok'});
      toast('Order filled',(r.demo?'DEMO ':'')+t.side+' '+fmtMoney(o.stake)+' '+t.I.s+' · payout '+fmtMoney(o.payout),'ok');
    }else if(t.mode==='pat_server'){
      const r=await patConfirm(t.ticket);
      const o=r.order;
      if(o.balance_after!=null){ state.balance=Number(o.balance_after); updateKpis(); updateSessionInfo(); renderPatAccounts(); } /* authoritative deduction from Deriv */
      pos={ id:Date.now()+'_s'+o.contract_id, sym:t.I.s, side:t.side, amt:t.amt,
        entry:t.px, sl:isNaN(t.sl)?null:t.sl, tp1:isNaN(t.tp)?null:t.tp, tp2:isNaN(t.tp2)?null:t.tp2,
        t:Date.now(), broker:'deriv', contract_id:o.contract_id, payout:o.payout,
        buy_price:o.buy_price||t.amt, settleAt:Date.now()+t.dur.duration*(t.dur.duration_unit==='m'?60000:t.dur.duration_unit==='h'?3600000:t.dur.duration_unit==='d'?86400000:1000),
        dur:{duration:t.dur.duration,duration_unit:t.dur.duration_unit},
        flags:{pat_server:true} };
      notify('Trade opened',(state.broker.account?.account_type==='demo'?'DEMO · ':'')+'Deriv PAT '+t.side+' '+t.I.s+' · stake '+fmtMoney(o.buy_price||t.amt)+' · payout '+fmtMoney(o.payout)+' · contract #'+o.contract_id+'.',{tag:'trade',kind:'ok'});
      toast('Order filled',t.side+' '+fmtMoney(o.buy_price||t.amt)+' '+t.I.s+(o.balance_after!=null?(' · balance '+fmtMoney(Number(o.balance_after))):'')+' · settles in '+t.dur.duration+' '+t.dur.duration_unit,'ok');
    }else{
      /* server risk gate first — limits enforced before anything moves */
      const onceId=Date.now().toString(36)+Math.random().toString(36).slice(2,8);
      const g=await api('/api/deriv/order',{method:'POST',body:{symbol:t.I.s,amount:t.amt,side:t.side,duration:t.dur.duration,duration_unit:t.dur.duration_unit,once:onceId},headers:{'x-deriv-pat':state.broker.pat,'x-deriv-appid':state.broker.appId||''}});
      const gate=await g.json().catch(()=>({}));
      if(!g.ok)throw new Error(gate.detail||gate.error||'Order rejected by server-side risk limits');
      const dsym=(INSTRUMENT_MAP[t.I.s]||{}).deriv; if(!dsym)throw new Error('No Deriv symbol mapped for '+t.I.s);
      const pr=await derivWsProposal(state.broker.appId,state.broker.pat,{derivSymbol:dsym,side:t.side,amount:t.amt,duration:t.dur.duration,duration_unit:t.dur.duration_unit});
      const o=await derivWsBuy(state.broker.appId,state.broker.pat,pr.id,pr.ask_price);
      pos={ id:Date.now()+'_d'+o.contract_id, sym:t.I.s, side:t.side, amt:t.amt,
        entry:t.px, sl:isNaN(t.sl)?null:t.sl, tp1:isNaN(t.tp)?null:t.tp, tp2:isNaN(t.tp2)?null:t.tp2,
        t:Date.now(), broker:'deriv', contract_id:o.contract_id, payout:o.payout,
        dur:{duration:t.dur.duration,duration_unit:t.dur.duration_unit}, flags:{pat:true} };
      api('/api/deriv/fill',{method:'POST',body:{kind:'open',contract_id:o.contract_id,stake:o.buy_price},headers:{'x-aurum-user':state.user||'local'}}).catch(()=>{});
      notify('Trade opened','Deriv '+t.side+' '+t.I.s+' · stake '+fmtMoney(o.stake||t.amt)+' · payout '+fmtMoney(o.payout)+' · '+t.dur.duration+t.dur.duration_unit+' contract.',{tag:'trade',kind:'ok'});
      toast('Order filled',t.side+' '+fmtMoney(t.amt)+' '+t.I.s+' · payout '+fmtMoney(o.payout),'ok');
    }
    state.positions.push(pos); save();
    renderNavCounts(); renderPortfolio();
    tmClose();
  }catch(e){
    g.classList.remove('hidden');
    g.innerHTML='<b>Order not placed</b><br>'+escHtml(String(e.message||e));
    okBtn.disabled=false; okBtn.textContent='Confirm trade';
    notify('Order failed',String(e.message||e),{tag:'trade',kind:'err'});
  }
};

/* ---------- Deriv proxy health pill (topbar) ---------- */
/* Cloud + PC are one workspace in two places. The cloud viewer has no broker
   proxy, so the same pill names the place instead of asking a route that is
   disabled by design (and reporting it as "offline"). */
function showCloudViewerMode(){
  state.derivHealth={state:'offline'};
  const dot=$('#derivDot'), txt=$('#derivText'), pill=$('#derivPill');
  if(dot)dot.style.background='var(--text-3,#666)';
  if(txt)txt.textContent='Cloud · view only';
  if(pill)pill.title='Shelricktech cloud viewer: live public prices and analysis, viewable anywhere. Orders, accounts and Exness/MT5 are available only in the PC app.';
  const mode=$('#aboutMode'); if(mode)mode.textContent='Cloud viewer · read-only';
  const trading=$('#aboutTrading'); if(trading)trading.textContent='Not available here · use the PC app';
  const analysis=$('#aboutAnalysis'); if(analysis)analysis.textContent='Deriv markets: this browser, from Deriv public candles · indices: Shelricktech cloud';
}
async function refreshDerivPill(){
  if(isCloudflareReadonlyMode()){ showCloudViewerMode(); return; }
  const h=await derivHealth();
  state.derivHealth=h;
  const dot=$('#derivDot'), txt=$('#derivText');
  if(!dot||!txt)return;
  const st=h.state||'offline';
  const envTag=h.environment==='demo'?'DEMO':(h.environment||'');
  if(st==='authorized'){ dot.style.background='var(--green)'; txt.textContent='proxy · '+envTag+(h.tradingEnabled?'':' (trading off)'); }
  else if(st==='connecting'||st==='authenticating'){ dot.style.background='var(--amber,#f59e0b)'; txt.textContent='proxy · connecting…'; }
  else if(st==='not_configured'){ dot.style.background='var(--text-3,#666)'; txt.textContent='proxy · not configured'; }
  else { dot.style.background='var(--text-3,#666)'; txt.textContent='proxy · '+st; }
  $('#derivPill').title='Deriv proxy: '+st+(h.authorized?' · authorized':'')+(h.environment?' · '+h.environment:'')+(h.missing&&h.missing.length?' · missing '+h.missing.join(', '):'')+' (token is server-side only)';
}
refreshDerivPill();
setInterval(refreshDerivPill,30000);

$('#placeOrderBtn').onclick=placeOrder;


/* ================================================================
   PORTFOLIO
   ================================================================ */
/* Settings → AI keys: today's server-side AI spend against the cap (read-only GET). */
function fetchAiBudget(){
  if(typeof fetch!=='function')return; // jsdom / very old browsers
  api('/api/signals/usage',{headers:{'x-aurum-user':state.user||'local'}})
    .then(r=>r.ok?r.json():Promise.reject())
    .then(u=>{ const t=$('#aiBudgetTxt'); if(t)t.textContent='Spent today: $'+Number(u.cost||0).toFixed(2)+' / $'+Number(u.cap||0).toFixed(2); })
    .catch(()=>{});
}
function renderNavCounts(){
  const n=state.positions.length;
  const el=$('#navPosCount');
  if(el){el.textContent=n;el.style.display=n?'grid':'none';}
  const sniper=$('#navSniperCount');if(sniper){sniper.textContent=sniperWatchSymbols.size;sniper.style.display=sniperWatchSymbols.size?'grid':'none';}
}
function isBinaryPos(p){ return !!(p.contract_id&&(p.external||(p.flags&&(p.flags.pat_server||p.flags.pat)))); }
function posPl(p){
  if(p.settling)return null;
  /* Deriv binaries: use Deriv's own live valuation (bid − buy). Marking a
     binary to spot with the CFD formula is meaningless — a $10 stake is
     escrowed, not lost, and returns as payout or 0 at expiry. */
  if(isBinaryPos(p))return (p.liveProfit!=null&&Number.isFinite(Number(p.liveProfit)))?Number(p.liveProfit):null;
  const I=bySym[p.sym]; if(!I||I.p==null)return null;
  const dir=p.side==='BUY'?1:-1;
  const v=((I.p-p.entry)/p.entry)*p.amt*dir;
  return Number.isFinite(v)?v:null; /* a NaN/Infinity here would poison equity + open P&L */
}
async function closeWithBroker(p,exitPx,reason){
  assertExecutionAvailable(); // Retained READ-ONLY boundary: no broker action during historical-code rollback.
  if(isCloudflareReadonlyMode()){
    toast('Read-only staging','Cloudflare staging cannot close or manage Deriv contracts. Use the Deriv platform directly for any open position; Exness remains PC-local.','warn');
    return;
  }
  const I=bySym[p.sym];
  try{
    if(p.broker==='deriv'&&p.flags?.proxy){
      /* closed through the secure server proxy (env-token path) */
      const res=await api('/api/deriv/close',{method:'POST',body:{contract_id:p.contract_id}});
      const data=await res.json().catch(()=>({}));
      if(!res.ok)throw new Error(data.detail||data.error||'Deriv proxy close failed');
      closePosition(p,data.result?.sold_for??exitPx,true);
      notify('Trade closed',(reason||'Position closed')+' · sold for '+fmtMoney(data.result?.sold_for),{tag:'trade',kind:'ok'});
    }else if(p.broker==='deriv'&&(p.flags?.pat_server||(p.external&&state.broker?.mode==='pat_server'))&&state.broker?.mode==='pat_server'){
      try{
        const r=await patClose(p.contract_id,p.amt);
        closePosition(p,r.result?.sold_for??exitPx,true);
        notify('Trade closed',(reason||'Position closed')+' · sold for '+fmtMoney(r.result?.sold_for),{tag:'trade',kind:'ok'});
      }catch(ex){
        /* Deriv refuses resale on many short binaries [InvalidToSell] — explain
           instead of failing: the settle watcher books the result at expiry. */
        if(/InvalidToSell|not offered|resale/i.test(String(ex.message||ex))){
          p.canSell=false; p.closeOnUnlock=true; save(); renderPortfolio();
          toast('Force close queued',p.sym+' has a broker-reported resale restriction. Shelricktech cannot guarantee closure timing or losses. Automatic broker transactions are unavailable in this analysis-only release. Broker restrictions may persist; no close time or outcome is guaranteed.',{kind:'warn'});
          notify('Force close queued',p.sym+' — resale refused. Shelricktech cannot guarantee closure; broker transactions are disabled in this release.',{tag:'trade',kind:'warn'});
          return;
        }
        if(/RateLimit|rate limit|sell_throttled/i.test(String(ex.message||ex)+' '+String(ex.code||''))){
          p.closeOnUnlock=true; save();
          toast('Deriv is limiting sells','Sell requests are capped per second on Deriv. '+p.sym+' has a pending legacy close request. Shelricktech cannot guarantee timing or losses; broker transactions remain disabled.',{kind:'warn'});
          return;
        }
        throw ex;
      }
    }else if(p.broker==='deriv'&&state.broker?.type==='deriv'){
      const g=await api('/api/deriv/close',{method:'POST',body:{contract_id:p.contract_id},headers:{'x-deriv-pat':state.broker.pat,'x-deriv-appid':state.broker.appId||'','x-aurum-user':state.user||'local'}});
      const gate=await g.json().catch(()=>({}));
      if(!g.ok)throw new Error(gate.detail||gate.error||'Close rejected');
      const sold=await derivWsSell(state.broker.appId,state.broker.pat,p.contract_id);
      api('/api/deriv/fill',{method:'POST',body:{kind:'close',contract_id:p.contract_id,pnl:Number(sold.price)-Number(p.amt||0)},headers:{'x-aurum-user':state.user||'local'}}).catch(()=>{});
      closePosition(p,sold?.price??exitPx,true);
      notify('Trade closed',(reason||'Position closed')+' · sold for '+fmtMoney(sold?.price),{tag:'trade',kind:'ok'});
    }else if(p.broker==='hfm'){
      toast('Legacy HFM record','This saved record is not linked to Exness. Check its original broker terminal; no close was sent and the record was not cleared.','warn');
      return;
    }else{
      closePosition(p,exitPx,true);
      notify('Trade closed',reason||('Position '+p.sym+' closed.'),{tag:'trade',kind:'ok'});
    }
  }catch(e){
    toast('Close failed',String(e.message||e),'err');
    notify('Close failed',p.sym+' — '+String(e.message||e),{tag:'trade',kind:'err'});
  }
}
function closePosition(p,exitPx,silent){
  const I=bySym[p.sym];
  const px=exitPx!=null?exitPx:(I&&I.p!=null?I.p:null);
  const pl=(px!=null)?((px-p.entry)/p.entry)*p.amt*(p.side==='BUY'?1:-1):null;
  const wasAuto=!!(p.flags&&p.flags.at);
  state.history.unshift({sym:p.sym,side:p.side,amt:p.amt,entry:p.entry,exit:px,pl,t:Date.now(),broker:p.broker||null,at:wasAuto});
  state.positions=state.positions.filter(x=>x.id!==p.id);
  histPersist(); guardRecheckAfterClose();
  save(); renderNavCounts(); renderPortfolio(); updateKpis();
  if(wasAuto){
    /* loss-streak guard counts Exness/CFD closes too (Deriv settlements count in
       the contract watcher) — 3 straight sniper losses stand it down per brakes */
    if(atSession){
      if(pl!=null&&pl<0){
        atSession.consecLosses=(atSession.consecLosses||0)+1;
        if(atSession.consecLosses>=3){
          atSession.consecLosses=0;
          if(atCfg().brakes==='stop'){
            disableAutoTrade('loss','3 losses in a row — stood down (loss guard)');
            notify('Sniper stood down','3 sniper losses in a row. Auto-trade is disarmed — review the Sniper record and re-arm when ready.',{tag:'auto',kind:'warn'});
          }else{
            notify('3 sniper losses in a row','Still running per your runs-until-stopped setting — watch the Sniper record; the server-side caps remain.',{tag:'auto',kind:'warn'});
          }
        }
      }else if(pl!=null&&pl>0)atSession.consecLosses=0;
    }
    atCheckProfit();
  }
  if(!silent)toast('Position closed',p.sym+' · P&L '+fmtMoney(pl,true),pl==null?'':(pl>=0?'ok':'err'));
}
async function closePosWithConfirm(p){
  const lockedNote=(p.canSell===false)?'\n\nDeriv last reported a resale restriction. Shelricktech cannot guarantee closure timing or losses; no broker transactions are available in this release.':'';
  if(state.settings.confirmClose){
    const ok=await askConfirm('Close position?','Close '+p.sym+' '+p.side+' '+fmtMoney(p.amt)+' at market?'+lockedNote,'Close');
    if(!ok)return;
  }
  await closeWithBroker(p,null,null);
}
function posRow(p){
  const I=bySym[p.sym], pl=posPl(p), up=pl!=null&&pl>=0;
  const bin=isBinaryPos(p);
  const tr=document.createElement('tr');
  let currentCol,slCol,closeCol;
  if(bin){
    /* Deriv binary: stake escrowed → payout or 0 at expiry. Show Deriv's live
       valuation + expiry countdown. Resale only when Deriv allows it. */
    const durLbl=p.dur?(p.dur.duration+p.dur.duration_unit):'';
    const settle=p.settleAt?('settles '+new Date(p.settleAt).toTimeString().slice(0,8)+(durLbl?' · '+durLbl+' contract':'')):'awaiting expiry';
    currentCol='<td class="num mono tiny faint" data-exp="'+escHtml(p.id)+'" title="Countdown to Deriv settlement. Until resale unlocks, Deriv itself will not accept an early close — the result books automatically at settlement.">'+escHtml(settle)+'<div data-expin="'+escHtml(p.id)+'" class="faint"></div></td>';
    const tgtState=p.targetHit?'<span class="badge gray" style="color:var(--amber)">TARGET HIT — settles automatically</span>'
      :(p.profitTarget?('<span class="tiny faint">target +$'+escHtml(p.profitTarget)+(p.canSell===false?' · alerts only (Deriv-locked)':' · auto-close when resale unlocks')+'</span>'):'');
    slCol='<td class="num mono tiny faint">payout '+fmtMoney(p.payout||((p.buy_price||p.amt)*1.9))+' if win'
      +(p.canSell===false?'<div class="tiny faint" style="margin-top:2px">Deriv-locked · rides to expiry</div>':'')
      +(p.closeOnUnlock?'<div class="badge" data-unqueue="'+escHtml(p.id)+'" title="Force close is queued — it closes automatically the instant Deriv unlocks resale. Click to cancel and let it ride to settlement." style="color:var(--amber);margin-top:4px;cursor:pointer">FORCE QUEUED — auto-closes when Deriv unlocks ✕</div>':'')
      +(tgtState?'<div style="margin-top:2px">'+tgtState+'</div>':'')
      +'<div style="display:flex;gap:4px;align-items:center;margin-top:4px">'
      +'<input class="input mono" data-ptarget="'+escHtml(p.id)+'" type="number" step="0.5" min="0.5" placeholder="+$" value="'+escHtml(p.profitTarget||'')+'" style="width:64px;padding:2px 6px;font-size:11px" title="Alert + auto-close at this profit (if Deriv allows resale)">'
      +'</div></td>';
    closeCol='<td class="num"><button class="btn sm danger pos-close">Close</button></td>';
  }else{
    currentCol='<td class="num mono" data-px="'+escHtml(p.sym)+'">'+fmtPx(I?I.p:null,I?I.d:4)+'</td>';
    slCol='<td class="num mono tiny faint">'+(p.sl?fmtPx(p.sl,I?I.d:4):'—')+' / '+(p.tp1?fmtPx(p.tp1,I?I.d:4):(p.tp?fmtPx(p.tp,I?I.d:4):'—'))+'</td>';
    closeCol='<td class="num"><button class="btn sm danger pos-close">Close</button></td>';
  }
  tr.innerHTML=
    '<td><div class="sym-cell"><div class="sym-avatar">'+p.sym.replace(/[^A-Z0-9]/g,'').slice(0,3)+'</div><div><div class="sym-name">'+escHtml(p.sym)+'</div><div class="sym-full">'+(bin?(p.external?'synced from your Deriv account':'Deriv binary · stake held'):dateStr(p.t))+'</div></div></div></td>'+
    '<td><span class="badge '+(p.side==='BUY'?'buy':'sell')+'">'+escHtml(p.side)+'</span></td>'+
    '<td class="num mono">'+fmtMoney(p.amt)+'</td>'+
    '<td class="num mono">'+fmtPx(p.entry,I?I.d:4)+'</td>'+
    currentCol+
    '<td class="num pl-pos '+(pl==null?'':(up?'up':'down'))+'" data-pnl="'+escHtml(p.id)+'">'+(pl==null?(bin?'·':'—'):fmtMoney(pl,true))+'</td>'+
    slCol+
    closeCol;
  const uq=tr.querySelector('[data-unqueue]');
  if(uq)uq.onclick=()=>{ p.closeOnUnlock=false; save(); renderPortfolio(); toast('Force close cancelled',p.sym+' will ride to settlement and the result books automatically.','ok'); };
  const cb=tr.querySelector('.pos-close');
  if(cb){
    cb.title=(p.canSell===false)?'Deriv last reported no resale on this contract — clicking still tries, and if refused it rides to expiry with the result booked automatically.':'Sell this contract back at the current bid.';
    cb.disabled=!!p.__selling;
    cb.onclick=()=>{
      if(p.__selling)return;
      p.__selling=true; cb.disabled=true;
      Promise.resolve(closePosWithConfirm(p)).catch(()=>{}).finally(()=>{ setTimeout(()=>{ p.__selling=false; if(cb.isConnected)cb.disabled=false; },1200); });
    };
  }
  const ti=tr.querySelector('[data-ptarget]');
  if(ti)ti.onchange=()=>{
    const v=parseFloat(ti.value);
    p.profitTarget=(Number.isFinite(v)&&v>0)?v:null; p.targetHit=false;
    save();
    if(p.profitTarget)toast('Profit target set',p.sym+' — you will be alerted at +'+fmtMoney(p.profitTarget)+(p.canSell?' and it will close automatically.':' (Deriv locks this contract to expiry — you will still be alerted).'), 'ok');
  };
  return tr;
}
function renderPortfolio(){
  const body=$('#posBody'); body.innerHTML='';
  state.positions.forEach(p=>body.appendChild(posRow(p)));
  $('#posEmpty').classList.toggle('hidden',state.positions.length>0);
  $('#posWrap').classList.toggle('hidden',state.positions.length===0);
  const hb=$('#histBody'); hb.innerHTML='';
  /* Today listed; past days collapsed into one summary row each (click expands) */
  const todayKey=new Date().toDateString();
  const days=new Map();
  state.history.slice(0,120).forEach(h=>{
    const k=new Date(h.t).toDateString();
    if(!days.has(k))days.set(k,[]);
    days.get(k).push(h);
  });
  const expanded=state.histExpanded=state.histExpanded||new Set();
  [...days.entries()].forEach(([k,rows])=>{
    const isToday=k===todayKey;
    const net=rows.reduce((a,h)=>a+(h.pl||0),0);
    const wins=rows.filter(h=>(h.pl||0)>=0).length;
    if(!isToday&&!expanded.has(k)&&days.size>1){
      const sr=document.createElement('tr');
      sr.className='hist-day';
      sr.style.cursor='pointer';
      sr.innerHTML='<td colspan="7" class="tiny"><span class="faint mono">'+new Date(rows[0].t).toLocaleDateString(undefined,{day:'2-digit',month:'short',year:'numeric'})+'</span> · <b>'+rows.length+' trade'+(rows.length===1?'':'s')+'</b> · '+wins+'W/'+(rows.length-wins)+'L · net <b class="'+(net>=0?'up':'down')+'">'+fmtMoney(net,true)+'</b> <span class="faint">(tap to expand)</span></td>';
      sr.onclick=()=>{ expanded.has(k)?expanded.delete(k):expanded.add(k); renderPortfolio(); };
      hb.appendChild(sr);
      if(!expanded.has(k))return;
    }
    rows.forEach(h=>{
      const I=bySym[h.sym]||{d:2};
      const tr=document.createElement('tr');
      tr.innerHTML='<td class="tiny faint mono">'+dateStr(h.t)+'</td><td><b>'+escHtml(h.sym)+'</b></td>'+
        '<td><span class="badge '+(h.side==='BUY'?'buy':'sell')+'">'+escHtml(h.side)+'</span></td>'+
        '<td class="num mono">'+fmtMoney(h.amt)+'</td>'+
        '<td class="num mono">'+fmtPx(h.entry,I.d)+'</td>'+
        '<td class="num mono">'+fmtPx(h.exit,I.d)+'</td>'+
        '<td class="num pl-pos '+(h.pl==null?'':(h.pl>=0?'up':'down'))+'">'+fmtMoney(h.pl,true)+'</td>';
      hb.appendChild(tr);
    });
  });
  $('#histEmpty').classList.toggle('hidden',state.history.length>0);
  $('#histWrap').classList.toggle('hidden',state.history.length===0);
  updatePortfolioLive();
}
const plFlash={};
function flashEl(el,dir){
  if(!el)return;
  const c=dir>=0?'flash-up':'flash-down';
  el.classList.remove('flash-up','flash-down');
  void el.offsetWidth;
  el.classList.add(c);
  setTimeout(()=>el.classList.remove(c),700);
}
/* human expiry format: 45s / 74m / 25h 9m / 1d 3h — never a bare "1510m"
   that reads like 15 minutes (the exact misread this fixes) */
function expiresFmt(s){
  if(s<60)return s+'s';
  const m=Math.ceil(s/60);
  if(m<90)return m+'m';
  const h=Math.floor(s/3600), rm=Math.round((s%3600)/60);
  if(h<48)return h+'h '+rm+'m';
  return Math.floor(h/24)+'d '+(h%24)+'h';
}
function paintExpiries(){
  state.positions.forEach((p)=>{
    if(!isBinaryPos(p)||!p.settleAt||p.settled)return;
    const ex=document.querySelector('[data-expin="'+p.id+'"]');
    if(ex){ const s=Math.max(0,Math.round((p.settleAt-Date.now())/1000)); ex.textContent='expires in '+expiresFmt(s); }
  });
}
/* tick every second on its own timer — the countdown must visibly move even
   when the market feed stalls or the painter loop is busy */
setInterval(()=>{ try{ if(state.view==='portfolio')paintExpiries(); }catch(e){} },1000);
const mt5ClosingTickets=new Set();
async function closeMt5BrokerPosition(p,skipConfirm=false){
  const localManualClose=localManualAvailable('close',state.broker?.account?.environment);
  if(!localManualClose)assertExecutionAvailable(); // READ-ONLY boundary except the owner-authorized local manual scope.
  if(localManualClose)skipConfirm=false; // Local manual scope: every close is explicitly confirmed.
  if(isCloudflareReadonlyMode()){
    toast('Read-only staging','Cloudflare staging cannot close Exness positions. Use http://127.0.0.1:8788/app or MT5 directly.','warn');
    return false;
  }
  const acct=state.broker?.account;
  if(state.broker?.type!=='mt5'||!acct||!['demo','real'].includes(acct.environment)||acct.demo!==(acct.environment==='demo')){
    toast('Verified Exness account required','Reconnect Exness so MT5 verifies REAL or DEMO mode before closing from the app.','warn');
    return false;
  }
  const ticket=Number(p?.ticket);
  if(!Number.isInteger(ticket)||ticket<=0||mt5ClosingTickets.has(ticket))return false;
  const environment=acct.environment, envLabel=environment.toUpperCase();
  if(!skipConfirm&&(state.settings.confirmClose||localManualClose)){
    const ok=await askConfirm('Close Exness '+envLabel+' position?','Close MT5 #' + ticket + ' · ' + (p.side||'') + ' ' + (p.symbol||'') + ' · ' + fmtPx(Number(p.volume),2) + ' lots at market?','Close #' + ticket);
    if(!ok)return false;
  }
  mt5ClosingTickets.add(ticket);
  renderMt5BrokerPositions();
  try{
    const intentId='close_'+ticket+'_'+Date.now().toString(36)+Math.random().toString(36).slice(2,10);
    const res=await bridge.closeBridgeOrder({ticket,environment,intentId,manualConfirmed:true});
    if(res?.type!=='closed')throw new Error('Bridge did not confirm close for MT5 #' + ticket + '.');
    const pl=Number.isFinite(Number(res.profit))?Number(res.profit):(Number.isFinite(Number(p.profit))?Number(p.profit):null);
    state.history.unshift({
      sym:res.symbol||p.symbol||'MT5', side:res.side||p.side||'BUY',
      amt:Number(res.volume||p.volume||0), entry:Number(res.entry||p.price||0)||null,
      exit:Number(res.price)||null, pl, t:Date.now(), broker:'mt5', ticket, at:false
    });
    histPersist(); guardRecheckAfterClose(); save();
    toast(envLabel+' position closed','MT5 #'+ticket+' '+String(res.symbol||p.symbol||'')+' closed @ '+fmtPx(Number(res.price),5)+(pl!=null?(' · P&L '+fmtAcctMoney(pl,res.currency||acct.currency,true)):''),'ok');
    notify('Exness '+envLabel+' position closed','MT5 #'+ticket+' '+String(res.symbol||p.symbol||'')+' closed.',{tag:'mt5-close',kind:'ok'});
    await refreshMt5Snapshot(false);
    renderPortfolio(); updateKpis();
    return true;
  }catch(e){
    const msg=String(e.message||e);
    toast('MT5 close failed',msg,'err');
    notify('MT5 close failed','#'+ticket+' — '+msg,{tag:'mt5-close',kind:'err'});
    return false;
  }finally{
    mt5ClosingTickets.delete(ticket);
    renderMt5BrokerPositions();
  }
}
async function closeAllMt5BrokerPositions(){
  assertExecutionAvailable(); // Retained READ-ONLY boundary: no broker action during historical-code rollback.
  const list=Array.isArray(state.mt5LivePositions)?state.mt5LivePositions.slice():[];
  if(!list.length)return;
  if(state.settings.confirmClose){
    const ok=await askConfirm('Close all MT5 positions?','Flatten '+list.length+' open Exness MT5 position(s) at market?','Close all MT5');
    if(!ok)return;
  }
  for(const p of list){
    await closeMt5BrokerPosition(p,true);
  }
}
{ const mca=$('#mt5CloseAllBtn'); if(mca)mca.onclick=()=>void closeAllMt5BrokerPositions(); }
function renderMt5BrokerPositions(){
  const card=$('#mt5PositionsCard'); if(!card)return;
  const active=state.broker?.type==='mt5';
  card.style.display=active?'block':'none';
  if(!active)return;
  const meta=$('#mt5PositionsMeta'), body=$('#mt5PositionsBody'), empty=$('#mt5PositionsEmpty'), wrap=$('#mt5PositionsWrap'), closeAll=$('#mt5CloseAllBtn');
  const list=state.mt5LivePositions;
  if(closeAll)closeAll.classList.toggle('hidden',!Array.isArray(list)||!list.length);
  if(meta){
    if(state.mt5SnapshotFailed)meta.textContent=state.mt5LastSnapshotAt?'Latest refresh failed; showing last confirmed MT5 snapshot.':'MT5 refresh failed; no live position snapshot is available.';
    else if(!Array.isArray(list))meta.textContent='Waiting for the first live MT5 account/positions snapshot.';
    else meta.textContent='Live Exness snapshot · '+list.length+' open position'+(list.length===1?'':'s')+' · refreshed '+(state.mt5LastSnapshotAt?new Date(state.mt5LastSnapshotAt).toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit',second:'2-digit'}):'—')+' · auto-refresh every '+Math.round(MT5_SNAPSHOT_REFRESH_MS/1000)+'s';
  }
  if(!body||!empty||!wrap)return;
  body.innerHTML='';
  if(!Array.isArray(list)){
    wrap.classList.add('hidden'); empty.classList.remove('hidden');
    empty.textContent='Live MT5 positions are not available yet. Use Refresh MT5 or reconnect the bridge.';
    return;
  }
  if(!list.length){
    wrap.classList.add('hidden'); empty.classList.remove('hidden');
    empty.textContent='MT5 reports no currently open positions.';
    return;
  }
  empty.classList.add('hidden'); wrap.classList.remove('hidden');
  const currency=state.broker?.account?.currency||'';
  body.innerHTML=list.map(p=>{
    const t=Number(p.ticket);
    const closing=mt5ClosingTickets.has(t);
    return '<tr><td class="mono tiny">'+escHtml(String(p.ticket??'—'))+'</td><td><b>'+escHtml(String(p.symbol||'—'))+'</b></td><td>'+escHtml(String(p.side||'—'))+'</td><td class="num mono">'+fmtPx(p.volume==null?null:Number(p.volume),2)+'</td><td class="num mono">'+fmtPx(p.price==null?null:Number(p.price),5)+'</td><td class="num mono">'+escHtml(fmtAcctMoney(p.profit,currency,true))+'</td><td class="num mono">'+fmtPx(p.sl==null?null:Number(p.sl),5)+'</td><td class="num mono">'+fmtPx(p.tp==null?null:Number(p.tp),5)+'</td><td class="num"><button type="button" class="btn sm danger mt5-pos-close" data-mt5-ticket="'+escHtml(String(p.ticket??''))+'"'+(closing?' disabled':'')+'>'+(closing?'Closing…':'Close')+'</button></td></tr>';
  }).join('');
  body.querySelectorAll('.mt5-pos-close').forEach(btn=>{
    btn.onclick=()=>{
      const tk=Number(btn.getAttribute('data-mt5-ticket'));
      const found=list.find(item=>Number(item.ticket)===tk);
      if(found)void closeMt5BrokerPosition(found,false);
    };
  });
}
function updatePortfolioLive(){
  paintExposureReconcile();
  renderMt5BrokerPositions();
  state.positions.forEach(p=>{
    const el=$('[data-pnl="'+p.id+'"]');
    if(el){ const pl=posPl(p); if(pl!=null){ el.textContent=fmtMoney(pl,true); el.className='num pl-pos '+(pl>=0?'up':'down');
      if(plFlash[p.id]!=null&&plFlash[p.id]!==pl)flashEl(el,pl-plFlash[p.id]);
      plFlash[p.id]=pl;
    } else if(isBinaryPos(p)){ el.textContent='·'; el.className='num faint'; } }
    if(isBinaryPos(p)){
      paintExpiries();
      return; /* binaries are never marked to spot */
    }
    const I=bySym[p.sym];
    const cur=$$('#posBody [data-px="'+p.sym+'"]').find(td=>td.closest('tr').querySelector('[data-pnl]').dataset.pnl===p.id);
    if(cur&&I)cur.textContent=fmtPx(I.p,I.d);
  });
  const connected=!!state.broker, isMt5=state.broker?.type==='mt5';
  const acct=state.broker?.account||{}, bal=state.balance;
  const mt5Pos=Array.isArray(state.mt5LivePositions)?state.mt5LivePositions:null;
  const mt5Pl=mt5Pos?mt5Pos.reduce((sum,p)=>sum+(Number.isFinite(Number(p.profit))?Number(p.profit):0),0):null;
  const binSum=state.positions.filter(isBinaryPos).reduce((acc,p)=>acc+((p.liveProfit!=null&&Number.isFinite(Number(p.liveProfit)))?Number(p.liveProfit):0),0);
  const appPl=(openPl()==null&&binSum)?binSum:(openPl()!=null?openPl()+binSum:null);
  const pl=isMt5?mt5Pl:(connected?appPl:(state.positions.length?appPl:null));
  setText('#pfBalance',connected?(isMt5?fmtAcctMoney(bal,acct.currency):fmtMoney(bal)):'Not connected');
  const equity=isMt5?acct.equity:(bal!=null?bal+(pl||0):null);
  setText('#pfEquity',connected?(isMt5?fmtAcctMoney(equity,acct.currency):fmtMoney(equity)):'Not connected');
  setText('#pfEquityDelta',connected?(pl==null?'—':(isMt5?fmtAcctMoney(pl,acct.currency,true):fmtMoney(pl,true))):'—');
  setText('#pfPl',pl==null?'—':(isMt5?fmtAcctMoney(pl,acct.currency,true):fmtMoney(pl,true)));
  $('#pfPl').className='value '+(pl==null?'':(pl>=0?'up':'down'));
  if(pl!=null){ if(plFlash.__kpi!=null&&plFlash.__kpi!==pl)flashEl($('#pfPl'),pl-plFlash.__kpi); plFlash.__kpi=pl; }
  setText('#pfPlCount',isMt5?(mt5Pos?mt5Pos.length+' MT5 position'+(mt5Pos.length===1?'':'s'):'MT5 positions unavailable'):state.positions.length+' app position'+(state.positions.length===1?'':'s'));
  setText('#pfClosed',state.history.length);
  const closed=state.history.filter(h=>h.pl!=null);
  const wins=closed.filter(h=>h.pl>0).length;
  setText('#pfClosedSub',closed.length? (wins/closed.length*100).toFixed(0)+'% win rate':'—');
}
const openPl=()=>{
  const vals=state.positions.map((p)=>{ const v=posPl(p); return (v!=null&&Number.isFinite(v))?v:null; });
  if(vals.some(v=>v==null))return vals.some(v=>v!=null)?vals.reduce((a,v)=>a+(v||0),0):null;
  return vals.reduce((a,v)=>a+v,0);
};
$('#closeAllBtn').onclick=async()=>{
  if(!state.positions.length)return;
  const binLocked=state.positions.filter((p)=>isBinaryPos(p)&&p.canSell===false).length;
  const ok=state.settings.confirmClose
    ? await askConfirm('Close all?',binLocked
        ?('Flatten '+state.positions.length+' position(s)? '+binLocked+' Deriv contract(s) do not allow resale right now — the sell is tried, and any refusal QUEUES a force close that executes the instant Deriv unlocks (settlement books the result otherwise).')
        :'Flatten '+state.positions.length+' open position(s) at market?','Close all')
    : true;
  if(!ok)return;
  state.positions.slice().forEach(p=>closeWithBroker(p,null,null));
  toast('Closing','Sent for '+state.positions.length+' position(s) — locked contracts will report as riding to expiry.','ok');
};
function setText(sel,v){ const el=$(sel); if(el)el.textContent=v; }
function updateKpis(){
  const connected=!!state.broker;
  const isMt5=state.broker?.type==='mt5';
  const acct=state.broker?.account||{};
  const mt5Pos=Array.isArray(state.mt5LivePositions)?state.mt5LivePositions:null;
  const mt5Pl=mt5Pos?mt5Pos.reduce((sum,p)=>sum+(Number.isFinite(Number(p.profit))?Number(p.profit):0),0):null;
  const pl=isMt5?mt5Pl:openPl();
  if(!connected){
    setText('#kpiValue','Not connected');
    setText('#kpiValueDelta','—');
    setText('#kpiValueDeltaLabel','broker equity');
    setText('#kpiPl','—');
    setText('#kpiPlCount',state.positions.length+' app position'+(state.positions.length===1?'':'s'));
    setText('#kpiMargin','Not connected');
    setText('#kpiMarginSub','connect Deriv or Exness');
  }else{
    const bal=state.balance;
    const value=isMt5?fmtAcctMoney(acct.equity,acct.currency):fmtMoney(bal);
    setText('#kpiValue',value);
    setText('#kpiValueDelta',pl==null?'—':(isMt5?fmtAcctMoney(pl,acct.currency,true):fmtMoney(pl,true)));
    setText('#kpiValueDeltaLabel',isMt5?'MT5 floating P&L':'broker equity');
    const vdelta=$('#kpiValueDelta'); if(vdelta)vdelta.className='v '+(pl==null?'':(pl>=0?'up':'down'));
    setText('#kpiPl',pl==null?'—':(isMt5?fmtAcctMoney(pl,acct.currency,true):fmtMoney(pl,true)));
    const ple=$('#kpiPl'); if(ple)ple.className='value '+(pl==null?'':(pl>=0?'up':'down'));
    setText('#kpiPlCount',isMt5?(mt5Pos?mt5Pos.length+' live MT5 position'+(mt5Pos.length===1?'':'s'):'MT5 positions unavailable'):state.positions.length+' app position'+(state.positions.length===1?'':'s'));
    setText('#kpiMargin',isMt5?fmtAcctMoney(acct.margin_free,acct.currency):fmtMoney(bal));
    setText('#kpiMarginSub',isMt5?'MT5 free margin':bal!=null?'broker balance':'—');
  }
  const closed=state.history.filter(h=>h.pl!=null);
  const wins=closed.filter(h=>h.pl>0).length;
  if(closed.length){
    setText('#kpiWin',(wins/closed.length*100).toFixed(0)+'%');
    setText('#kpiWinSub',wins+'W / '+(closed.length-wins)+'L last '+closed.length);
  }else{ setText('#kpiWin','—'); setText('#kpiWinSub','No closed trades yet'); }
}

/* ================================================================
   READ-ONLY COMMAND CENTRE
   ================================================================ */
function renderConnectionSummary(){
  const feedState=feed.feedStatus();
  const feedLabel=$('#feedText')?.textContent||('Deriv feed · '+feedState);
  const proxy=state.derivHealth?.state||'unknown';
  const el=$('#connectionDetails'); if(el)el.textContent='Market feed: '+feedLabel+'. Broker proxy: '+proxy+'. Credentials are server-side and are not displayed. Manage connections in this existing Settings section.';
  const stamp=$('#marketStatusUpdated'); if(stamp)stamp.textContent='Status checked '+timeStr(Date.now());
}
let sccStripWired=false;
function paintSniperCommandStrip(){
  const countsEl=document.getElementById('sccStripCounts'),timesEl=document.getElementById('sccStripTimes'),stateEl=document.getElementById('sccStripState');
  if(!countsEl)return;
  if(!sniperCommand){countsEl.textContent='Scanner not started yet.';return;}
  const sc=sniperCommand.store.getSnapshot().scanner,now=Date.now();
  const tally={BUY:0,SELL:0,WAIT:0,'DATA UNAVAILABLE':0,'PROVIDER ERROR':0,UNSUPPORTED:0,STALE:0,SCANNING:0,QUEUED:0,EXPIRED:0};
  for(const r of sc.rows){try{const s=sniperRowStatus(r,now);if(s in tally)tally[s]++;}catch(_e){}}
  countsEl.textContent=sc.selected.length+' markets watched · BUY '+tally.BUY+' · SELL '+tally.SELL+' · WAIT '+tally.WAIT+' · Stale '+tally.STALE+' · Unavailable '+(tally['DATA UNAVAILABLE']+tally['PROVIDER ERROR']+tally.UNSUPPORTED);
  if(stateEl)stateEl.textContent=sc.scanning?'scanning…':sc.paused?'paused':sc.running?'monitoring':'idle';
  if(timesEl)timesEl.textContent='Last scan '+(sc.finishedAt?new Date(sc.finishedAt).toLocaleTimeString():'—')+(sc.nextAt?' · next check '+new Date(sc.nextAt).toLocaleTimeString():'');
  /* Volume Intelligence strip (Volume Analysis Engine): declared-kind tally across the same rows —
     no extra requests. Deriv rows read 'unavailable' honestly until a volume-bearing feed serves them. */
  const volEl=document.getElementById('volStripCounts');
  if(volEl){
    const tally={exchange:0,tick:0,estimated:0,unavailable:0,none:0,stale:0};
    for(const r of sc.rows){try{const v=r.decision?.volume;if(!v)tally.none++;else if(v.kind in tally)tally[v.kind]++;else tally.unavailable++;if(v?.stale)tally.stale++;}catch(_e){tally.none++;}}
    volEl.textContent='Volume intelligence · exchange '+tally.exchange+' · tick '+tally.tick+' · estimated (tick-count) '+tally.estimated+' · unavailable '+tally.unavailable+(tally.none?' · no block '+tally.none:'')+(tally.stale?' · stale '+tally.stale:'');
  }
}
function renderOverview(){
  const pv=$('#ovProvenance');if(pv)pv.textContent=mccProvenance();
  updatePortfolioLive();
  renderBestPick();
  renderConnectionSummary();
  refreshCommandCentre();
  /* The Sniper Command Centre scanner starts with the dashboard (2026-12-30 repair): signals are
     produced from first load, not only after visiting its page. The start is deferred a few seconds
     until the dashboard has settled (and cancelled by goto() if the user leaves first) so boot-time
     surfaces are not starved; once running it keeps scanning across views, and the strip mirrors it. */
  try{const c=ensureSniperCommand();if(c){
    if(c.store.getSnapshot().scanner.running){/* already scanning */}
    else if(sccStartTimer===null){sccStartTimer=setTimeout(()=>{sccStartTimer=null;try{ensureSniperCommand()?.start();paintSniperCommandStrip();}catch(_e){}},4000);}
    if(!sccStripWired){sccStripWired=true;c.store.subscribe(()=>paintSniperCommandStrip());}
    paintSniperCommandStrip();
  }}catch(_e){}
}

/* ================================================================
   AUTOMATION (Deriv + Exness bridge only)
   ================================================================ */
const DEFAULT_BOTS=[
 {name:'Digit Over 6 — Pair',desc:'Rises-falls style digit strategy with a fixed stake and a hard stop-loss after 3 losses.',risk:'MEDIUM',type:'over/under',armed:false},
 {name:'Even/Odd Momentum',desc:'Follows even/odd streaks on Volatility indexes with capped recovery.',risk:'MEDIUM',type:'even/odd',armed:false},
 {name:'Crash 1000 Spike Catcher',desc:'Buys into Crash 1000 pullbacks using RSI divergence on M1 candles.',risk:'LOW',type:'trend',armed:false},
 {name:'V75 Martingale Ladder',desc:'Classic doubling recovery on Volatility 75. High risk — can drain a balance fast.',risk:'HIGH',type:'recovery',armed:false}
];
if(!state.bots)state.bots=DEFAULT_BOTS.map(b=>Object.assign({},b));
function renderBots(){
  const g=$('#botGrid'); g.innerHTML='';
  state.bots.forEach((b,idx)=>{
    const badge=b.risk==='HIGH'?'sell':b.risk==='MEDIUM'?'wait':'buy';
    const el=document.createElement('div');
    el.className='bot-card';
    el.innerHTML='<div class="row between" style="margin-bottom:6px"><h4>'+escHtml(b.name)+'</h4><span class="badge '+badge+'">'+escHtml(b.risk)+'</span></div>'+
      '<div class="d">'+escHtml(b.desc)+'</div>'+
      '<div class="row between"><span class="tiny faint mono">'+escHtml(b.type)+'</span>'+
      '<button class="btn sm '+(b.armed?'':'primary')+' bot-arm">'+(b.armed?'Disarm':'Arm')+'</button></div>';
    el.querySelector('.bot-arm').onclick=async()=>{
      if(!b.armed&&!state.broker){
        toast('Broker required','Connect Deriv or Exness before arming a bot — no simulated execution.','err');
        return;
      }
      if(!b.armed&&b.risk==='HIGH'){
        const ok=await askConfirm('High-risk bot','This bot uses recovery-style stake increases. Arm anyway?','Arm');
        if(!ok)return;
      }
      b.armed=!b.armed; save(); renderBots();
      toast(b.armed?'Bot armed':'Bot disarmed',b.name+(b.armed?' armed on the connected broker.':' stopped.'),b.armed?'ok':'');
    };
    g.appendChild(el);
  });
}
function mt5ConnectionScopeNotice(environment){
  const mode=environment==='demo'?'DEMO':environment==='real'?'REAL':'UNVERIFIED';
  if(localManualAvailable('order',environment)){
    return 'MT5 account mode: '+mode+'. Manual market orders and closes are enabled in this PC-local app only: every order needs a fresh preview and your explicit confirmation, and every close is confirmed. '
      +localManualLimitsText()+' '+(mode==='REAL'?'REAL MONEY: losses affect your real balance. ':'')+'Hosted pages stay read-only. Connection and permission flags alone do not authorize trading.';
  }
  return 'MT5 account mode: '+mode+'. '+RELEASE_POLICY.reason+' REAL remains read-only. DEMO entries require a fresh preview, independent release authorization and strict broker risk checks. This release has no such authorization; both DEMO and REAL execution remain disabled. Connection and permission flags do not authorize trading.';
}
function connUI(){
  const derivOn=state.broker?.type==='deriv';
  const mt5On=state.broker?.type==='mt5';
  [['deriv','#derivStatus',derivOn],['mt5','#mt5Status',mt5On]].forEach(([k,sel,on])=>{
    const el=$(sel); if(!el)return;
    el.classList.toggle('on',on);
    let label=k==='deriv'?'DISABLED':on?'Connected · live session':'Not connected';
    if(k==='mt5'&&on){const a=bridge.bridgeStatus().account;label='Connected · '+String(a?.environment||'unverified').toUpperCase()+(a?.diagnostics?.auth_test_mode?' · AUTH TEST — execution OFF':a?.readOnly?' · READ-ONLY':' · authenticated');}
    if(k==='mt5'&&bridge.bridgeStatus().status==='connecting')label='Bridge connecting…';
    if(k==='mt5'&&bridge.bridgeStatus().status==='error')label='Bridge error — is it running?';
    el.innerHTML='<span class="dot '+(on?'live':'off')+'"></span> '+label;
    const btn=$('.conn-btn[data-conn="'+k+'"]');
    if(btn)btn.textContent=k==='deriv'?'Deriv DISABLED':on?'Disconnect':'Connect '+({deriv:'Deriv',mt5:'bridge'}[k]);
  });
}
$$('.conn-btn').forEach(btn=>btn.onclick=async()=>{
  const k=btn.dataset.conn;
  if(k==='deriv'){toast('Deriv DISABLED','Exness account verification only.','warn');return;}
  if(k==='live')return;
  if(state.broker&&((k==='deriv'&&state.broker.type==='deriv')||(k==='mt5'&&state.broker.type==='mt5'))){
    if(k==='mt5'){mt5SnapshotEpoch++;bridge.disconnectBridge('user');state.cfdSpec=null;}
    state.broker=null; state.balance=null; state.mode='live';
    if(k==='mt5')renderSizePlan();
    state.connections[k==='deriv'?'deriv':'mt5']=false; save();
    store.set('session',{name:state.user||'Live',mode:'live'});
    if(k==='deriv'){patStore.forget();}
    if(k==='mt5'){clearMt5Session();forgetMt5Identity();['exnessLogin','mt5Login','exnessServer','mt5Server','exnessPass','mt5Pass','mt5Token'].forEach(id=>{const e=document.getElementById(id);if(e)e.value='';});clearMt5AuthBridgeToken();}
    connUI(); updateSessionInfo(); updateTradeHeader(); updateKpis();
    toast('Disconnected',(k==='deriv'?'Deriv':'Exness bridge')+' session closed.');
    return;
  }
  btn.disabled=true; const old=btn.textContent; btn.textContent='Connecting…';
  try{
    if(k==='deriv'){
      let pat=$('#derivToken').value.trim(), appId=$('#derivApp').value.trim();
      if(!pat)throw new Error('Paste your PAT in the API token field, and your App ID (copied EXACTLY — may contain letters) in the Deriv-App-ID field.');
      /* PAT flow per Deriv: Authorization Bearer + Deriv-App-ID, verified and
         held SERVER-SIDE — never in browser code, never on the classic WS. */
      const sess=await patConnect(appId,pat);
      patStore.set(pat);
      state.broker={type:'deriv',mode:'pat_server',sid:sess.sid,accountId:sess.primary.account_id,appId,account:sess.primary,observedAt:Date.now(),accounts:sess.accounts,limits:sess.limits,environment:sess.environment};
      state.balance=sess.primary.balance!=null?Number(sess.primary.balance):null;
      patStore.setAppId(appId);
      state.connections.deriv=true; save();
      renderPatAccounts();
      sessLog.add('connected','Deriv connected ('+(sess.environment||'')+')');
      toast('Deriv connected (PAT)','Secure server session · '+sess.environment.toUpperCase()+' · account '+sess.primary.account_id+' · balance '+(sess.primary.balance??'—')+'.','ok');
      notify('Deriv connected','PAT verified server-side (Bearer + Deriv-App-ID) · account diagnostics only for '+sess.primary.account_id+'.',{tag:'connect',kind:'ok'});
    }else{
      const url=($('#mt5Url').value||'').trim()||bridge.localBridgeWs();
      const login=$('#mt5Login').value.trim(), password=$('#mt5Pass').value;
      const server=(($('#mt5Server')||{}).value||'').trim();
      saveMt5Identity(login,server);
      if(!login||!password)throw new Error('Enter your Exness account number and MT5 password.');
      if(!server)throw new Error('Enter the exact Exness MT5 server shown in the Exness Personal Area.');
      const bridgeToken=await ensureLoopbackBridgeToken();
      await connectMt5(url,login,password,server,bridgeToken,{consent:$('#mt5SessionConsent')?.checked===true,environment:$('#mt5AccountMode')?.value});
      const env=state.broker?.account?.environment,verifiedEnv=env==='demo'||env==='real';
      toast(verifiedEnv?'Exness '+env.toUpperCase()+' connected':'Exness mode unverified',mt5ConnectionScopeNotice(env),'ok');
      notify(verifiedEnv?'Exness '+env.toUpperCase()+' connected':'Exness mode unverified',mt5ConnectionScopeNotice(env),{tag:'connect',kind:'ok'});
    }
    connUI(); updateSessionInfo(); updateTradeHeader(); updateKpis();
  }catch(e){
    if(k==='mt5'){const display=formatMt5ConnectionError(e,{hostname:location.hostname,protocol:location.protocol});const result=$('#mt5AuthResult');if(result)result.textContent=display.text;const diag=$('#mt5AuthDiagnostics');if(diag)diag.textContent=JSON.stringify(display.diagnostics||{},null,2);}
    toast('Connection failed',safeText(e?.message||'Connection failed.'),'err');
    connUI();
  }finally{ if(k==='mt5'){$('#mt5Pass').value='';document.querySelectorAll('[data-mt5-session-consent]').forEach(n=>n.checked=false);}btn.disabled=false; btn.textContent=old; }
});
$('#importBotBtn').onclick=()=>$('#botFile').click();
$('#botFile').onchange=e=>{
  const f=e.target.files&&e.target.files[0]; if(!f)return;
  const r=new FileReader();
  r.onload=()=>{
    const txt=String(r.result||'');
    const risky=/martingale|recovery|double\s*stake|increase\s*(the\s*)?stake|alembert/i.test(txt);
    const nameMatch=txt.match(/<name>([^<]{3,60})<\/name>/i);
    const name=nameMatch?nameMatch[1].trim():f.name.replace(/\.[^.]+$/,'');
    state.bots.unshift({name,desc:'Imported from '+f.name+'. '+(risky?'⚠ Recovery-style stake progression detected.':'No aggressive recovery pattern detected.'),risk:risky?'HIGH':'LOW',type:risky?'recovery':'imported',armed:false});
    save(); renderBots();
    toast('Bot imported',name+' scanned and added.','ok');
  };
  r.readAsText(f);
  e.target.value='';
};

/* ================================================================
   SETTINGS (theme, defaults, AI keys, notifications, data)
   ================================================================ */
$$('#themePick .theme-card').forEach(b=>b.onclick=()=>{
  state.settings.theme=b.dataset.themePick; save(); applyTheme(); tv.refreshChartTheme(); paintTvSecondOpinion();
});
$('#compactChk').onchange=e=>{
  state.settings.compact=e.target.checked;
  document.body.classList.toggle('compact',state.settings.compact);
  save();
};
$('#defAmt').onchange=e=>{
  const v=parseFloat(e.target.value); if(v>=1){ state.settings.defAmt=v; $('#orderAmount').value=v; save(); }
};
$('#riskRange').oninput=e=>{
  state.settings.maxRisk=parseFloat(e.target.value);
  $('#riskVal').textContent=state.settings.maxRisk.toFixed(1)+'%';
  save(); updateRisk();
};
function syncOneClickUI(){
  const on=RELEASE_POLICY.executionAvailable===true&&!!state.settings.oneClick&&!isCloudflareReadonlyMode();
  const c1=$('#oneClickChk'), c2=$('#ticketOneClickChk'), sub=$('#ticketOneClickSub');
  if(c1)c1.checked=on;
  if(c2)c2.checked=on;
  if(c1)c1.disabled=RELEASE_POLICY.executionAvailable!==true;
  if(c2)c2.disabled=RELEASE_POLICY.executionAvailable!==true;
  if(sub)sub.textContent=RELEASE_POLICY.executionAvailable!==true?'(DEMO release blocked)':on?'(instant order on click)':'(preview & confirm modal)';
  updateTradeHeader();
}
function setOneClickMode(enabled){
  if(RELEASE_POLICY.executionAvailable!==true||isCloudflareReadonlyMode()){syncOneClickUI();return;}
  state.settings.oneClick=!!enabled;
  save();
  syncOneClickUI();
  toast('1-click live execution',state.settings.oneClick?'ON — manual Exness & Deriv orders execute immediately from the ticket.':'OFF — orders open a preview/confirmation modal before sending.','ok');
}
{ const oc1=$('#oneClickChk'), oc2=$('#ticketOneClickChk');
  if(oc1)oc1.onchange=e=>setOneClickMode(e.target.checked);
  if(oc2)oc2.onchange=e=>setOneClickMode(e.target.checked); }
$('#confirmChk').onchange=e=>{ state.settings.confirmClose=e.target.checked; state.settings.confirmCloseExplicit=true; save(); };

/* ---------- Auto-trade (sniper) bindings ---------- */
const atResaleChk=$('#atResale');
if(atResaleChk&&!atResaleChk.__wired){
  atResaleChk.__wired=true;
  atResaleChk.checked=!!atCfg().prefResale;
  atResaleChk.addEventListener('change',()=>{
    const c=atCfg(); c.prefResale=atResaleChk.checked; save();
    toast('Prefer early-exit markets',atResaleChk.checked
      ?'The sniper now hunts ONLY early-exit-friendly markets (synthetics — where Deriv usually allows resale, so Close genuinely stops the trade).'
      :'Back to the normal universe — all families hunted as before.','ok');
    if(atTimer)autoTradeCycle();
  });
}
$('#atBrakes').onchange=e=>{
  const c=atCfg(); c.brakes=e.target.value; save();
  toast(c.brakes==='run'?'Runs until you stop it':'Stops at targets & guards',
    c.brakes==='run'?'The sniper keeps hunting (and notifying) through targets and guards. The server-side stake, open-trade and daily-loss caps are the hard backstop.':'Classic behavior: the sniper disarms itself at the session profit target, loss guard, or after repeated losses.','ok');
};
/* mobile quick-order bar */
const mobOrderBtn=$('#mobOrderBtn');
if(mobOrderBtn&&!mobOrderBtn.__wired){ mobOrderBtn.__wired=true; mobOrderBtn.onclick=()=>{ const t=$('#ticketCard'); if(t){ t.scrollIntoView({behavior:'smooth',block:'start'}); } else { goto('trade'); setTimeout(()=>{ const t2=$('#ticketCard'); if(t2)t2.scrollIntoView({behavior:'smooth'}); },350); } }; }
const mobPortfolioBtn=$('#mobPortfolioBtn');
if(mobPortfolioBtn&&!mobPortfolioBtn.__wired){ mobPortfolioBtn.__wired=true; mobPortfolioBtn.onclick=()=>goto('portfolio'); }
const newsFeedBtn=$('#newsFeedBtn'); if(newsFeedBtn&&!newsFeedBtn.__wired){ newsFeedBtn.__wired=true; newsFeedBtn.onclick=()=>renderNewsFeed(); }
const newsCalBtn=$('#newsCalBtn'); if(newsCalBtn&&!newsCalBtn.__wired){ newsCalBtn.__wired=true; newsCalBtn.onclick=()=>renderNewsCal(); }
const newsCalShare=$('#newsCalShare'); if(newsCalShare&&!newsCalShare.__wired){ newsCalShare.__wired=true; newsCalShare.onclick=()=>shareCalBrief(); }
const waInput=$('#waNumber');
if(waInput&&!waInput.__wired){ waInput.__wired=true;
  waInput.value=waDigits();
  waInput.addEventListener('input',()=>{ state.settings.wa=waInput.value.replace(/[^0-9+]/g,'').slice(0,16); save(); });
}
const waAutoChk=$('#waAuto');
if(waAutoChk&&!waAutoChk.__wired){ waAutoChk.__wired=true;
  waAutoChk.checked=state.settings.waAuto!==false;
  waAutoChk.addEventListener('change',()=>{ state.settings.waAuto=waAutoChk.checked; save(); toast('WhatsApp auto-send',waAutoChk.checked?'Scheduled news alerts, signals, briefs and trade results will push while the app is open when the server Cloud API is configured.':'Automatic sending is OFF — you are back to one-tap shares.','ok'); });
  waServerStatus().then((st)=>{
    const el=document.getElementById('waAutoStatus'); if(!el)return;
    el.textContent=st.configured?('Server Cloud API: CONNECTED · auto feed '+(st.auto?'ON':'OFF')+' · to '+st.to_masked):'Server auto-push: not configured — add WA_PHONE_NUMBER_ID, WA_TOKEN, WA_TO (+ WA_AUTO_SHARE=true) on Railway to share even when the app is closed. One-tap WA buttons always work.';
  });
}
$$('#atExitRow .chip').forEach(b=>b.onclick=()=>{
  const c=atCfg(); c.durMode=b.dataset.exit; save();
  $$('#atExitRow .chip').forEach(x=>x.classList.toggle('active',x.dataset.exit===c.durMode));
  toast(c.durMode==='target'?'Target exit armed':'Fast expiry armed',c.durMode==='target'
    ?'Sniper buys 1h forex / 15m synthetic contracts — resale typically unlocks mid-life, so it closes automatically at your target.'
    :'Sniper buys the shortest contracts (15m forex / 5m synthetics). Deriv locks these — they run to expiry; targets alert only.','ok');
  if(atTimer)autoTradeCycle();
});
$('#atConc').onchange=e=>{
  const c=atCfg(); let v=parseInt(e.target.value,10); if(!Number.isFinite(v))v=1;
  c.maxConc=Math.max(1,Math.min(3,v)); save(); e.target.value=c.maxConc;
  toast('Sniper positions set','Up to '+c.maxConc+' concurrent sniper position(s), each on a different symbol. The server-side open-trades cap remains the hard backstop.','ok');
};
$('#atTargetPct').onchange=e=>{
  const c=atCfg(); let v=parseFloat(e.target.value);
  if(!Number.isFinite(v))v=50; v=Math.min(90,Math.max(20,v));
  c.targetPct=v; save(); e.target.value=v;
  toast('Auto target set','Sniper positions will aim for +'+v+'% of stake live profit (close when resale allows, alert when locked).','ok');
};
$$('#atModeRow .chip').forEach(b=>b.onclick=()=>{
  const c=atCfg(); c.mode=b.dataset.mode;
  if(b.dataset.mode==='active'&&c.conf>62){ c.conf=60; }
  if(b.dataset.mode==='careful'&&c.conf<68){ c.conf=70; }
  save();
  $('#atConf').value=c.conf; $('#atConfVal').textContent=c.conf+'%';
  $$('#atModeRow .chip').forEach(x=>x.classList.toggle('active',(x.dataset.mode||'active')===(c.mode||'active')));
  $$('#atExitRow .chip').forEach(x=>x.classList.toggle('active',(x.dataset.exit||'fast')===(c.durMode||'fast')));
  const tp=$('#atTargetPct'); if(tp)tp.value=c.targetPct??50;
  renderAtRecord();
  $$('#atModeRow .chip').forEach(x=>x.classList.toggle('active',x.dataset.mode===c.mode));
  if(atTimer){ atStatusUI('scan','🔍 hunting ('+(c.mode==='careful'?'careful':'active')+')','mode applied — the very next cycle uses it'); autoTradeCycle(); }
});
$('#atConf').oninput=e=>{
  state.settings.autotrade.conf=Number(e.target.value);
  $('#atConfVal').textContent=state.settings.autotrade.conf+'%';
  save(); if(atTimer)atStatusUI('armed','armed · hunting every 30s · ≥ '+state.settings.autotrade.conf+'% confidence','buy');
};
$('#atStake').onchange=e=>{
  const v=parseFloat(e.target.value); if(v>=1){ state.settings.autotrade.stake=v; save(); }
};
$('#atTarget').onchange=e=>{
  const v=parseFloat(e.target.value); if(v>=1){ state.settings.autotrade.target=v; save(); }
};
$('#atMax').onchange=e=>{
  const v=Number(e.target.value); if(v>=1){ state.settings.autotrade.maxTrades=Math.min(50,v); save(); }
};
$('#atDir').onchange=e=>{ state.settings.autotrade.dir=e.target.value; save(); };
$('#atChk').onchange=e=>{
  if(e.target.checked) enableAutoTrade(); else disableAutoTrade('off','auto-trade off — you turned it off.');
};

/* AI key vault */
function loadKeysUI(){
  renderSessLog();
  const fw=$('#forgetDeviceBtn');
  if(fw&&!fw.__wired){ fw.__wired=true; fw.onclick=()=>{ patStore.forget(); clearMt5IdentityFields(); store.del('session'); ['derivAppId','derivPat','derivApp','derivToken'].forEach(id=>{const e=document.getElementById(id);if(e)e.value='';}); sessLog.add('signed','Saved broker details cleared from this tab'); toast('Broker details cleared','Session-only broker credentials and saved Exness identity were removed from this browser tab. The current connection remains until disconnected.'); }; }
  const k=getKeys();
  const c=$('#aiClaudeKey'), o=$('#aiOpenaiKey'), p=$('#aiPerpKey');
  if(c)c.value=k.claude;
  if(o)o.value=k.openai;
  if(p)p.value=k.perplexity;
  const st=$('#aiKeyStatus');
  if(st){
    const n=[k.claude,k.openai,k.perplexity].filter(Boolean).length;
    st.textContent=n?(n+' key'+(n>1?'s':'')+' set'):'no keys';
    st.className='badge '+(n?'buy':'gray');
  }
}
$('#aiKeysSave').onclick=()=>{
  setKeys({claude:$('#aiClaudeKey').value,openai:$('#aiOpenaiKey').value,perplexity:$('#aiPerpKey').value});
  loadKeysUI(); fetchAiBudget();
  toast('Tab-only keys',hasAnyKey()?'AI keys stay in memory until this page closes. Prefer server environment secrets.':'No tab keys — server environment keys or technical mode.','ok');
};
$('#aiKeysClear').onclick=()=>{ clearKeys(); loadKeysUI(); toast('Keys cleared','All AI keys removed from this browser.'); };
function refreshNotifBtn(){
  const b=$('#notifBtn'); if(!b)return;
  const s=notifState();
  b.textContent={granted:'Enabled ✓',denied:'Blocked by browser',unsupported:'Unsupported',default:'Enable'}[s]||'Enable';
  b.disabled=(s==='granted'||s==='unsupported');
}
$('#notifBtn').onclick=async()=>{
  const s=await enableNotifications();
  refreshNotifBtn();
  if(s==='granted')notify('Notifications on','Upcoming high/medium scheduled releases will alert while Shelricktech is open, with affected markets. News itself does not predict BUY or SELL; any separate direction comes from price-based analysis.',{tag:'notif',kind:'ok'});
  else if(s==='denied')toast('Blocked','Notifications are blocked in browser settings for this site.','err');
  else toast('Unsupported','This browser does not support notifications.');
};
$('#exportBtn').onclick=()=>{
  const data={exported:new Date().toISOString(),user:state.user,mode:state.mode,
    positions:state.positions,history:state.history,settings:state.settings};
  try{
    const blob=new Blob([JSON.stringify(data,null,2)],{type:'application/json'});
    const a=document.createElement('a');
    a.href=URL.createObjectURL(blob); a.download='aurum-journal.json';
    document.body.appendChild(a); a.click(); a.remove();
    toast('Export ready','aurum-journal.json downloaded.','ok');
  }catch(e){ toast('Export blocked','Downloads are blocked in this preview context.','err'); }
};
$('#resetBtn').onclick=async()=>{
  const ok=await askConfirm('Reset workspace data?','This clears local positions, history and bots. Broker accounts are not affected.','Reset');
  if(!ok)return;
  state.positions=[]; state.history=[]; state.bots=DEFAULT_BOTS.map(b=>Object.assign({},b));
  try{ store.set('history',[]); }catch(e){}
  save(); renderNavCounts(); renderPortfolio(); renderBots(); updateKpis();
  toast('Workspace data cleared','Local journal reset.');
};


/* ================================================================
   RENDER DISPATCH + BOOT
   ================================================================ */
/* ================= Calculator Lab (risk education, non-transactional) =================
   All results are hypothetical arithmetic on user assumptions or labelled real
   history from the server-validated /api/history/candles endpoint. Nothing here
   orders, predicts, or advises. */
const GRAN_LABELS={60:'1m',180:'3m',300:'5m',900:'15m',1800:'30m',3600:'1h',14400:'4h',86400:'1D'};
let learnWired=false;
function learnInit(){
  const sel=$('#ddSym');
  if(sel&&!sel.options.length) INSTR.forEach(I=>sel.insertAdjacentHTML('beforeend','<option value="'+I.s+'">'+I.s+'</option>'));
  if(sel&&!sel.dataset.outlookBound){sel.dataset.outlookBound='1';sel.addEventListener('change',()=>refreshDrawdownOutlook(true));}
  if(sel&&sel.value&&calcLabMode()==='classic')refreshDrawdownOutlook();
  const pick=$('#volPick');
  if(pick&&!pick.dataset.built){
    pick.dataset.built='1';
    INSTR.slice(0,8).forEach((I,i)=>{
      pick.insertAdjacentHTML('beforeend','<label class="row" style="gap:5px;align-items:center;font-size:12px"><input type="checkbox" class="volSym" value="'+I.s+'"'+(i<3?' checked':'')+'> '+I.s+'</label>');
    });
  }
  if(learnWired)return; learnWired=true;
  const num=(id)=>parseFloat($(id).value);
  $('#pctBtn').onclick=()=>{
    const a=num('#pctFrom'), b=num('#pctTo'), out=$('#pctOut');
    if(!(Number.isFinite(a)&&Number.isFinite(b))||a===0){ out.innerHTML='<span class="faint">Enter two values (“from” cannot be 0).</span>'; return; }
    const chg=((b-a)/Math.abs(a))*100;
    const back=a===b?0:((a-b)/Math.abs(b))*100;
    out.innerHTML='<div>Change: <b class="'+(chg>=0?'up':'down')+'">'+(chg>=0?'+':'')+chg.toFixed(4)+'%</b></div>'
      +'<div>Multiplier: <b>'+(a===0?'—':(b/a).toFixed(4))+'×</b></div>'
      +'<div>To get back to '+a.toLocaleString()+': <b class="'+(back>0?'up':'')+'">'+(back>=0?'+':'')+back.toFixed(4)+'%</b></div>'
      +(chg<-25?'<div class="faint">Note the asymmetry — big losses need disproportionately bigger recoveries.</div>':'');
  };
  $('#plBtn').onclick=()=>{
    const dir=$('#plDir').value, entry=num('#plEntry'), exit=num('#plExit');
    const units=num('#plUnits'), lev=Math.max(1,num('#plLev')||1), fee=Math.max(0,num('#plFee')||0)/100, slip=Math.max(0,num('#plSlip')||0);
    const out=$('#plOut');
    if(!(entry>0&&exit>0&&Number.isFinite(units)&&units>0)){ out.innerHTML='<span class="faint">Enter entry, exit and units (all positive).</span>'; return; }
    const sign=dir==='long'?1:-1;
    const gross=(exit-entry)*units*sign;
    const feeCost=(entry+exit)*units*fee;
    const slipCost=slip*2*units;
    const net=gross-feeCost-slipCost;
    const notional=entry*units, margin=notional/lev;
    const roi=margin>0?(net/margin)*100:0;
    const f=fee, beExit=dir==='long'
      ?(entry*(1+f)+2*slip)/(1-f)
      :(entry*(1-f)-2*slip)/(1+f);
    out.innerHTML='<div class="row" style="gap:16px;flex-wrap:wrap">'
      +'<div>Notional: <b>'+fmtMoney(notional)+'</b></div>'
      +'<div>Margin @ '+lev+'×: <b>'+fmtMoney(margin)+'</b></div>'
      +'<div>Gross: <b class="'+(gross>=0?'up':'down')+'">'+fmtMoney(gross,true)+'</b></div>'
      +'<div>Fees: <b>−'+fmtMoney(feeCost)+'</b></div>'
      +'<div>Slippage: <b>−'+fmtMoney(slipCost)+'</b></div>'
      +'<div>Net (hypothetical): <b class="'+(net>=0?'up':'down')+'">'+fmtMoney(net,true)+'</b></div>'
      +'<div>Return on margin: <b class="'+(roi>=0?'up':'down')+'">'+(roi>=0?'+':'')+roi.toFixed(2)+'%</b></div>'
      +'<div>Break-even exit: <b>'+(Number.isFinite(beExit)?beExit.toPrecision(6):'—')+'</b></div></div>'
      +'<div class="faint">Hypothetical arithmetic on your assumptions — not a forecast and not an order.</div>';
  };
  $('#ddBtn').onclick=()=>learnDrawdown();
  $('#volBtn').onclick=()=>learnVolatility();
  const cv=$('#ddChart');
  if(cv){
    cv.onmousemove=(ev)=>{
      if(!learnDD||!learnDD.series||!learnDD.series.length){ $('#ddTip').style.display='none'; return; }
      const rect=cv.getBoundingClientRect();
      const x=ev.clientX-rect.left, n=learnDD.series.length;
      const i=Math.min(n-1,Math.max(0,Math.round((x/rect.width)*(n-1))));
      const pt=learnDD.series[i];
      const tip=$('#ddTip');
      tip.textContent=new Date(pt.t).toLocaleDateString()+' · '+pt.dd.toFixed(2)+'%';
      tip.style.display='block';
      tip.style.left=Math.min(rect.width-120,Math.max(0,x+8))+'px'; tip.style.top='6px';
    };
    cv.onmouseleave=()=>{ $('#ddTip').style.display='none'; };
  }
  if(typeof window!=='undefined'&&!window.__ddResize){ window.__ddResize=true; window.addEventListener('resize',()=>{ if(learnDD&&$('#view-learn').classList.contains('active'))learnDrawdown(learnDD.payload); }); }
}
let learnDD=null;
function learnDrawdown(payload){
  const sym=$('#ddSym').value, g=Number($('#ddGran').value), status=$('#ddStatus');
  const run=(p)=>{
    const closes=p.candles.map(c=>c.close);
    let peak=closes[0], maxDd=0, maxAt=closes[0], series=[];
    const rows=p.candles.map((c,i)=>{
      peak=Math.max(peak,closes[i]);
      const dd=(closes[i]/peak-1)*100;
      if(dd<maxDd){ maxDd=dd; maxAt=c.time; }
      series.push({t:c.time*1000,dd});
      return dd;
    });
    learnDD={payload:p,series};
    const cv=$('#ddChart'); cv.style.display='block';
    const dpr=window.devicePixelRatio||1, W=cv.clientWidth||cv.parentElement.clientWidth||600, H=180;
    cv.width=W*dpr; cv.height=H*dpr;
    const ctx=cv.getContext('2d'); ctx.scale(dpr,dpr); ctx.clearRect(0,0,W,H);
    const min=Math.min(-1,Math.min.apply(null,rows))*1.05;
    const X=i=>8+(i/(rows.length-1))*(W-16), Y=v=>8+(v/min)*(H-24);
    ctx.strokeStyle='rgba(255,255,255,.14)'; ctx.beginPath(); ctx.moveTo(8,Y(0)); ctx.lineTo(W-8,Y(0)); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(X(0),Y(rows[0]));
    rows.forEach((v,i)=>ctx.lineTo(X(i),Y(v)));
    ctx.lineTo(X(rows.length-1),Y(0)); ctx.lineTo(X(0),Y(0)); ctx.closePath();
    ctx.fillStyle='rgba(229,72,77,.25)'; ctx.fill();
    ctx.beginPath(); rows.forEach((v,i)=>i?ctx.lineTo(X(i),Y(v)):ctx.moveTo(X(i),Y(v)));
    ctx.strokeStyle='#e5484d'; ctx.lineWidth=1.5; ctx.stroke();
    const cur=rows[rows.length-1];
    $('#ddStats').innerHTML='<div>Max drawdown: <b class="down">'+maxDd.toFixed(2)+'%</b></div>'
      +'<div>Depth reached: <b>'+new Date(maxAt).toLocaleDateString()+'</b></div>'
      +'<div>Current drawdown from peak: <b class="'+(cur<0?'down':'')+'">'+cur.toFixed(2)+'%</b></div>'
      +'<div class="faint">Method: running peak on close prices · '+rows.length+' candles · '+(GRAN_LABELS[g]||g)+'</div>';
    $('#ddSrc').textContent='Source: '+p.source+' (live provider) · '+p.instrument+' · fetched '+new Date(p.fetched_at).toLocaleTimeString()+' · past drawdown does not bound future drawdown.';
    status.textContent='';
  };
  if(payload&&payload.instrument===sym&&payload.granularity===g){ run(payload); return; }
  status.textContent='Loading real history from the live feed…';
  historyCandles(sym,g,400)
    .then(run)
    .catch((e)=>{ status.textContent='History unavailable ('+(e.message||'error')+'). The panel stays empty rather than showing invented data.'; $('#ddChart').style.display='none'; $('#ddStats').innerHTML=''; });
}
/* Real candle history for the calculator panels and the Market state view.
   Cloud viewer: read by this browser from the Deriv public feed first; the
   Shelricktech API is the fallback there and the only source on the PC. Never
   invented: a failure rejects.
   `acrossClosures`: the newest `count` candles there are. Without it Deriv
   answers with the candles of the last `count` candle widths of time, which
   are fewer after a weekend (src/derivhistory.js, fetchCandlesByCode).
   Panel-sharing: every analysis view of this page reads its own series, and
   several ask for the SAME series in the same second (the Market State matrix,
   the chart, a scanner cell, Market Intelligence). Those identical reads share
   one request while it is in flight; the payload is handed to every caller as
   read-only. Nothing is reused after the answer arrives: only the request is
   shared, never the age of the candles. */
const historyInFlight=new Map();
const HISTORY_TIMEOUT_MS=22000;
/* When both routes fail, the reason names BOTH: this browser's own Deriv failure and the cloud's. Deriv refuses
   Cloudflare Worker handshakes with HTTP 429, so on the hosted site the browser is the only Deriv route and its
   failure is the one that explains an empty matrix; it used to be hidden behind the cloud's answer. */
async function historyCandles(sym,granularity,count,{acrossClosures=false,browser=true}={}){
  const key=[sym,granularity,count,acrossClosures?'across':'plain',browser?'browser':'server'].join('|');
  const pending=historyInFlight.get(key);
  if(pending)return pending.then(j=>({...j})); /* the same series, already on its way */
  const read=(async()=>{
    let browserFailure=''; /* this browser's own Deriv failure, named with the cloud's (see above) */
    if(browser&&DERIV_CODE_MAP[sym]&&await isCloudflareHostedApp()){
      try{
        const candles=await candleHistory.fetchCandles(sym,granularity,count,{acrossClosures});
        if(candles.length>=30)return {source:'Deriv public feed, read by this browser',instrument:sym,granularity,count:candles.length,fetched_at:new Date().toISOString(),candles};
        browserFailure='Deriv returned only '+candles.length+' candles';
      }catch(e){ browserFailure=String(e&&e.message||'browser read failed').slice(0,180); /* ask the Shelricktech cloud */ }
    }
    const both=cloud=>browserFailure?'This browser could not read Deriv ('+browserFailure.replace(/\.$/,'')+'); the Shelricktech cloud also failed ('+String(cloud).replace(/\.$/,'').slice(0,180)+').':String(cloud);
    /* Bounded: a history read that never answers ends here as an explicit failure (it used to wait forever). */
    const r=await api('/api/history/candles',{method:'POST',body:acrossClosures?{sym,granularity,count,across_closures:true}:{sym,granularity,count},timeoutMs:HISTORY_TIMEOUT_MS}).catch(e=>{throw new Error(both(e&&e.message||'no answer'));});
    const j=await r.json().catch(()=>({}));
    if(!r.ok)throw new Error(both(j.detail||j.error||'history unavailable'));
    return j;
  })().finally(()=>historyInFlight.delete(key));
  historyInFlight.set(key,read);
  return read;
}

/* Timeframe Strength Matrix: the Strategy Builder engine on all seven timeframes (D1–M1, H3 from
   closed H1) of the instrument selected on Sniper Entry. Read-only; candles come through the app's
   history path (this browser reads Deriv on the hosted site, the app server answers in the PC app). */
function mountSniperStrengthMatrix(dashboardRoot) {
  const matrixRoot = document.getElementById('sniperStrengthMatrixRoot');
  if (!matrixRoot || strengthMatrixController) return;
  const symbolSelect = dashboardRoot.querySelector('[data-sd="symbol"]');
  let storage = null; try { storage = window.localStorage; } catch (_e) { storage = null; }
  try {
    strengthMatrixController = mountStrengthMatrix(matrixRoot, {
      candles: (symbol, granularity, count) => historyCandles(symbol, granularity, count, {acrossClosures:true}),
      symbol: () => (symbolSelect && symbolSelect.value) || '',
      storage, now: () => Date.now(), hidden: () => document.hidden,
      setInterval: (fn, ms) => setInterval(fn, ms), clearInterval: id => clearInterval(id)
    });
  } catch (_e) { strengthMatrixController = null; return; } /* the rest of Sniper Entry keeps working */
  if (symbolSelect) symbolSelect.addEventListener('change', () => { if (strengthMatrixController) strengthMatrixController.setSymbol(symbolSelect.value); });
  if (state.view === 'automation' && !sniperCommand) strengthMatrixController.start();
}

const SHORT_OUTLOOK_REFRESH_MS=60000;
const shortOutlookCache=new Map(),shortOutlookPending=new Map(),shortOutlookQueue=[];
let shortOutlookActive=0,shortOutlookViewCheck={trade:0,gold:0,watch:0};
function queueShortOutlook(task){
  return new Promise((resolve,reject)=>{
    shortOutlookQueue.push({task,resolve,reject});
    const pump=()=>{
      while(shortOutlookActive<4&&shortOutlookQueue.length){
        const job=shortOutlookQueue.shift();shortOutlookActive++;
        Promise.resolve().then(job.task).then(job.resolve,job.reject).finally(()=>{shortOutlookActive--;pump();});
      }
    };
    pump();
  });
}
function shortOutlookProvider(symbol){
  if(symbol===GOLD_SYMBOL)return goldUsingExnessResult()?'mt5':'deriv';
  const reading=state.mktScan&&state.mktScan[symbol],source=String(reading&&(reading.data_source||reading.source)||'');
  if(/^Exness MT5 local candles/i.test(source))return 'mt5';
  if(/^Deriv public candles/i.test(source))return 'deriv';
  return state.broker?.type==='mt5'?'mt5':'deriv';
}
async function loadShortOutlook(symbol,provider){
  const key=symbol+'|'+provider,cached=shortOutlookCache.get(key);
  if(cached&&Date.now()-cached.at<SHORT_OUTLOOK_REFRESH_MS)return cached.value;
  if(shortOutlookPending.has(key))return shortOutlookPending.get(key);
  const pending=queueShortOutlook(async()=>{
    let candles,source;
    if(provider==='mt5'){
      const mt5Symbol=symbol===GOLD_SYMBOL?await resolveGoldMt5Symbol():symbol;
      const reply=await bridge.bridgeHistory(mt5Symbol,'M1',300);
      if(!reply||!Array.isArray(reply.candles))throw new Error(reply&&reply.message||'The connected MT5 bridge returned no M1 candle history.');
      candles=reply.candles;source='Exness MT5 local bridge';
    }else if(DERIV_CODE_MAP[symbol]&&await isCloudflareHostedApp()){
      candles=await candleHistory.fetchCandles(symbol,60,300,{acrossClosures:true});source='Deriv public feed, read by this browser';
    }else{
      const history=await historyCandles(symbol,60,300,{acrossClosures:true});
      candles=history&&history.candles;source=history&&history.source||'Deriv public candle history';
    }
    const result=analyzeShortOutlook(candles,{granularity:60,now:Date.now(),maxAgeSeconds:180});
    const value={result,source,provider};shortOutlookCache.set(key,{at:Date.now(),value});return value;
  }).catch(error=>{
    const value={result:{status:'unavailable',reason:String(error&&error.message||'Verified M1 history unavailable').slice(0,240),observations:[],forecasts:{}},source:'',provider};
    shortOutlookCache.set(key,{at:Date.now(),value});return value;
  }).finally(()=>shortOutlookPending.delete(key));
  shortOutlookPending.set(key,pending);return pending;
}
function requestShortOutlook(element,symbol,{compact=false,force=false}={}){
  if(!element||!symbol)return;
  const provider=shortOutlookProvider(symbol),key=symbol+'|'+provider,at=Number(element.dataset.shortOutlookAt)||0;
  if(!force&&element.dataset.shortOutlookKey===key&&(element.dataset.shortOutlookLoading==='1'||Date.now()-at<SHORT_OUTLOOK_REFRESH_MS))return;
  element.dataset.shortOutlookKey=key;element.dataset.shortOutlookLoading='1';
  element.innerHTML=renderShortOutlook(null,{symbol,compact,loading:true});
  loadShortOutlook(symbol,provider).then(({result,source})=>{
    if(element.dataset.shortOutlookKey!==key)return;
    element.dataset.shortOutlookLoading='0';element.dataset.shortOutlookAt=String(Date.now());
    element.innerHTML=renderShortOutlook(result,{symbol,source,compact});
  });
}
function refreshChartOutlook(force=false){requestShortOutlook($('#chartOutlook'),state.chart.sym,{force});}
function refreshGoldOutlook(force=false){requestShortOutlook($('#goldOutlook'),GOLD_SYMBOL,{force});}
function refreshWatchOutlooks(force=false){
  $$('[data-short-outlook]').forEach(el=>requestShortOutlook(el,el.dataset.shortOutlook,{compact:true,force}));
}
function refreshDrawdownOutlook(force=false){
  const symbol=$('#ddSym')&&$('#ddSym').value;
  if(symbol)requestShortOutlook($('#ddOutlook'),symbol,{force});
}
const volCache={};
function learnVolatility(){
  const g=Number($('#volGran').value), syms=[...document.querySelectorAll('.volSym:checked')].map(c=>c.value).slice(0,5);
  const out=$('#volOut');
  if(!syms.length){ out.innerHTML='<span class="faint">Tick at least one instrument.</span>'; return; }
  out.innerHTML='<span class="faint">Comparing realized volatility on real candles…</span>';
  const ppy=(365*24*3600)/g;
  Promise.all(syms.map((sym)=>{
    const key=sym+'|'+g;
    if(volCache[key])return Promise.resolve(volCache[key]);
    return historyCandles(sym,g,400)
      .then((j)=>{ volCache[key]=j; return j; })
      .catch(()=>null);
  })).then((res)=>{
    const rows=res.map((p,i)=>{
      if(!p)return{sym:syms[i],na:true};
      const closes=p.candles.map(c=>Math.log(c.close));
      const rets=closes.slice(1).map((v,i)=>v-closes[i]);
      const mean=rets.reduce((a,b)=>a+b,0)/rets.length;
      const sd=Math.sqrt(rets.reduce((a,b)=>a+(b-mean)*(b-mean),0)/(rets.length-1||1));
      return{sym:syms[i],vol:sd*Math.sqrt(ppy)*100,n:rets.length};
    });
    const ok=rows.filter(r=>!r.na), max=Math.max.apply(null,[1].concat(ok.map(r=>r.vol)));
    out.innerHTML=rows.map((r)=>{
      if(r.na)return'<div class="row between" style="margin:4px 0"><span>'+r.sym+'</span><span class="faint">unavailable</span></div>';
      const w=Math.max(2,Math.round((r.vol/max)*70));
      return'<div class="row between" style="margin:4px 0"><span style="min-width:86px">'+r.sym+'</span><span style="flex:1;margin:0 10px"><span style="display:inline-block;height:9px;width:'+w+'%;background:linear-gradient(90deg,var(--brand),#e5b567);border-radius:4px;vertical-align:middle"></span></span><b class="mono">'+r.vol.toFixed(1)+'%/yr</b></div>';
    }).join('')
    +'<div class="hint">Annualized realized volatility, last '+ (ok[0]?ok[0].n:0) +' candles per instrument · statistical description of the past, not a forecast.</div>';
    $('#volSrc').textContent='Source: deriv-public (live provider) · method: stdev of log returns × √(periods/year) on '+(GRAN_LABELS[g]||g)+' closes.';
  });
}

/* Sniper record: honest tally of the sniper's own booked trades on this device */
function renderAtRecord(){
  const el=$('#atRecord'); if(!el)return;
  const rows=(state.history||[]).filter(h=>h.at);
  if(!rows.length){ el.textContent='No sniper trades booked yet.'; return; }
  const wins=rows.filter(h=>(h.pl||0)>=0).length, losses=rows.length-wins;
  const net=rows.reduce((a,h)=>a+(h.pl||0),0);
  el.innerHTML='<b>'+wins+'W / '+losses+'L</b> ('+Math.round(wins/rows.length*100)+'% win rate) · net <b class="'+(net>=0?'up':'down')+'">'+fmtMoney(net,true)+'</b> over '+rows.length+' sniper trade'+(rows.length===1?'':'s')+'. Losses are part of trading — the guard pauses the sniper after 3 in a row.';
}

/* ================= Brand & logo (Settings) =================
   BRAND_DEFAULT is the built-in Shelricktech brand every device starts with.
   A name/tagline/logo set in Settings replaces it on THAT device only
   (localStorage via settings). The logo below is generated from
   branding/shelricktech-logo.jpg by scripts/make-brand-assets.py. */
const BRAND_DEFAULT={name:'Shelricktech',tag:'INVESTMENT',logo:'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAQDAwQDAwQEBAQFBQQFBwsHBwYGBw4KCggLEA4RERAOEA8SFBoWEhMYEw8QFh8XGBsbHR0dERYgIh8cIhocHRz/2wBDAQUFBQcGBw0HBw0cEhASHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBz/wAARCADcANwDAREAAhEBAxEB/8QAHQABAAICAwEBAAAAAAAAAAAAAAcIBQYBAwQJAv/EAFsQAAEDAgIFBgYJEAcECwAAAAEAAgMEBQYRBxIhMUETUWFxgZEIIjKhscEJFBUjQlKCstIWFzM0Q1VWYnJzdZKUlbPRGCQ3U2Oi0yUmVMInNURFRmR0g5Ph8P/EABsBAQACAwEBAAAAAAAAAAAAAAAFBgMEBwIB/8QAPxEAAQMCAgYIBQMBBwUBAAAAAAECAwQFESEGEjFBUXETImGBkaGx0RQyweHwM0JSIwcVJENTcvEWNIKSomL/2gAMAwEAAhEDEQA/AL/IAgCAIAgCAIAgCAIAgCAIAgCAIAgCAIAgCAIAgCAIAgCAIAgCAIAgCAIAgCAIAgCA4Lg0EkgAcSviqiJiowMZVYktFGcprjTNcOHKAnuCj5rvQwfqTNTv9jajoqiT5WL4GOkx7YY91YX/AJMTj6loP0otjf8AMx5IvsbDbRVu/Z5odX1w7F/xEo/9lyxppXbf5r4Ke/7lq/4+aHphxxYJ8gLjG0nhI1zfSFsx6RW2TZMic8U9TE+1Vbdsa92ZmKa4UlaM6aphmH+G8O9ClIamGZMYno7kqKab4pI/naqc0PSs5jCAIAgCAIAgCAIAgCAIAgCAIAgCAIAgCAxl1v8AQWVmdXOGvIzEbdr3dQUdX3aloG41D8F4b17jZp6OaoXCNuPoaLdNI1ZMSyghZTx8HyeM89m4edUev0zneqtpGaqcVzX2TzJ+nscbc5nY9ibDUa66VtxJdVVc02fB7zl3blVai4VVUuM8iu78vDYTEVNDCmEbUQ8G7ctbJDYPz8FfEU9IfjnXo+n5cdi+oemnXrujcHMJa4biDke9e2KrVxauB6VEVMFM7bsb3u16ojrXzRj7nP447ztHepuk0gr6bJJNZOC5/fzI+a0Uk21mC9mX2N3s2lOiqdWO5wmkkOzlWeNH28R51baDS2CXBtU3UXjtT3QgarR+aPrQLrJw2L9zfKeohq4WTQSslieM2vY7MHtVsjkZI1HsXFF3oQD2OYqtcmCnavZ5CAIAgCAIAgCAIAgCAIAgCAID8ySMiY573BrGjMuccgAvL3tY1XOXBEPqIqrghH2IsfucX01pOQ3OqSN/5I9ZVAvGlyrjDQf+3t7qWKis2x9R4e5oUs0k0rpJXue9+1znHMk9aockjpHK964qu9SwMajERrUwQ6iSvJkU4OWW1EB+Y43SPDGNc953NaMyexZWsdIuqxMV7D6qtamLlwQy9NhC91gHJ2+VoPGXJg86lqfR64zZtiVOeXqaUl0pI9r8eWZkodGl6kHjvpIuuQn0BSkeh9e75lanf9jVdfqZNiKvd9zuOiy6ZfblH/m/ks//AEXV/wCo3z9jwmkMCfsXyPHUaML3HmWOpJehshHpCxP0Qr2/KrV7/dDMzSCldtRU7vuYauwdfaBpMtsnc0fCiykH+XNR09iuEGb4lw7M/Q3obpSSfLInfl6mvPa6Nxa8Frxva4ZEdii3NVq4OTBSRaqOTFFxQyNkxHccPT8rRTlrSc3xO2xv62+sbVv2+51NA/WhdlvTcvca9XQQVjcJUz470JkwpjqhxM0Qn+rXADMwPPldLTxHnXSbTfILgmr8r+HtxKTcbTNRLrbW8ffgbUpsiggCAIAgCAIAgCAIAgCAIDrqKiKlhfNM9scUY1nOcdgCxTTMgjWWVcGptU9MY57ka1MVUibFGKpr5M6GIujoGnxWbi/pd/Jcmv2kMlxescXViTdx7V+iFut9ubTJrvzf6cjWnZquJjgShwdy9YH09dttNZdpuRo4HSuHlHc1vWdwW7RW6prn9HTsx9E5qYZ6qKnbjKuBvlq0bU8erJcp3Su3mKLxW9p3nzK9UGhkTMH1btZeCZJ47V8iv1F9e7KBME4rtNxobXRWxmpSUsULfxG5E9Z3lW6moqelbqwMRqdiELLPJMuMjlU9a2jEeS4XOktcPK1czY2cNhJPUBtK9MY564NMckrI0xeuBpl10s2q3a3JWrEFaB8Kntcob3vDVuxW6R+1zU5uQjZrxDFsY93Jq/XA1G4eEbQ0LsnYaurD/wCYLYvSt9lie7/Mb3ZkXJpTGzbE7vyPHH4TdvcfHw9VhvO2oYfUF7XR6RP3p4KYk0uiXbEvih6ZNOOBb+0R3a01rM/hy07X6vymu1h2KOrNFFqG4Sta/wBSRpNM4Ylxarmenkp5n0GDsSEnDWJqVlQd1JWPLCTzAuAPpVGuegEsaK+nRW9i5p4psLrbNOaaZUZK5HeS+C7TAXG1XHD1UxtXDLTTNOtG8HYSOLXDYexUaeiqaCRElarVTYvspeKeqp6yNVjVHIu1PdCUcB6RBdXRWy6vDa7dFMdgm6DzO9KvFjv6VOFPUrg/cvH7+pU7xZVp8Z4M2b04fb0JGVqK4EAQBAEAQBAEAQBAEAJyGZ3Iq4AirGWJjdqg0tO7+ownePujhx6ubvXJ9J76tdL8PCv9Nv8A9Lx5Ju8S2Wug6BvSvTrL5J7mp8VVCZOHEAr01QbnhvAstwDKq460NMdrYhse8dPMPOrrZNFX1KJPWYtZuTevPgnmQlfeUjxjgzXjuT3JIpKKnoIGwU0LIom7mtGQXRaemipo0ihajWpuQrEkj5Haz1xU71nPAQBAEAyQHXLBHOwsljZIw72vAI86+oqpmh5c1HJgqGp3rRbhG/BxqrHSNlcPstO3kXjpzZl51uQ3Gph+V6+vqR9RZ6Ko+eNMezL0IrxP4NzmtfNhy5lxG0U1dx6BI0ekdqmKe/7p296exXazRTa6lf3L7kJ3/Dd2wxWGju9BNSTfBEjc2v6Wu3OHUp+CojnbrROxQqlVRzUrtSdqov5sPbZscXuywGlhrXTUB8qjqhysJ+S7d1tIK1K600dexY6iNFRTct97rrc9H00qph3oZqmxdRVUjS+J1FIeAeXMB6Hbx2965Lf/AOz6opMai2Kr2/x/cnLj6nYNHv7R6Wrwp7oiRv2a37V58PQsTo3xyMQUwt9bIDcYGZtkJ+zs+N1jj3r5Y7q6patPUZSN47/vxJG82tKdUqIM43cN32XcSArEQIQBAEAQBAEAQBAEBpmPL+aKlFugeRPUNzkI3tZ/9+jNUzS68fDQ/BxL1n7exv39CatFH0r+memTfX7EZErl5aT8ofSR8IYMEIjuFyjzmPjRQuHkdLuno4LpOjejSRIlXWN621G8O1e3s3FZud018YoVy3rx+xvavRAhAEAQBAEAQBAEAQHgvFkt2IKGShudHDV0sm+OVuY6xzHpG1ZIpXxO141wUwz08VQxY5WoqdpXHSNoIq7Eya5Yc5Wtt7QXSUrvGmhHO347fOOlWigvTZVSOoyXjuX2KPddHHwIstL1m8N6cuPqQup8qpnMOYprsNV1PVUkpBheHtaTsB6PWOKrd50apri5KhnUmTY5PRyb08y1WDSuqtSLTv8A6kDtrF9WruXyLlYNxZRYzsNNc6J7TrjKWIHN0Ug3tP8A+2jIquSQTQLqTtwd5d3YXeCrgqm9JTuxb596blM+sZnCAIAgCAIAgNTrMQuueLosN26TbSMFVcpm/c2fAiB+M87TzNB51tNg1YemfvyT6r3epHvqukqUpo92bl4cE5r6GzVdVHRUs1RM7KOJpe49AUfUTsp4nTSLk1MVJONjpHIxu1SD7lXy3Ovnq5vLldnl8UcB2BcNrqx9bUPqJNrl8E3J3IXqngbBEkbdx5VqGY3bAmGRVPF0q2ZwsPvLDuc4fC6hw6epXrROxJMqV1QnVT5U4rx7t3aQN3r9RPh41z3+xJS6SVoIAgCAIAgCAIAgCAIAgCAg/S7oZZdmT37DsAZcW5vqKNgyFRzuaOD+j4XXvn7XdliwhnXq7l4fb0KnfLCkyLUUydbenHl2+pWogtJBBBGwgjIhWrEoaoqZGy4HxtccC3llfQO1o35NqKdxyZOzmPMeY8OrMLVrKNlXHqP27l4G/brhLQS9JHs3pxLk4ZxJQYss1PdLbLylPMNoPlRuG9rhwIVGqIH08ixyJmh1Ckqo6uJJolxRfzAy6wmyEAQBAEBqukLGUOB8MVVzfquqT71TROP2SU7h1DaT0ArboqVaqZI02b+RH3OubQ07pV27ETiprmhC0zwYVkvdc50tyvs7quWV/lObnk3Pzn5S2rvK1Z+iZ8rEwQ0dH4HNplnkzdIuK/QzWkO5GCghoWHxqh2s/wDJb/M5dy5pprX9FTNpWrm9cV5J7qXiywa8qyr+31UjM71zItJkbDaJL1c4qVuYYfGkcPgsG8+rtUpZ7a641bYE2bVXgn5katZVJTRK/fu5k1QQR00McMTAyONoa1o3ABdsiibExI2JgiZIUhzlcqudtU7F7PIQBAEAQBAEAQBAEAQBAEAQFeNO+jEQmXFVohAY4518LBuJ+6gfO7+dWWzXDHCmlXl7exStI7QiY1kKf7k+vv4kAblZSmEi6ItIT8EX5sdTIfcatcGVLTujO4Sjq4846goy6UKVUWLfmTZ7E5Y7mtDNqvXqO29nb+bi4DHNe1rmkOa4Zgg5ghUg6Wi4pihyh9CAIAgKoaZsSy41x3FZaJ5fS0UgooQ07HTOcA93fk35PSrhaYEpqZZn7Vz7txzu/Vbq2tSnjXJq4JzXb7FpbbQxWu3UlFCMoaaJsLB0NAA9CqMj1e5XrtU6BFGkTGxt2ImBFuNK727iCoAJ1IMoR2b/ADkrjmlVX8RcXomxnV8NvmXS0w9HTtXjma7xKrpJko4BtQo7Uax7cpqs6w6GDd37SuraIW74ej+IcnWkz7t3uVO8VHSTdGmxvrvNtVtIgIDjNAM0BzmgGaAZoAgGaAZoBmgGaAZoBmgCA654I6mGSGZjZIpGlj2OGYcCMiCOZfUVUXFDy5qORWrsUphpOwS7AuKJ6GMONvnHLUjzxjJ8nPnadnceKvVurPioUcvzJkv52nLrxb1oalWJ8q5py4dxpgOS3yKLVaA8aOv+G32erl1q605MaXHa+A+QezIt7AqdeqToZukamTvXedE0ar1qKfoXr1mem72JcUMWQIAgNa0gYk+pLCF1urSOXhiLYQeMrvFZ5yD2Laoqf4idsfH03mhc6v4SlfNvRMua7Cq+iKhN10k2JkhL9SZ1S8u25ljS7M9oCt90ckdI/Dkc9scazV8eOeePhmXLc4MYXOOwDMqiOcjUVVOoomJBVTO6pqJpnHN0j3PJ6zmuCVMqzTPkX9yqvipf4majGtTcgoaR1dXQUrPKmeGZ82ZXuipnVU7IG/uVEPk0vRRukXchOkMTIIY4mDJkbQ1o5gF3eKNsbEY3YiYeBQnOVyq5dqnFRURUkEtRPKyKCJpe+R7g1rGgZkkncANua9nwoHps8Nq93S41Vp0cSNt1niJj913xh9RU5bC6NrgRGw8CQXHf4u5AVmvGkrGl/kdLdMW36sc7aeWuEpHcHZDuQGEdfrg45uutaeurf9JAPd2vP/etZ+1v+kgHu3XffSr/AGt/0kBP3gZ3SqqtPloilrqiZhoawlj53PB975iUBKXsgdfPR3HAQhq5oNaGtJEcrmZ+NDzEZoCmAvlf99Kv9qf9JADe6/76Vf7U/wCkgOReLjvFxrf2mT+aAG9XBu+5Vg66p/0kBx7uV+X/AFpWZf8Aq3/SQD3brvvpV/tT/pID666D5HS6HcBSPe57nWWjJc45knkm7c+KA35ARtptwgMT4NqKiGLXuFrzqYchtLQPHb2t29bQpS0VXQVCIux2S/QgtIKH4qkVzU6zM0+qeBUIq7qc0N00VYldhbHFrqi/Vpp3+1ajbsLHkDM9R1T2KPudP09M5u9M07iVstWtLWMeuxcl5KXSVEOphAEBAvhLXt0dBZbNG77PI+qlHQwarfO49ysWj8OL3yruy8Sn6WVGEccCb1xXu2GmeDvSCfH75SPtehlcOsuY31lb19dhTInFU+pF6LM1q1XcGr9C0N2k5K11snxYXn/KVQ7g/UpJXcGu9DpMCYytTtQg4bGjqXB0L6bLgKk9s4hZKR4tPG6Tt3D0q16H0/S3BHr+xFX6fUi7zJqU2rxX7ksLrJUStPhvY2qcMaImWmjldFPiKsbRSOacjyAaZJBn06rWnocUB83qKjnuVdS0VLGZaqqlZDFGPhPe4NaO0kID6eaLvBM0fYFstI27WSixBftUOqa64Rcs0vy2iON3itaDu2Z85KAkwaKMBD/wRhr91QfQQHP1qcBfgRhr91QfQQHH1qcBfgRhr91QfQQHutOAsKWCtbXWnDFlt9awFraikoIopADvAc1oORQHpvmEsP4mdC692K2XN0AIiNdSRzGMHLPV1gcs8hu5kBifrU4C/AjDX7qg+ggH1qsB/gThr91QfQQHyi0u0tPQ6Vcb0tJBFT0sF5q44oYmBrI2iVwDWtGwADgEBZrwEMKWHE1Njz3bsdsunteSiERrqSOfk82y56uuDlnkM8uZAXD+tTgL8CMNfuqD6CAfWqwH+BOGv3VB9BAbPSUdPb6SGko4IqalgYI4oYWBjI2gZBrWjYABwCAxeHb57qe3qSctFxt0xgqGDZnxa8Dmc3I944LBDLr4tXai4L+dprwTdJrNXa1cF+i95mnNDmkEAg7weKzmwuZR/SBh76lsYXa1taWwxTF0P5t3jN8xy7F0Chn6enbJv380OTXOl+FqnxbkXLkuaGtgkeScncDzLbNDkXowXePqgwnZrkXaz6mlje8/j5ZO84K55VRdDM+PgqnXaCf4imjl4ohnVrm2EBUzwgLk6t0hT0+tm2ipooQOYkF5+cFcrHHq0utxVfY5xpNLr1yt/iiJ9TKeDXl9WN0z3+55y/8AkYsV/wD0G8/obGif/dP/ANv1QsffQTZbhl/cP+aVQbsirQzYfxd6HR6X9dnNPUhPguGF7N50aw51Fxmy3NYzzk+pX/QWPrzSck9Sv352TG8yQ10UrhTT2QemldhnA9SAeRir6iNx4BzogR5muQFIcK3puHcUWO8uYZG22ugq3MG9wjka8juagPszY73b8R2iiu1rq4qu3V0TZoJ4jm2RjhmCEBkEAQBAEAQBAEB8edM39r+Pv05W/wAZyAtZ7HoP6rpCP+LQ/NmQF2kAQBAQ/jC8OwRpQoLrnlQXOnbHVDgQHapd1t8U96h6iT4erSTc5MyCq5fha1su5yZkvtcHNDgQQdoI4qYJ0rZ4StmEF7s12Y3IVUDqd5HFzDmPM89ytOj8uMb4+C4+JRdLINWWOZN6YeH/ACQarCVEtxoCrTV6OKOMn7Vnmh7NfWHzlS70zVq3LxwU6Vo3Jr0DU4KqeZJyiSeB3IClWlac1GkXEb3HPKqLB1Na1vqV8tiatJGnYcrvTtavlXtNn8HiqEGkB0ROXtiilYBzkFrvUVqX1uNMi8FT6m/ou/VrcOLV+haauiM9FUxDe+Nze8FUarj6SB7OKKnkdJidqvR3BSCxsAHFcEwwyL8ikg6NPsNy59dnoK6NoL+lPzT0Url++dnJTe1fSAIp8InRZJpd0XXSxUmoLvC5tZby85N5ePPJpPAOaXMz4a2fBAfJ6vttVaa6poK+mmpa2lkMU1PMwskieDkWuB3EIDbME6XMcaOWOiwxia4W2me7XdTMeHwl3PybwW59ICA3weF9plGQ+q9p67dTf6aA/TfDB0yNcD9VsZy4G203+mgNmw54cuk201LXXWOzXqn+EyWl9rvI6HxnIHraUBdHQlp8w3putM01sD6K8UYBrLXUOBkhB3PaRsewnZrDjsIBQErIAgCA+POmf+1/H36crf4zkBa32PT7U0hfnaH5syAuygCAICHdPtGHW+y1eX2OaSInoc0H/lUNeG9Vju0gb63qMd2m06JsQG+4PpmyP1qmhJpZMztIb5J/VI7lt26bpYEx2pkbtrn6anTHamRrHhG0IqMEUtVlm6lrWHPmDmuafOQrTYX4VKt4opFaVR61Gj+Dk88irCt5z0tF4NsrnYMuDCfFZXuy7Y2Ko39P8Q1ez6qdA0UXGkcn/wCvohMqgy0BAUi0kgt0gYmB3+35T51frf8A9rHyQ5Rd0/x03+5T16JrmLVpFsE7jkySf2uT+caWekheLnH0lI9E3Jj4GSyS9FXxO4rh45F0uCoh1MhC70ntG6VlPt97lcB1Z5jzFcKudOtNWSwrucvhu8i9UsnSQsem9DbdGsuU1yi5wx3pCuOgsnWnj/2r6kPfm/I7mSEuiFdCAjTSXoEwHpYdy+IrIx1yDQxtwpXmGpaBuGu3ygOZwIQEH3D2P7B00rnUOKsQU7DubI2CXLt1AgMcfY97D+HF4/Y4UB1z+x62d0ZEGO7myTgZKGJw7gR6UBW/Th4O2JdB09JPX1EFysda8xU9xpmlg1wM+TkYcyxxAJG0ggHI7CEBrWh3H1Vo00k4exHTSuZFBUsiq2g7JaZ7g2Vp+Sc+toPBAfYRpDgCDmDxQHKAID486Zznpex7+nK3+M5AWt9j0+09IX52h+bMgLsoAgCAjHTqwHCFM7i2tZ816i7v+gi9pD3pP8Oi9qfU1DQPdjBfLjbXHxKqATNH4zDl6HeZadolwe5i7zRskuEjo13pj4G96cKcT6Mr0Tvi5KQdkrVcrQuFYzv9Dc0hbjb5OzD1Qp2d6vBzEtP4OUHJ4Gq5P72vkPcxg9Sp9+XGpROxPqdC0VbhRqvFy/Ql9QpZgdyAplphozR6ScQMIyEkrZR1OY0q9Wp2tSM8PM5dfY9SvlTiuPihpdLUyUNTDUwnKaB7ZWH8ZpBHnC33tRzVau8i43qxyPbtTPwL6We5RXi1UVwhIMVXCyZuR4OAPrXOZWLG9WLuyOwQSpNG2RuxURfEj/SFQGC6xVYadSpZkT+M3Z6Mu5cs01o1iq21CJk9PNPsW2yTa0Sxru9FPNgGq5DEHJE7KiJzO0bR6CsGhtR0dw6Nf3tVPDMy3qPWp9bgpKy6uVIIAgCAIAgK8eGuymdoEupnDeUZW0Zg1t4fywGzp1S7zoD5jPzMb8t+qckB9sLHr+4tu5TPlPa8etnz6gzQGQQBAfHnTOP+l7Hv6crf4zkBa32PT7U0hfnaH5syAuygCAICL9O0obhKkjz2vrWeZj1FXdf6KJ2kPe1wgRO33Iq0WVZo8e2d2eyVz4T8phHpyUTb3atQ0hLW/VqmeHkTRpoeGaMb/n8KOMd8jFfLSmNZH+bibvy4W+XknqhTbeVeTl5cPQhb/aGja0EjJ1TylQflPOXmyVIu8mvVv7MvBDp2j8XR0EfbivipIajCaCAq34RtqNJjKjrwPErqQAnndG4g+ZzVbrDLrQOZwX1Of6VQ6tU2T+SehDqnCsYlqvB8xKLtg59qkfnUWmTkwOJidm5h7DrDsVPvdP0dR0ibHeu86HoxV9NS9Cu1nouwkDFlpN3s00bG5zxe+xdJHDtGYVJ0ht3x9E5jU6yZpzTd37C5W6p+HnRy7FyUiW21pt9ypavb7zI1x6s9vmzXJLfUrSVUc/8AFUX3LhURdNC6PihOjHtkY17CC1wzBHELurXI5qObsUoSpguCmJxXie34Mw5c8QXaR8dttsDqid8bC9wY3eQ0bT1L0fCDj4bOiMHI3O6fuub+SAf02dEf30un7rm/kgOP6beiP753T91zfyQH4n8N7RNFC57K27zOG6OO2SBx/WyHnQFTfCP8Jio03GjtFtoJrbhehm5dsU7gZqqXIhr36uxoaCcmgneSTuyAjrQ5o+rNJ2kiwYdpYnvgmnbNWSNGyGmY4OkeebZ4o5y4DigPsG0BrQAMgNw5kBygCA+POmb+17Hv6crf4zkBaz2PT7U0hfnaH5syAu0gCAICGNP1YBBY6MO2ufJMR1ANHzioS8uyY0gL67qsbzUjDArizGdgI/42Id5yUVRr/XZzIehyqY+aEzaf6v2ro5qo88jU1EMQ6fG1v+VdGsrdarReCKTGkr9WgcnFUTzKmwQSVU8cEQLpZniNgHFxOQ85Vyc5Gorl2Ic4YxXuRqbVL52O2R2WzW+3RZcnSQMhGXHVaB6lzuWRZHueu9cTsFPEkMTYk3IieB71jMwQEP8AhE4fNzwdBc42ky2ucPcRwjf4rvPqnsU1Yp9SoWNf3J5oVrSil6WkSVNrF8lyX6FWNyuBzw3jRRjD6jMY0lVM/Vt9V/VqrmDHHY75Lsj1ZqPudL8TTq1NqZoS9krvg6pHO+Vcl9+4ucCHAEEEHiFRTqKEUY4sJtVxNVC3KkqiXbNzH8R27+9cn0rtHwdT8RGnUf5LvTv2oW201nTRdG5es30NxwLdRcLKyFzs5qT3t3Pq/BPds7FcdFLh8XQpG5etHkvLd5ehDXan6GdXJsdn7mI03YfuWK9EuMbLZ6Y1V0r7dLBTwB7WmR5GwZuIA7SrORZ853eCZpiOf+5c37bTf6iA/P8ARL0yHfgyX9tpv9RAcjwStMYz/wBy5f22m/1EB3QeCHpjnOqMIcn0yXCmA/iIDdcK+AlpCu1Qz3dr7PZKTMa5EpqpcuhrQG59bkBdHQ5oOwxoVs0lHZIpJ6+qyNXcanIz1BG4bNjWjbk0bB0nagJLQBAEB81dJ/gxaVsQaScX3a3YSknt9fdaqop5RWU7RJG+VzmuyMgIzBG9AWE8DLRPjDRdTYzbi2zOtjrhJSOpw6eOTlAwS63kOOWWsN/OgLTIAgCArhpruYrsY+1mnNtDAyI/lO8Y+kKs3aTWn1eCFTvMuvUavBDXNH0JnxvYWgZ5VTXfq5n1LWokxqGJ2mrb241LOZvHhL3UNoLDa2u8aWV9S8dDW6o87z3LqOj8WL3ycEw8TNpbNhHHCm9VXw/5I70H4aOIMeUkz2Z0tsHtuQ8NYbGD9Y5/JKk7xUdFTK1NrsvchdHqT4isa5djM/bzLfKlHSggCA8N4tdPe7VW22qbrU9XE6F46HDJe4pFjej27UMU8LZo3RP2KmBRW9WmosV2rbZVt1amjldC/pIO8dBGR7V0KGVs0aSN2KciqIHQSuiftauB4VlMJafQVpCZiGytsNbL/tS2xgRlx2zQjYD0luwHsKp95oehk6ZidV3kp0LRy5pUQ/DyL12+afYlW5W+C6UctLUN1o5Bl0g8COkKt1tHFWQugmTFF/MS1wzPhekjFzQjKhNTgjEYZU5mnk8VzgNj4ydjh0j+a5pSLNo7c9Sb5HZY7lTj3byzzalypdZnzJ68O8lZrg9oc0gtIzBG4rqjXI5MUKoqYZKc5DmX0+DIcyAZDmQDJAEAQBAEAQDIIAgCAIDpq6qKipZqmdwZDCwyPceDQMyV8c5Gorl3Hlzka1XLsQp7ebnJertXXGXy6uZ0pHNmdg7BkFS5pFker13lDmlWWR0i71Nz0MW81mN4ZtXNlHBJMesjVHzlvWpmtUIvBCQs7NepReCL7Gq6cb+L3j+uYyTWp7cxtIzmBbtf/mJHYuuWeDoqVFXa7P2ILSKq6etcibG5e/mTnoPwc7C+D46mpj1LhdSKmUEbWsy97aeobetxVfu9V086o3Y3L3Lbo9QfC0qOcnWfmv0QkxRRPBAEAQFefCJwSWyU+KqSPxXatPWho3Hcx5+afkqy2Kr20zuafVPqUrSm37Kxidjvov08Cv6spTD3WW9VuH7rS3K3zGGspn68bxu6QRxBGwjmKxTQsmYsb9imanqJKeRJYlwVC5uAMdUOPLHHXUxbHVR5MqabPN0L/W07weI6c1Rq2jfSyajtm5eJ1G23GOvhSRm3enBfzYZq82amvdI6nqG7d7HjymHnCg7lbYLjCsMycl3ovYTNNUvpn67P+TDYenq7LM2y3M5j/slR8GRvxc+ccyiLPLPQPS3Vn/g7cqcOacDcrWx1CfEwf+ScF48jalZyLCAIAgCAIAgCAIAgCA89dXU9to56urmZDTQML5JHnINaN5XprVeqNamKqeJJGxtV71wRDigqJKukinkhdCZRrCN/lNB3A8xy3jgjkwXARuVzUcqYYkdaa8Si2YeZaYX5VVyOTgN7Yh5Xech3qJus+pF0abXehFXio6OHok2u9Cu6rRVSWdHFVFg7BOJMWVIGYygpwfhubuA63uA7FaNHaNZ34J+5cO5NpM0UjaOklq3ck/OZoeiPAs2OsUurq9pktlHJy9U9+6aQnWDOnM7T0da6LdKxtLD0bPmXJOxOJX7JbnV1T0subWrivavD3LcgZDIblSzpIQBAEAQHkultpbxbqmgrYmy0tTGY5GHi0he45HRuR7VwVDHNEyZixvTFFyKV48wXV4GxBUW2o1nw+XTzkbJoidh6xuI5x1K+UVW2qiSRNu9OCnK7lQPoZ1ids3LxT82mrkbVtkeZ3CeK7lg28Q3O2S6krPFfG7yJmcWOHEejeFr1NLHVRrHIn2NuirZaKVJYl9lTgpb7AmkC1Y9toqaF/J1UYHL0jyOUhPrbzOG/r2Kk1lFJSP1X7Ny8TpluucNfHrxrnvTen5xNnqKaKriMczA9h25HgeBHMelR00LJm6kiYoSbXuYuLVOxrdVobmTkMszvKyImCYHk5X0BAEAQBAEAQBAEB566uprZSTVdZPHBTQtL5JZHZNaOclemMc9yNamKqeJJGxtV71wRCMbNdZ9LOIRVMjfFgy0TB0bXjI3CobtaXD4jNjsufLPmErNElBFqr+o7/wCU91IGnnddZtdEwhYv/s72Qk6trYLdRz1dVK2KngYXve7c0DeVDOcjEVztiE+97WNVzlyQqhjDEs2LL/VXKQFsbjqQxn7nGPJHXxPSSqjVVCzyK9e7kUirqVqZVkXZu5GEgglqZ4oYWF80rgxjRvc4nIDvWu1quXBNprtRXKjU2qb9jChrMQV1i0aWDKRtsaJK+YeQJiM3OceZusT0lwG8Lqlkp47bSfES8ME7f+V8jZuTZKqWO1037fmXdj28vVSecJ4XocH2KmtNA08lCM3yOHjSvPlPd0n+Q4KKqah9RIsj9qltoqOOjhSGPYnmvEzawG2EAQBAEAQGpaQsB0WPrG6iqCIquLN9LUgZmJ+XnadxHrAW5Q1j6STXbs3pxI2526Ovh6N2SpsXgv5tKcX6w3DDV1qLZc6d0FXAcnNO5w4OaeLTwKvEE7J2JJGuKKcwqaaSlkWKVMFQxqzGA9tpu1dYq+Gvt1VLS1cJzZLGciOjpB4g7CscsTJmKyRMUUywTyQPSSJ2CoWOwBp+t92bFQ4lDKCv2NFU3ZBKen4h69nSNyq9bZJI8XwdZOG9PcvNt0limwjquq7juX29CaI5WTRtkje18bxm1zTmCOcFQSoqLgpaUVHJih+18PoQBAEAQBAEAQGo400kWLA9O43CpElYRnHRwkOlfzbPgjpOQW5SUM1UuEaZcdxG191p6Fv9V2fBNpBsFXifT5iEU8jnUOHKV4dKyI5xwjhmfhyEbs9g35DjPubBaYtZOtIv53IVRr6q/Taq9WNNuGz7qWStFpo7DbKa3UELYaSmYGRsbwHrJ3k8SVWJZXSvV71xVS8QQsgjSKNMEQgzS3pBF7ndZLbKHW6B/v8AK07J3jgOdoPeepVm5VvSL0Ua5Jt7Su3WvSVehjXJNvaRUVEKQhvmjyx175H3ejpRPWsJht7JPI5cjxpXngyMHM85IA2qesdG2SXppsmN8+RJUMEn6saYu2N4Y8V7E9cicMD4Ho8F2+SNj3VNxqncrWVsg8eokO0k8wzJyHrVmq6t1S7FckTJE4IWC329lGxUTNy5qu9VNqWoSAQBAEAQBAEAQGn6QNHdsx9bhFVDka6EH2vVsGbozzH4zTxHdkVu0VdJSP1m5ou1CMudrir49V+Tk2Lw+3YVIxdg67YLubqG605Y45mKZu2OZvO13Hq3jirpS1cVUzXjXu3oc3rqCeik6OZOS7l5GAWyaQQG1YU0iYiwa4C13B4ps8zSze+Qn5J3dmS06m3wVP6jc+KbSRorrVUWUTsuC5p+ciZ8O+Enb6hrY79a5qWXjNSHlYz06pycPOoGosEjc4XY88lLTS6VxOyqGK1eKZp7kmWfSRhS+tBor9Qucfuckgjf+q7IqKloKiL52KT0F1o5/wBORPHD1NnZIyVgexwc07i05grVVMNpvoqLmh+l8PozQHguN8tloYX19wpKVo3meZrPSVkZE+TJjVUwy1EUSYyOROamgX3TzhC0tc2lqpbnONzKSMluf5bsh3ZqRhs1VJ8yaqdpDVOklFDk12svZ7kP4r0+4kvofBbAy0UjtmcJ15iOl53fJA61N01kgizk6y+RWq3Saqn6sPUTz8fYxuj7Rbd9Idb7eqXywWkv1pq6XMvmPEMz8o/jHYOncstdcoqNuozN3DhzNe2Wee4v6R+KM3qu1eXHmWssVhtuFbRDbrbAymooATlnvPFzjxJ4kqnzTvmeski4qdFp6eKljSKJMEQiHSXpXFYyazWGU8g7NlRWMOWuOLWHm53ceHOq5X3HWxjhXLevsQdyuiORYoVy3r7EODdkoQr5ncJYVq8XXiKgpQWs8qabLMRM4k9PADiVs01O6oejG95tUlK+pk1G95aq0WiksdupqGiiEdPTsDGjjlzk8STmesq2xxtjYjG7ELrFE2JiMYmSHuXsyBAEAQBAEAQBAEAQGOvlhtuJLfJQXSjiqqWTeyQbjzg7wekbVkimfC5HxrgphqKeKoYscrcUUrpjjwfbna3y1eG3uuNFtd7VeQJ2dAO5/mPWrPR3xj01ajJeO77FIuOjEsSq+l6ycN/3IaqaWejnfBUwywTsOTopWlrmnpB2hTrXNems1cUKu+NzHK16YL2nUvR4G1fQHbRtAPWvgPRS19XRHOmq6iA/4Urmegrw+NjvmRF7jIyaRnyOVO8ybMY4jjGTL/dWjdkKyT+axfCU67Y08EM6V9UmyV3ip0VGJL1VjVqLxcZRzPqpCPSvTaeFvysTwQ8OrKh+TpFXvUxjna7tZ2bnc52nvWVMskNdcVzUy2H8MXjFVV7Xs9vnq5PhFg8Rn5TjsHaVhnqYqdNaV2Bs0tFPVO1YWK708SfsCeD3R210VbieVldUDxhRx58g0/jHe/q2DrVbrL4+TFkHVTjv+xc7doxHFhJVLrLw3ff0JRv+K7Hg2jZ7dqI4A1uUVNEM3uA3BrBw7gqzUVUcPWkXPzLFPUw0reuuHZ9iBcb6ULnizXpIAaK1H7gx3jyj8d3qGzrVeq7i+fqpk0rNbc5KjqNyb68zRFHEWZnDWF7hiq5NobfFrO3ySO2Mib8Zx9W8rPT07536rENmmpZKl+pGn2LO4RwlQ4PtTaKjGtI7xpp3DxpX856OYcFaqamZTs1GlypaVlMzUZ3rxM+tg2QgCAIAgCAIAgCAIAgCAIDCYgwhY8UwiO72ynq8vJe9uT29ThtHYVngqZYFxicqGrU0VPVJhMxF/OJE1/8ABsttRryWS7T0jjtENS0Ss6tYZOHnUzDf5G5StReWRXKnRSF2cD1b2LmnuQtifR5f8JVXI3KjDWk5MmY7OOT8l3q3rY/6noWLhNrM5pinimJWKuz1VK7B7e/ca+631TfuD+wZrZj0gtkmydvfkaK00qftO6mslxrXasFJI93NsHpKz/3xQf67fFD0ykmeuDWqbHb9FWLbjkY7YxjT8KaqiYPnZry69UKf5iLyzN6OyVsmxmHNUT6m123QFc5dV11v1ot8XENl5V49A8605tI6ZvyJjzwQkYdGJlzmka3z9jc7Xo10ZYYLZbteoLnO3e2eobqZ/m2b+3NQtTpK52SPRqdm0loLNbKbrSv1l7Vy8ENln0vYRsFKKWz0sk0cexkVLAIYh35ehV6e8RYquKuX84kit1pIG6kKYom5EwQ0O/6ab/dGvioGxWyB2zOLx5cvyjsHYFFzXWZ+TOqnmR095nkyZ1U8yO6iplq5nzVEskszzm6SRxc5x6SVGucrlxVcVIlznOXWcuKnXnkF8wPBv+DNFN1xM6OprGvoLYdvKSN98kH4jT6Ts61I0tukm6zskJWjtUs+Dn9VvmpYOw4ft+G6BlFbadsMLdpO9zz8Zx4lWKGFkLdViYIWmCCOBmpGmCGTWUzBAEAQBAEAQBAEAQBAEAQBAEAQHRV0dPX076eqgjngkGTo5GhzT1gr45qOTByYoeXMa9NVyYoRfiLQdbK5z5rNUvt8p28i8GSI9XFveepRU9pjfnGuHoQ9RZYn9aJdVfIjG9aLMT2cuL7Y6rhH3SkPKj9Xyh3KKlt88f7ceRDT2upiX5cU7MzUJqd9JIWTQuheN7ZGahHYVpK1WrgqYGg5qtycmB+NVruDT2L4eTkADcMupfAgLgN5A7V9GJkLfY7pd3BtBbqupJ/uonEd+5ZY4ZJPkaqmaOnll+Rqqb3ZNCeILiWvuD4LdCd4eeUky/Jbs7ypCG1TPzfkhJwWWd+ci6qeKkrYY0W2DDRZMKc1la3b7YqsnEH8Vu4enpUvBb4Yc0TFeKk3TW2CDNExXipuq3SQCAIAgCAIAgCAIAgCAIAgCAIAgCAIAgCAIDpqKSnq2alRBFMz4sjA4edeXNR21Dy5rXZOTEw1RgfDdUSZbFbiTxFO0egLC6kgdtYngYHUVO7axPA6G6O8KsOYsNB2xArz8FT/AMEPH9303+mhkKTDFkocjTWigiI4sp2A9+SyNp4m/K1PAzNpoWfKxE7jKtaGgAAADgFmMxygCAIAgCAIAgCAIAgCAIAgCAIAgCAIAgCAIAgCAIAgCAIAgCAIAgCAIAgCAIAgCAID/9k='};
/* Once per device: clearing the name or tagline field used to store a copy of the
   built-in text of that time ("FREDRICK" / "TRADING"). Such a copy is not a custom
   value, so it is dropped and the device follows the current built-in brand. The
   marker keeps this to a single run: either word typed in Settings afterwards stays. */
if(!state.settings.brandMigrated){
  const b=state.settings.brand;
  if(b&&typeof b==='object'){ if(b.name==='FREDRICK')delete b.name; if(b.tag==='TRADING')delete b.tag; }
  state.settings.brandMigrated=1; store.set('settings',state.settings);
}
function brandName(){ return String((state.settings.brand&&state.settings.brand.name)||BRAND_DEFAULT.name).slice(0,24); }
function applyBrand(){
  const b=state.settings.brand||BRAND_DEFAULT;
  const name=String(b.name||BRAND_DEFAULT.name).slice(0,24);
  const tag=String(b.tag||BRAND_DEFAULT.tag).slice(0,24);
  const bn=$('#brandName'), bt=$('#brandTag'), bm=$('#brandMark');
  if(bn)bn.textContent=name; if(bt)bt.textContent=tag;
  if(bm){
    if(b.logo||BRAND_DEFAULT.logo){ bm.innerHTML='<img src="'+escHtml(b.logo||BRAND_DEFAULT.logo)+'" alt="logo" style="width:26px;height:26px;border-radius:8px;object-fit:cover;display:block">'; }
    else bm.textContent=(name.trim()[0]||'S').toUpperCase();
  }
  const al=document.getElementById('authLogo');
  if(al)al.src=b.logo||BRAND_DEFAULT.logo; /* login dashboard shows the brand mark */
  document.title=name.replace(/\b\w/g,c=>c.toUpperCase())+' — Trading Workspace';
  const ni=$('#brandNameInput'), ti=$('#brandTagInput');
  if(ni&&document.activeElement!==ni)ni.value=b.name===undefined?'':b.name;
  if(ti&&document.activeElement!==ti)ti.value=b.tag===undefined?'':b.tag;
}
/* Also at start-up: the login screen shows the logo before anyone has entered the app. */
applyBrand();
function bindBrand(){
  const ni=$('#brandNameInput'); if(ni&&!ni.__wired){ ni.__wired=true;
    ni.addEventListener('input',()=>{ const b=state.settings.brand=state.settings.brand||{}; const v=ni.value.trim(); if(v)b.name=v; else delete b.name; save(); applyBrand(); });
  }
  const ti=$('#brandTagInput'); if(ti&&!ti.__wired){ ti.__wired=true;
    ti.addEventListener('input',()=>{ const b=state.settings.brand=state.settings.brand||{}; const v=ti.value.trim(); if(v)b.tag=v; else delete b.tag; save(); applyBrand(); });
  }
  const fi=$('#brandLogo'); if(fi&&!fi.__wired){ fi.__wired=true;
    fi.addEventListener('change',()=>{
      const f=fi.files&&fi.files[0]; if(!f)return;
      if(!/^image\//.test(f.type)){ toast('Not an image','Pick a picture file (PNG, JPG…).','err'); return; }
      if(f.size>150*1024){ toast('Too large','Please use a picture under 150 KB (screenshots are usually much bigger).','err'); return; }
      const rd=new FileReader();
      rd.onload=()=>{ const b=state.settings.brand=state.settings.brand||{}; b.logo=String(rd.result); save(); applyBrand(); toast('Logo updated','Your picture now shows in the sidebar on this device.','ok'); };
      rd.readAsDataURL(f);
    });
  }
  const rs=$('#brandReset'); if(rs&&!rs.__wired){ rs.__wired=true;
    rs.onclick=()=>{ state.settings.brand={}; save(); applyBrand(); const fi2=$('#brandLogo'); if(fi2)fi2.value=''; toast('Brand reset','Back to the built-in Shelricktech name and logo.','ok'); };
  }
}

/* ================= News: market-moving feed + today's calendar (UTC) ================= */
/* The number saved on this device, otherwise the built-in one (WA_DEFAULT, top of this file). */
function waDigits(){ return String(state.settings.wa||'').replace(/\D/g,'')||WA_DEFAULT; }
function waLink(text){
  const d=waDigits();
  if(!d||d.length<8){ toast('WhatsApp number missing','Add your number in Settings (international format, digits only) — it stays on this device.','err'); return null; }
  return 'https://wa.me/'+d+'?text='+encodeURIComponent(text);
}
/* Auto WhatsApp: client pushes (signals/brief/trade results) when the toggle is
   on; the server's own timer covers the app-closed case when WA_AUTO_SHARE=true. */
function pushWA(text){
  if(state.settings.waAuto===false)return;
  api('/api/wa/push',{method:'POST',body:{text}}).catch(()=>{}); /* silent: wa.me taps remain the fallback */
}
async function waServerStatus(){
  try{ const r=await api('/api/wa/status'); return await r.json().catch(()=>({})); }catch(e){ return {}; }
}
/* Dedicated Gold/USD monitor: deterministic only; no orders and no silent source fallback. */
const GOLD_SYMBOL='XAU/USD';
const GOLD_REFRESH_MS=60000;
const GOLD_NEWS_MATCH=/(gold|xau|bullion|dollar|\bUSD\b|federal reserve|\bfed\b|powell|CPI|PCE|payroll|nonfarm|inflation|interest rate|treasury yield)/i;
let goldMonitorTimer=null, goldAnalysisBusy=false, goldNewsBusy=false, goldAnalysisAt=0, goldNextAttemptAt=0, goldAnalysisError='', goldNewsAt=0;
let goldChartBusy=false, goldChartReload=false, goldChartAt=0, goldChartError='', goldChartRows=[], goldChartSource='';
let goldCalendarDay='', goldCalendarEvents=[], goldCalendarError='', goldHeadlineItems=[], goldHeadlineError='', goldMt5Quote=null, goldLastNotifiedKey=(()=>{try{return localStorage.getItem('aurum_gold_signal_last')||'';}catch(_e){return '';}})();
function goldCalendarTime(e){
  /* The moment of an entry: its own `t` and day where the calendar gives them (the cloud's whole week), else its UTC clock on the calendar's day. */
  return goldCalendarDay&&e?eventTime(e,goldCalendarDay):null;
}
function goldEATTime(t){try{return new Intl.DateTimeFormat('en-GB',{timeZone:'Africa/Nairobi',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(t));}catch(_e){return '—';}}
function goldUsdEvent(e){ return /^(USD|US|UNITED STATES)$/i.test(String(e&&e.country||'').trim()); }
function goldEventAlertSeen(key){
  try{const a=JSON.parse(localStorage.getItem('aurum_gold_event_alerts')||'[]');return Array.isArray(a)&&a.includes(key);}catch(_e){return false;}
}
function markGoldEventAlert(key){
  try{const a=JSON.parse(localStorage.getItem('aurum_gold_event_alerts')||'[]');const n=Array.isArray(a)?a:[];n.push(key);localStorage.setItem('aurum_gold_event_alerts',JSON.stringify(n.slice(-200)));}catch(_e){}
}
function renderGoldEvents(){
  const el=$('#goldEvents');if(!el)return;
  if(goldCalendarError){el.innerHTML='<div class="empty"><b>USD calendar unavailable</b>'+escHtml(goldCalendarError)+' No upcoming-event claim is being made.</div>';return;}
  const now=Date.now();
  const rows=goldCalendarEvents.filter(e=>goldUsdEvent(e)&&(e.impact==='High'||e.impact==='Medium'))
    .map(e=>Object.assign({},e,{_time:goldCalendarTime(e)}))
    .filter(e=>e._time==null||(e._time>=now-2*3600000&&e._time<=now+24*3600000));
  if(!rows.length){el.innerHTML='<div class="hint">No scheduled USD medium/high-impact entries are listed in the current public calendar. This does not mean there will be no unscheduled news.</div>';return;}
  el.innerHTML='<div class="tbl-wrap"><table class="tbl news-tbl"><thead><tr><th>Time UTC / EAT</th><th>Impact</th><th>Event</th><th>Countdown</th></tr></thead><tbody>'+rows.map(e=>'<tr><td class="mono tiny nowrap">'+(e._time!=null?escHtml(e.time_utc)+' UTC · '+escHtml(eatStamp(e._time,now)):'All day')+'</td><td class="nowrap"><span class="badge '+(e.impact==='High'?'sell':'gray')+'">'+escHtml(e.impact)+'</span></td><td class="tiny">'+escHtml(e.event||'')+(e.impact==='High'&&e._time!=null?'<div class="faint" data-gold-aside-span style="white-space:nowrap">no new trade '+eatClock(e._time-STAND_ASIDE.beforeMin*60000)+'–'+eatClock(e._time+STAND_ASIDE.afterMin*60000)+' EAT</div>':'')+'</td><td class="nowrap">'+(e._time==null?'<span class="badge gray">time unavailable</span>':'<span class="badge tiny gray" data-gold-event="'+e._time+'">—</span>')+'</td></tr>').join('')+'</tbody></table></div><div class="hint tiny">Calendar: ForexFactory public weekly schedule via Shelricktech API · times UTC · refreshes periodically. Scheduled events only; breaking headlines may arrive without warning.</div>';
  updateGoldEventCountdowns();
}
/* Under the Gold signal: the same note as above the chart. A reading stays shown during a stand-aside
   period; the note says that no new trade belongs in it. */
function updateGoldAside(){
  const el=$('#goldAside');if(!el)return;
  const out=chartEventHtml(GOLD_SYMBOL).trim();
  if(el.dataset.h!==out){el.innerHTML=out;el.dataset.h=out;}
}
function updateGoldEventCountdowns(){
  const now=Date.now();
  updateGoldAside();
  $$('#goldEvents [data-gold-event]').forEach(el=>{
    const t=Number(el.dataset.goldEvent), d=t-now, mins=d/60000;
    el.textContent=d>0?newsTLabel(t):(d>=-15*60000?'released '+Math.max(0,Math.floor(-d/60000))+'m ago':'passed');
    el.className='badge tiny '+(d<=0?'gray':mins<=15?'sell':mins<=60?'':'gray');
  });
  if(goldCalendarError||!goldCalendarDay)return;
  for(const e of goldCalendarEvents){
    if(!goldUsdEvent(e)||e.impact!=='High')continue;
    const t=goldCalendarTime(e);if(t==null)continue;
    const mins=(t-now)/60000;
    for(const milestone of [15,5]){
      if(mins<=milestone&&mins>milestone-1.2){
        const key=[e.day||goldCalendarDay,e.time_utc,e.country,e.event,milestone].join('|');
        if(goldEventAlertSeen(key))continue;
        markGoldEventAlert(key);
        const aside='Stand aside: no new Gold trade '+eatClock(t-STAND_ASIDE.beforeMin*60000)+'–'+eatClock(t+STAND_ASIDE.afterMin*60000)+' EAT ('+STAND_ASIDE.beforeMin+' min before to '+STAND_ASIDE.afterMin+' min after).';
        const current=state.goldAnalysis?'\nGold reading now, for information only (the stand-aside period applies to it):\n'+goldSignalMessage(state.goldAnalysis):'\nGold signal unavailable right now; no direction is invented.';
        const message='USD high-impact event in about '+milestone+' minutes: '+e.event+' ('+e.time_utc+' UTC / '+goldEATTime(t)+' EAT). '+aside+' Expect possible volatility; check the live quote and spread.'+current;
        notify('Gold news alert',message,{tag:'gold-news-'+key,kind:'warn'});
        pushWA('🟡 Gold/USD scheduled-news alert\n'+message+'\nShelricktech analysis only — no order sent.');
      }
    }
  }
}
function renderGoldHeadlines(){
  const el=$('#goldHeadlines');if(!el)return;
  if(goldHeadlineError){el.innerHTML='<div class="empty"><b>Headline feed unavailable</b>'+escHtml(goldHeadlineError)+' No substitute headlines are shown.</div>';return;}
  const list=goldHeadlineItems.filter(it=>GOLD_NEWS_MATCH.test(String(it.title||''))).slice(0,6);
  if(!list.length){el.innerHTML='<div class="hint">No Gold/USD-related headlines found in the available feed. This is not confirmation that no news exists.</div>';return;}
  el.innerHTML=list.map(it=>'<div class="news-row"><div class="grow"><a class="headline" href="'+escHtml(safeHref(it.link))+'" target="_blank" rel="noopener">'+escHtml(it.title)+'</a><div class="src">'+escHtml(it.source||'')+(it.published?' · '+escHtml(it.published):'')+'</div></div><span class="badge gray">HEADLINE</span></div>').join('');
}
async function refreshGoldNews(force){
  const ownsView=captureViewLease('view-gold');if(!ownsView())return;
  if(goldNewsBusy)return;goldNewsBusy=true;
  try{
    /* The calendar is the page's one calendar (News view, the line above the chart, this page): the
       stand-aside period shown here is then the same one as everywhere else. */
    const [,headResult]=await Promise.allSettled([loadCalendar(force===true),api('/api/news/feed')]);
    if(!ownsView())return;
    if(state.calError)goldCalendarError=state.calError;
    else{goldCalendarDay=state.calDay;goldCalendarEvents=calendarEntries()||[];goldCalendarError='';}
    if(headResult.status==='fulfilled'){
      const nr=headResult.value,nj=await nr.json().catch(()=>({}));
      if(!ownsView())return;
      if(nr.ok){goldHeadlineItems=Array.isArray(nj.items)?nj.items:[];goldHeadlineError='';}
      else{goldHeadlineItems=[];goldHeadlineError=nj.detail||nj.error||'Headline feed unavailable';}
    }else{goldHeadlineItems=[];goldHeadlineError=String(headResult.reason&&headResult.reason.message||'Headline feed unavailable');}
    renderGoldEvents();renderGoldHeadlines();updateGoldAside();
  }finally{if(ownsView())goldNewsAt=Date.now();goldNewsBusy=false;}
}
function goldQuotePrice(q){
  const bid=Number(q&&q.bid),ask=Number(q&&q.ask);
  if(bid>0&&ask>0)return (bid+ask)/2;
  if(bid>0)return bid;if(ask>0)return ask;
  return null;
}
let goldMt5SymbolCache={name:'',at:0};
function mt5SymbolNorm(name){return String(name||'').toLowerCase().replace(/[^a-z0-9]/g,'');}
async function resolveGoldMt5Symbol(){
  if(state.broker?.type!=='mt5')throw new Error('Exness MT5 bridge is not connected in this tab.');
  if(goldMt5SymbolCache.name&&Date.now()-goldMt5SymbolCache.at<60000)return goldMt5SymbolCache.name;
  const catalogue=await bridge.bridgeSymbols();
  if(!catalogue||!Array.isArray(catalogue.symbols))throw new Error('Exness MT5 symbol catalogue is unavailable. Refresh or reconnect the local bridge.');
  const candidates=catalogue.symbols.filter(row=>{
    const n=mt5SymbolNorm(row.symbol),base='xauusd',extra=n.length-base.length;
    return n===base||(extra>0&&extra<=4&&(n.startsWith(base)||n.endsWith(base)));
  });
  const exact=candidates.filter(row=>mt5SymbolNorm(row.symbol)==='xauusd');
  const visible=(exact.length?exact:candidates).filter(row=>row.visible===true);
  const pool=exact.length?exact:candidates;
  const picked=pool.length===1?pool[0]:(visible.length===1?visible[0]:null);
  if(!picked){
    const names=candidates.map(row=>String(row.symbol)).slice(0,8);
    throw new Error(names.length?'Gold symbol mapping is ambiguous in MT5: '+names.join(', ')+'. Show only the intended XAU/USD variant in Market Watch.':'No XAU/USD symbol (such as XAUUSDm) appears in the connected MT5 catalogue.');
  }
  goldMt5SymbolCache={name:String(picked.symbol),at:Date.now()};
  return goldMt5SymbolCache.name;
}
function goldEpochMs(value){const n=Number(value);return !Number.isFinite(n)||n<=0?0:(n>1e12?n:n*1000);}
function goldFreshTimestamp(value,maxAgeMs=120000){const t=goldEpochMs(value),age=Date.now()-t;return t>0&&age>=0&&age<maxAgeMs;}
function goldDataSource(){
  const selected=state.settings.goldSource||'auto';
  if(selected==='deriv'||selected==='mt5')return selected;
  return state.broker&&state.broker.type==='mt5'?'mt5':'deriv';
}
function goldUsingExnessResult(){return state.goldAnalysis?String(state.goldAnalysis.data_source||'').startsWith('Exness MT5'):goldDataSource()==='mt5';}
/* Time of the newest market data behind the Gold page (ms), 0 when there is none. goldAnalysisAt is the time of the
   last ATTEMPT (it paces the retry), so it never counts as data: a failed check must not read as LIVE. */
function goldDataAtMs(){
  const a=state.goldAnalysis,I=bySym[GOLD_SYMBOL];
  if(goldUsingExnessResult())return goldMt5Quote?goldEpochMs(goldMt5Quote.time):goldEpochMs(a&&a.latest_candle_time);
  return Math.max(goldEpochMs(a&&a.latest_candle_time),I&&I.p!=null&&I.t?Number(I.t):0);
}
function renderGoldDataSourceSummary(){
  const box=$('#goldDataSourceDetails');if(!box)return;
  const mt5Ok=bridge.bridgeStatus().status==='connected'&&(state.broker&&state.broker.type==='mt5');
  const acctMode=state.broker&&state.broker.type==='mt5'?(state.broker.trade_mode===0?'demo':state.broker.trade_mode===2?'real':null):null;
  const lastMs=goldDataAtMs();
  const inst=goldUsingExnessResult()&&goldMt5Quote&&goldMt5Quote.symbol?`XAU/USD (${goldMt5Quote.symbol})`:'XAU/USD';
  const summary=describeDataSourceSelection({
    selectedMode:state.settings.goldSource||'auto',
    mt5Connected:mt5Ok,
    mt5AccountMode:acctMode,
    actualDataSource:state.goldAnalysis&&state.goldAnalysis.data_source||null,
    instrument:inst,
    timeframe:'Completed M1 / M5 / H1 candles',
    lastUpdateMs:lastMs
  });
  const put=(id,v)=>{const el=$('#'+id);if(el)el.textContent=v;};
  put('dsSelectedProvider',summary.selectedProvider);
  put('dsActiveProvider',summary.activeProvider);
  put('dsFallbackProvider',summary.fallbackProvider);
  put('dsSession',summary.session);
  put('dsInstrument',summary.instrument);
  put('dsTimeframe',summary.timeframe);
  put('dsFreshness',summary.freshness);
}
function updateGoldQuoteDisplay(){
  renderGoldDataSourceSummary();
  updateGoldConfidence();
  const badge=$('#goldQuoteState'),priceEl=$('#goldPrice'),sourceEl=$('#goldSource'),timeEl=$('#goldQuoteTime');if(!badge)return;
  const I=bySym[GOLD_SYMBOL];let q=null,source='';
  if(goldUsingExnessResult()){
    q=goldMt5Quote;source='Exness MT5 local bridge';
  }else if(I&&I.p!=null&&I.t){
    q={price:I.p,time:I.t/1000,digits:I.d,trade_mode:null};source='Deriv public live tick; analysis uses Deriv public candles';
  }
  if(!q){badge.textContent=goldUsingExnessResult()?'UNAVAILABLE':'WAITING';badge.className='badge gray';priceEl.textContent='—';sourceEl.textContent=source||'Waiting for a public price feed.';timeEl.textContent='Quote time: —';return;}
  const tickMs=goldEpochMs(q.time),age=tickMs?Date.now()-tickMs:Infinity;
  const fresh=age>=0&&age<120000&&Number(q.price)>0;
  const rawDigits=q.digits,digitValue=rawDigits==null?NaN:Number(rawDigits);
  const digits=Number.isInteger(digitValue)&&digitValue>=0&&digitValue<=8?digitValue:(I&&I.d)||2;
  priceEl.textContent=Number(q.price)>0?fmtPx(Number(q.price),digits):'—';sourceEl.textContent=source;
  timeEl.textContent='Quote time: '+(tickMs?new Date(tickMs).toLocaleString():'unknown')+(fresh?' · updated '+Math.max(0,Math.floor(age/1000))+'s ago':' · timestamp stale/unknown');
  badge.textContent=fresh?'FRESH':'STALE';badge.className='badge '+(fresh?'buy':'gray');
  if(goldUsingExnessResult()&&fresh){
    const mode=Number(q.trade_mode);
    if(mode===3){badge.textContent='CLOSE ONLY';badge.className='badge gray';}
    else if(mode===0){badge.textContent='NO ENTRY';badge.className='badge gray';}
    else if(![1,2,4].includes(mode)){badge.textContent='MODE UNKNOWN';badge.className='badge gray';}
  }
}
async function refreshGoldQuote(){
  if(goldDataSource()==='mt5'){
    try{
      const symbol=await resolveGoldMt5Symbol();
      const r=await bridge.quoteBridge([symbol]);const q=r&&r.quotes&&r.quotes[0],price=goldQuotePrice(q);
      if(!q||!Number(q.time)||!(price>0))throw new Error('No current Exness MT5 tick');
      goldMt5Quote={symbol:String(q.symbol||''),price,time:Number(q.time),digits:q.digits,trade_mode:q.trade_mode};
    }catch(_e){goldMt5Quote=null;}
  }
  updateGoldQuoteDisplay();renderGoldChart();
}
/* The live price the Gold monitor is showing, or null when it has no fresh one. */
function goldLivePrice(){
  if(goldUsingExnessResult())return goldMt5Quote&&goldFreshTimestamp(goldMt5Quote.time)&&Number(goldMt5Quote.price)>0?Number(goldMt5Quote.price):null;
  const I=bySym[GOLD_SYMBOL];
  return I&&I.p!=null&&goldFreshTimestamp(I.t)?I.p:null;
}
function renderGoldChart(){
  const box=$('#goldChart'),info=$('#goldChartInfo');if(!box)return;
  if(goldChartBusy){if(info)info.textContent='Loading verified 5-minute Gold candle history…';return;}
  if(goldChartError||goldChartRows.length<2){
    box.innerHTML='<div class="hint">'+escHtml(goldChartError||'Waiting for verified Gold candle history.')+'</div>';
    if(info)info.textContent='No chart is shown without current source data.';
    return;
  }
  box.innerHTML=renderGoldCandlestickChart(goldChartRows,{price:goldLivePrice(),digits:goldDisplayDigits()});
  if(info)info.textContent=goldChartSource+' · 5-minute candles · '+goldChartRows.length+' bars · refreshed '+new Date(goldChartAt).toLocaleTimeString()+' · chart context only, not a trade signal.';
}
async function refreshGoldChart(force=false){
  const ownsView=captureViewLease('goldChart');if(!ownsView())return;
  if(goldChartBusy){if(force)goldChartReload=true;return;}
  if(!force&&Date.now()-goldChartAt<GOLD_REFRESH_MS)return;
  goldChartBusy=true;goldChartError='';renderGoldChart();
  try{
    let rows,source;
    if(goldUsingExnessResult()){
      const symbol=await resolveGoldMt5Symbol();if(!ownsView())return;
      const history=await bridge.bridgeHistory(symbol,'M5',120);
      rows=history&&history.candles;source='Exness MT5 local bridge';
    }else{
      const history=await historyCandles(GOLD_SYMBOL,300,120,{acrossClosures:true});
      rows=history&&history.candles;
      source=state.goldAnalysis&&state.goldAnalysis.data_source||history&&history.source||'Deriv public candles';
    }
    if(!ownsView())return;
    const valid=(Array.isArray(rows)?rows:[]).filter(c=>c&&[c.time,c.open,c.high,c.low,c.close].every(v=>Number.isFinite(Number(v)))&&Number(c.time)>0&&Number(c.low)>0&&Number(c.high)>=Math.max(Number(c.open),Number(c.close))&&Number(c.low)<=Math.min(Number(c.open),Number(c.close)));
    if(valid.length<2)throw new Error('Fewer than two valid Gold 5-minute candles were returned.');
    goldChartRows=valid.slice(-72);goldChartSource=String(source);goldChartError='';
  }catch(error){if(!ownsView())return;goldChartRows=[];goldChartSource='';goldChartError=String(error&&error.message||'Gold chart data unavailable').slice(0,180);}
  finally{
    goldChartBusy=false;
    if(ownsView()){
      goldChartAt=Date.now();renderGoldChart();
      if(goldChartReload){goldChartReload=false;goldChartAt=0;setTimeout(()=>{if(ownsView())refreshGoldChart(true);},0);}
    }else goldChartReload=false;
  }
}
/* Gold monitor score: the analysis' own figure, moved by the price since this BUY/SELL was first read. */
function updateGoldConfidence(){
  const el=$('#goldConfidence'),bar=$('#goldConfidenceBar'),note=$('#goldConfidenceNote'),measured=$('#goldMeasured');if(!el)return;
  const d=state.goldAnalysis;
  if(measured)measured.textContent=d?measuredText(goldReading(d)):'';
  if(!d){el.textContent='—';if(bar)bar.style.width='0%';if(note)note.textContent='No current analysis, so no score is shown.';return;}
  const live=goldRuns.read(GOLD_SYMBOL,goldLivePrice()),score=live?live.confidence:(Number(d.confidence)||0),dig=goldDisplayDigits();
  el.textContent=score+'%';if(bar)bar.style.width=score+'%';
  if(note)note.textContent=live?describeLive(live,{time:timeStr,price:v=>fmtPx(v,dig)}):'No confirmed direction, so there is no entry, stop or target to follow.';
}
function goldDisplayDigits(){const raw=goldMt5Quote&&goldMt5Quote.digits,d=raw==null?NaN:Number(raw);return Number.isInteger(d)&&d>=0&&d<=8?d:((bySym[GOLD_SYMBOL]&&bySym[GOLD_SYMBOL].d)||2);}
function goldFmtLevel(value,digits){return value==null||!Number.isFinite(Number(value))?'—':fmtPx(Number(value),digits);}
function goldSignalMessage(d){
  const dig=goldDisplayDigits();
  return '🟡 Gold/USD technical signal · '+d.signal+'\nSource: '+(d.data_source||'verified live candles')+'\nMTF: '+(d.mtf_signal||'—')+' · quality score '+(d.confidence??'—')+' (not probability of profit)\nEntry '+goldFmtLevel(d.entry,dig)+' · SL '+goldFmtLevel(d.stop_loss,dig)+' · TP1 '+goldFmtLevel(d.tp1,dig)+' · TP2 '+goldFmtLevel(d.tp2,dig)+'\n'+(d.signal==='WAIT'?'No 2-of-3 confirmation; stand aside.':'Levels are technical references only; verify spread, news and broker terms.')+'\nAnalysis-only; no order was sent.'+(measuredLine(goldReading(d))?'\n'+measuredLine(goldReading(d)):'');
}
/* The Gold monitor's analysis as a reading of XAU/USD, for the helpers that look a market up by its symbol. */
function goldReading(d){return Object.assign({},d,{symbol:GOLD_SYMBOL});}
function renderGoldAnalysis(){
  const d=state.goldAnalysis;if(!d)return;
  renderGoldStrength(d);
  const dig=goldDisplayDigits();
  const badge=$('#goldSignalBadge');badge.textContent=d.signal||'WAIT';badge.className='badge '+(d.signal==='BUY'?'buy':d.signal==='SELL'?'sell':'gray');
  $('#goldSignal').textContent=d.signal||'WAIT';$('#goldSignal').className=d.signal==='BUY'?'up':d.signal==='SELL'?'down':'faint';
  paintExposureReconcile();
  $('#goldVotes').textContent='Analysis timeframe: M1 / M5 / H1 · '+(d.mtf_signal||'no confirmation')+' · '+(d.data_source||'');
  const strategy=$('#goldStrategy');if(strategy){strategy.textContent='EMA 20/50 strategy'+(d.maStrategyTimeframe?' ('+d.maStrategyTimeframe+')':'')+': '+maStrategyText(d.maStrategy);strategy.title=d.maStrategy?.detail||'Supplemental only; existing signals and gates are unchanged.';}
  $('#goldSignalUpdated').textContent=(closeText(d)?'Reading of the '+closeText(d)+' candle close · checked ':'Last analysis: ')+(d.updatedAt?new Date(d.updatedAt).toLocaleString():'—')+(closeText(d)?' · the next reading comes with the next 5-minute close; no fixed expiry.':' · review after next M5 candle; no fixed expiry.');
  $('#goldEntry').textContent=goldFmtLevel(d.entry,dig);$('#goldSL').textContent=goldFmtLevel(d.stop_loss,dig);$('#goldTP1').textContent=goldFmtLevel(d.tp1,dig);$('#goldTP2').textContent=goldFmtLevel(d.tp2,dig);
  const votes=String(d.votes||'');const buy=(votes.match(/\bBUY\b/g)||[]).length,sell=(votes.match(/\bSELL\b/g)||[]).length,wait=(votes.match(/\bWAIT\b/g)||[]).length;
  $('#goldPressure').textContent='Timeframe vote tally: '+buy+' BUY · '+sell+' SELL · '+wait+' WAIT. '+(d.signal==='BUY'?'Bullish technical confluence is confirmed.':d.signal==='SELL'?'Bearish technical confluence is confirmed.':'No directional majority; the monitor stands aside.');
  $('#goldRationale').textContent=d.rationale||d.technical_summary||'No rationale returned.';
  $('#goldRisks').innerHTML=(Array.isArray(d.risks)?d.risks:[]).map(x=>'<li>'+escHtml(x)+'</li>').join('')||'<li>No additional risk detail supplied.</li>';
  const key=[d.signal,d.mtf_signal,d.data_source].join('|');
  if(goldLastNotifiedKey!==key){
    const first=!goldLastNotifiedKey;goldLastNotifiedKey=key;try{localStorage.setItem('aurum_gold_signal_last',key);}catch(_e){}
    const msg=goldSignalMessage(d);
    notify(first?'Gold/USD signal ready':'Gold/USD signal changed',msg,{tag:'gold-signal-'+key,kind:d.signal==='BUY'?'ok':d.signal==='SELL'?'warn':'',...signalNotificationFields(d,{symbol:'XAU/USD'})});
    pushWA(msg);
  }
}
/* ---------- GOLD MARKET STRENGTH (src/../server/lib/strength.js) ----------
   Three technical-evidence bars: buying / selling / neutral, always totalling
   100% when trusted, INSUFFICIENT DATA when not. Never a probability or an
   instruction — the WAIT signal is computed separately and untouched here. */
/* Generic MARKET STRENGTH painter: works on any container whose children carry
   data-s attributes (gold, Signal Analyzer, Market Explorer analysis). Same
   rules everywhere: trusted scores only, INSUFFICIENT DATA otherwise, and the
   disclaimer that these are technical evidence — never a probability. */
function paintStrengthBox(box, s, opts){
  if(!box)return;
  opts=opts||{};
  const q=k=>box.querySelector('[data-s="'+k+'"]');
  const setRow=(k,pct,ev)=>{
    const p=q(k+'Pct');if(p)p.textContent=pct+'%';
    const b=q(k+'Bar');if(b)b.style.width=Math.max(0,Math.min(100,pct))+'%';
    const e=q(k+'Ev');if(e)e.textContent=ev;
  };
  const cls=q('cls');
  if(!s||!s.ok){
    if(cls){cls.textContent='INSUFFICIENT DATA';cls.className='badge gray';}
    ['buy','sell','neutral'].forEach(k=>{
      const p=q(k+'Pct');if(p)p.textContent='—';
      const b=q(k+'Bar');if(b)b.style.width='0%';
      const e=q(k+'Ev');if(e)e.textContent='Not calculated — no trusted completed-candle window.';
    });
    const m=q('mtf');if(m)m.textContent=String(opts.msg||'Required data is unavailable.').slice(0,240)+' No scores are shown because none can be trusted.';
    const st=q('stamp');if(st)st.textContent='';
    const pv=q('prov');if(pv&&opts.provRows)pv.textContent=opts.provRows.map(r=>r.k+': '+r.v).join('  ·  ');
    return;
  }
  if(cls){cls.textContent=s.classification;cls.className='badge '+(s.dominant==='bull'?'buy':s.dominant==='bear'?'sell':'gray');}
  const tfScore=(side)=>['m1','m5','h1'].filter(k=>s.perTimeframe&&s.perTimeframe[k]&&s.perTimeframe[k].valid)
    .map(k=>{const t=s.perTimeframe[k];const den=(t.bull+t.bear+t.neutral)||1;return t.label+' '+t[side]+'/'+den;}).join(' · ');
  setRow('buy',s.buying,'Bullish slots — '+tfScore('bull')+(s.supporting&&s.supporting.length?' · '+s.supporting.slice(0,2).join(' · '):''));
  setRow('sell',s.selling,'Bearish slots — '+tfScore('bear')+(s.contradicting&&s.contradicting.length?' · '+s.contradicting.slice(0,2).join(' · '):''));
  setRow('neutral',s.neutral,'Neutral/evaluated slots — '+tfScore('neutral')+(s.notes&&s.notes.length?' · '+s.notes[0]:''));
  const tfLine=['m1','m5','h1'].map(k=>{const t=s.perTimeframe&&s.perTimeframe[k];return t?(t.label+': '+(t.valid?t.trend:(t.reason||'UNAVAILABLE'))):'';}).filter(Boolean).join(' · ');
  const m=q('mtf');if(m)m.textContent=tfLine+'  —  OVERALL: '+s.classification.toUpperCase()+'. Supporting: '+(s.supporting&&s.supporting.length?s.supporting.slice(0,3).join('; '):'none beyond the score')+'. Contradicting: '+(s.contradicting&&s.contradicting.length?s.contradicting.slice(0,3).join('; '):'none')+'.';
  const st=q('stamp');
  if(st)st.textContent='Calculated '+new Date(s.computedAt).toLocaleString()+' · latest completed candle '+new Date(s.latestClosed*1000).toLocaleString()+' · timeframes: '+(s.validTimeframes||[]).join('/')+' · forming candle '+s.currentCandle+'. Technical evidence — not a probability of profit.';
  const mb=q('methodBody');
  if(mb)mb.innerHTML='<ul style="margin:4px 0 4px 16px;padding:0">'+(s.methodology||[]).map(x=>'<li>'+escHtml(x)+'</li>').join('')+'</ul><div>Weights: M1 '+s.weights.m1+' · M5 '+s.weights.m5+' · H1 '+s.weights.h1+'. Rounding: '+escHtml(s.rounding)+'.</div>';
  const pv=q('prov');if(pv&&opts.provRows)pv.textContent=opts.provRows.map(r=>r.k+': '+r.v).join('  ·  ');
}
function renderGoldStrengthUnavailable(msg){
  paintStrengthBox($('#goldStrength'), null, {msg:msg, provRows:goldProvenanceRows({source:state.goldAnalysis&&state.goldAnalysis.data_source||null,lastUpdateMs:goldDataAtMs(),chartSource:goldChartSource||null})});
}
function renderGoldStrength(d){
  const box=$('#goldStrength');if(!box)return;
  const s=d&&d.strength;
  if(!s||!s.ok){renderGoldStrengthUnavailable(s&&s.detail||'Waiting for completed M1 / M5 / H1 candles.');return;}
  paintStrengthBox(box, s, {provRows:goldProvenanceRows({source:d.data_source||null,lastUpdateMs:goldDataAtMs(),chartSource:goldChartSource||null,analysisSource:'shared analyzer pipeline (completed M1/M5/H1 candles)'})});
}
function goldAnalysisNoticeText(){
  const auto=state.settings.goldAuto!==false;
  const retry=auto&&goldNextAttemptAt?Math.max(0,Math.ceil((goldNextAttemptAt-Date.now())/1000)):null;
  /* A reading that names no close was made by an AURUM server from before 13 Nov 2026 (server/app.js), which looked
     at the forming candles every minute. The page says so instead of promising the 5-minute rule for it. On the PC
     that is a server process started before the package folder was brought up to date: START_LOCAL_API.bat leaves
     a running one alone. */
  const everyMinute=!!state.goldAnalysis&&!closeText(state.goldAnalysis);
  const rule=everyMinute?'this reading can change every minute: it comes from an older version of the Shelricktech server, which does not read at the 5-minute close yet'+(isPrivateBridgePage()?'. If that server runs on this PC, close the "Fredrick AURUM Local API" window and run START_ALL_LOCAL.bat again':''):'a reading changes only when a 5-minute candle closes';
  const cadence=auto?(retry==null?'Automatic retry is scheduled after this check.':'Auto-refresh '+(goldAnalysisError?'retry':'next check')+' in '+retry+'s ('+rule+').'):'Auto-refresh is off; use Analyze now to retry.';
  if(goldAnalysisBusy)return 'Fetching fresh '+(goldDataSource()==='mt5'?'Exness MT5 XAUUSD':'Gold')+' quote and M1 / M5 / H1 candles. '+cadence;
  if(goldAnalysisError){
    const raw=String(goldAnalysisError);
    const disconnected=goldDataSource()==='mt5'&&bridge.bridgeStatus().status!=='connected';
    if(disconnected||/bridge not connected|login required|auth_required|not logged in|bridge token rejected/i.test(raw))
      return 'Exness MT5 is unavailable in this tab. A clearly labelled Deriv fallback was attempted but did not return fresh data. Connect the local Exness MT5 bridge and keep MT5 open for the primary source. '+cadence;
    if(goldDataSource()==='mt5')return raw+' A labelled fallback was attempted but no fresh substitute is shown. '+cadence;
    return raw+' No old signal is shown as current. '+cadence;
  }
  if(state.goldAnalysis)return 'Verified source: '+(state.goldAnalysis.data_source||'live candles')+'. Last successful check '+(goldAnalysisAt?Math.max(0,Math.floor((Date.now()-goldAnalysisAt)/1000))+'s ago. ':'')+cadence;
  return 'Waiting for verified live data from '+(goldDataSource()==='mt5'?'the Exness MT5 local bridge':'Deriv public candles')+'. '+cadence;
}
function updateGoldAnalysisNotice(){
  const box=$('#goldAnalysisNotice');if(!box)return;
  const title=$('#goldAnalysisNoticeTitle'),text=$('#goldAnalysisNoticeText'),connect=$('#goldConnectBtn');
  const failed=!!goldAnalysisError;
  box.classList.remove('hidden');box.classList.toggle('warn',failed);
  if(title)title.textContent=goldAnalysisBusy?'Gold analysis running':failed?'Gold analysis unavailable':state.goldAnalysis?'Gold data status':'Waiting for Gold data';
  if(text)text.textContent=goldAnalysisNoticeText();
  if(connect){const needsConnect=goldDataSource()==='mt5'&&failed&&bridge.bridgeStatus().status!=='connected';connect.classList.toggle('hidden',!needsConnect);}
}
function openGoldExnessConnect(){
  const auth=$('#authScreen'),shell=$('#appShell');
  if(shell)shell.classList.remove('ready');
  if(auth)auth.classList.remove('hidden');
  const tab=$('#authTabMt5');if(tab)tab.click();
  const field=$('#exnessPass');if(field)field.focus();
}
function goldFallbackReason(){
  if(state.settings.goldSource==='deriv')return 'Deriv explicitly selected in Gold settings';
  return state.broker?.type==='mt5'?'Exness MT5 did not provide fresh Gold data':'Exness MT5 bridge is not connected';
}
async function goldDerivFallback(reason){
  goldMt5Quote=null;
  const label='Deriv public candles · labelled fallback (reason: '+String(reason||'Exness MT5 data unavailable').slice(0,120)+')';
  const tick=bySym[GOLD_SYMBOL];
  if(!tick||!tick.p||!goldFreshTimestamp(tick.t))throw new Error('Deriv Gold live tick is stale or unavailable; Exness fallback reason: '+reason);
  try{
    const res=await api('/api/signals/analyze',{method:'POST',body:{symbol:GOLD_SYMBOL,force:true,technicalOnly:true,withNews:false}});
    const j=await res.json().catch(()=>({}));if(!res.ok)throw new Error(j.detail||j.error||'Live Gold analysis unavailable');
    if(!goldFreshTimestamp(j.latest_candle_time))throw new Error('Deriv Gold M1 candle timestamp is stale or unavailable.');
    if(j.candle_current===false)throw new Error('The signal API has no current Gold reading.'); /* for whichever reason: this browser reads the candles below and says which */
    return Object.assign({},j,{data_source:label,fallback:true,fallback_reason:reason});
  }catch(serverError){
    const [m1,m5,h1,m15]=await Promise.all([feed.fetchPublicCandles(GOLD_SYMBOL,60,120),feed.fetchPublicCandles(GOLD_SYMBOL,300,120),feed.fetchPublicCandles(GOLD_SYMBOL,3600,120),
      candleHistory.fetchCandles(GOLD_SYMBOL,GATE_CONTEXT_SEC,GATE_CONTEXT_CANDLES,{acrossClosures:true}).catch(()=>null)]); /* gate context; missing = gates fail closed */
    const closed=closedCandleSets(Array.isArray(m15)?{m1,m5,h1,m15}:{m1,m5,h1}),det=runDeterministicAnalysis(GOLD_SYMBOL,closed.sets,{current:closed.current});
    const short=['m1','m5','h1'].find(k=>det.analyses[k].error);
    if(short){const a=det.analyses[short];throw new Error('Deriv '+a.timeframe+' history has '+(a.have||0)+' verified candles; at least '+(a.required||50)+' are needed.');}
    const lastCandle=m1[m1.length-1];if(!lastCandle||!goldFreshTimestamp(lastCandle.time))throw new Error('Deriv Gold M1 candles are stale; no live signal will be shown.');
    if(!closed.current)throw new Error(RESUMED_NOTE('Deriv Gold'));
    return Object.assign({},localDecision(det),{symbol:GOLD_SYMBOL,mtf_signal:det.mtfSignal,maStrategy:det.maStrategy,maStrategyTimeframe:det.maStrategyTimeframe,maStrategies:det.maStrategies,votes:votesSummary(det.analyses),data_ok:true,data_source:label,fallback:true,fallback_reason:reason,latest_candle_time:lastCandle.time,candle_close:closed.close,strength:marketStrength(closed.sets,{currentPresent:!!closed.current}),meta:{mode:'technical',reason:'labelled_deriv_fallback'}});
  }
}
async function runGoldAnalysis(){
  const ownsView=captureViewLease('view-gold');if(!ownsView())return;
  if(goldAnalysisBusy)return;goldAnalysisBusy=true;goldAnalysisError='';goldNextAttemptAt=0;
  const btn=$('#goldAnalyzeBtn');if(btn)btn.disabled=true;
  const status=$('#goldFeedStatus');if(status)status.textContent='ANALYZING · '+(goldDataSource()==='mt5'?'Exness MT5':'Deriv public');
  updateGoldAnalysisNotice();
  try{
    let d;
    if(goldDataSource()==='mt5'){
      try{
      /* Exness MT5 is primary; on a verified failure the approved, labelled fallback is attempted. */
      const mt5GoldSymbol=await resolveGoldMt5Symbol();if(!ownsView())return;
      const [m1,m5,h1,qReply,m15]=await Promise.all([
        bridge.bridgeHistory(mt5GoldSymbol,'M1',120),bridge.bridgeHistory(mt5GoldSymbol,'M5',120),bridge.bridgeHistory(mt5GoldSymbol,'H1',120),bridge.quoteBridge([mt5GoldSymbol]),
        Promise.resolve().then(()=>bridge.bridgeHistory(mt5GoldSymbol,'M15',GATE_CONTEXT_CANDLES)).catch(()=>null) /* gate context; missing = gates fail closed */
      ]);
      if(!ownsView())return;
      const sets={m1:m1&&m1.candles,m5:m5&&m5.candles,h1:h1&&h1.candles};
      if(m15&&Array.isArray(m15.candles))sets.m15=m15.candles;
      if(!sets.m1||!sets.m5||!sets.h1)throw new Error('Exness MT5 did not return all required Gold timeframes.');
      const closed=closedCandleSets(sets);
      const det=runDeterministicAnalysis(GOLD_SYMBOL,closed.sets,{current:closed.current}),decision=localDecision(det),q=qReply&&qReply.quotes&&qReply.quotes[0],price=goldQuotePrice(q),lastCandle=sets.m1[sets.m1.length-1];
      if(!q||!Number(q.time)||!(price>0)||!goldFreshTimestamp(q.time))throw new Error('No fresh Exness Gold tick; live signal is paused rather than reused.');
      if(!lastCandle||!goldFreshTimestamp(lastCandle.time))throw new Error('Exness Gold M1 candles are stale; refresh when current history returns.');
      /* Not current: just resumed after a pause, or (no close at all) a history without a finished 5-minute candle. */
      if(!closed.current)throw new Error(closed.close>0?RESUMED_NOTE('Exness Gold'):'Exness Gold history gives no finished 5-minute candle to read at yet.');
      goldMt5Quote={symbol:String(q.symbol||''),price,time:Number(q.time),digits:q.digits,trade_mode:q.trade_mode};
      d=Object.assign({},decision,{price:det.analyses.m1&&det.analyses.m1.currentPrice,mtf_signal:det.mtfSignal,maStrategy:det.maStrategy,maStrategyTimeframe:det.maStrategyTimeframe,maStrategies:det.maStrategies,votes:votesSummary(det.analyses),data_ok:det.ok,data_source:'Exness MT5 local candles',latest_candle_time:lastCandle.time,candle_close:closed.close,strength:marketStrength(closed.sets,{currentPresent:!!closed.current}),meta:{mode:'technical',reason:'local_read_only'}});
      }catch(exnessError){if(!ownsView())return;goldMt5Quote=null;d=await goldDerivFallback('Exness MT5 unavailable: '+String(exnessError&&exnessError.message||exnessError).slice(0,100));}
    }else{
      d=await goldDerivFallback(goldFallbackReason());
    }
    if(!ownsView())return;
    d.updatedAt=Date.now();state.goldAnalysis=d;goldAnalysisAt=Date.now();goldAnalysisError='';
    goldRuns.observe(Object.assign({},d,{symbol:GOLD_SYMBOL})); /* live confidence follows this BUY/SELL from its first reading */
    renderGoldAnalysis();updateGoldQuoteDisplay();refreshGoldChart(true);
    if(status)status.textContent=(d.data_ok===false?'CHECK DATA · ':'LIVE ANALYSIS · ')+(d.data_source||'');
  }catch(e){
    if(!ownsView())return;
    state.goldAnalysis=null;goldRuns.forget(GOLD_SYMBOL);goldAnalysisAt=Date.now();goldAnalysisError=String(e&&e.message||e||'Live analysis unavailable');
    if(goldDataSource()==='mt5')goldMt5Quote=null;
    if(status)status.textContent='ANALYSIS UNAVAILABLE';
    const r=$('#goldRationale');if(r)r.textContent=goldAnalysisError+' No old signal is being presented as current.';
    const v=$('#goldVotes');if(v)v.textContent='No current verified timeframe votes.';
    const strategy=$('#goldStrategy');if(strategy){strategy.textContent='EMA 20/50 strategy: N/A';strategy.title='No current verified candle evidence.';}
    const p=$('#goldPressure');if(p)p.textContent='Buyer/seller pressure unavailable without fresh timeframe data.';
    renderGoldStrengthUnavailable(goldAnalysisError||'Analysis unavailable.');
    const risks=$('#goldRisks');if(risks)risks.innerHTML='';
    const b=$('#goldSignalBadge');if(b){b.textContent='UNAVAILABLE';b.className='badge gray';}
    const s=$('#goldSignal');if(s){s.textContent='—';s.className='faint';}
    ['goldEntry','goldSL','goldTP1','goldTP2'].forEach(id=>{const e2=$('#'+id);if(e2)e2.textContent='—';});
    updateGoldQuoteDisplay();refreshGoldChart(true);
  }finally{
    goldAnalysisBusy=false;
    if(ownsView()){
    if(btn)btn.disabled=false;
    goldNextAttemptAt=state.settings.goldAuto!==false?Date.now()+GOLD_REFRESH_MS:0;
    /* A reading changes only at a 5-minute close: look again seconds after the next one, so it is shown while its entry is still the price. */
    if(goldNextAttemptAt)goldNextAttemptAt=nextReadingCheck(Date.now(),GOLD_REFRESH_MS);
    updateGoldAnalysisNotice();
    }
  }
}
function startGoldMonitor(){
  if(goldMonitorTimer)return;
  refreshGoldNews();refreshGoldQuote();refreshGoldChart(true);
  goldMonitorTimer=setInterval(()=>{
    updateGoldEventCountdowns();
    if(Date.now()-goldNewsAt>5*60000)refreshGoldNews();
    if(state.settings.goldAuto!==false&&!goldAnalysisBusy&&goldNextAttemptAt&&Date.now()>=goldNextAttemptAt)runGoldAnalysis();
    updateGoldAnalysisNotice();
    if(state.view==='gold'&&Date.now()-Number(goldQuotePollAt||0)>10000){goldQuotePollAt=Date.now();refreshGoldQuote();}
    else if(state.view==='gold'){updateGoldQuoteDisplay();renderGoldChart();}
    if(state.view==='gold'&&Date.now()-goldChartAt>GOLD_REFRESH_MS)refreshGoldChart();
  },10000);
}
/* Open MT5 positions beside the reading on screen (src/exposurereconcile.js):
   read-only reconciliation of the bridge's snapshot — a different-instrument or
   against-the-reading exposure is shown before anything else is. No orders. */
function paintExposureReconcile(){
  try{
    const dirOf=sel=>{const t=$(sel)?$(sel).textContent:'';return /^(BUY|SELL)$/.test(String(t||'').trim())?String(t).trim():null;};
    const gold=$('#goldExposure');
    if(gold)renderExposureReconcile(gold,buildExposureReconcile({
      reading:{symbol:'XAU/USD',signal:dirOf('#goldSignal')}, /* literal: GOLD_SYMBOL is declared later in this module */
      broker:state.broker,positions:state.mt5LivePositions,snapshotAt:state.mt5LastSnapshotAt,snapshotFailed:state.mt5SnapshotFailed
    }));
  }catch(_e){}
}
/* ================================================================
   Strategy Builder | Gold / USD — multi-timeframe structure analysis
   (D1 / H4 / H3 / H1 / M15 / M5 / M1). Read-only: it receives candles from
   the Gold page's selected source and a verified quote; it has no route to
   orders or to the bridge's trade commands.
   ================================================================ */
function strategyBuilderQuote(){
  const price=goldLivePrice();if(!(price>0))return null;
  if(goldUsingExnessResult()&&goldMt5Quote)return {value:price,at:goldEpochMs(goldMt5Quote.time),source:'Exness MT5'+(goldMt5Quote.symbol?' ('+goldMt5Quote.symbol+')':''),spread:null};
  const I=bySym[GOLD_SYMBOL];
  return I&&I.t?{value:price,at:goldEpochMs(I.t),source:'Deriv public tick',spread:null}:null;
}
function ensureStrategyBuilder(){
  if(strategyBuilder)return strategyBuilder;
  const root=document.getElementById('strategyBuilderRoot');
  if(!root)return null;
  try{
    strategyBuilder=mountStrategyBuilder(root,{
      source:()=>goldDataSource()==='mt5'?'mt5':'deriv',
      /* the app's one history path: this browser reads Deriv only on the hosted site; the PC / local app asks its own server */
      deriv:(granularity,count)=>historyCandles(GOLD_SYMBOL,granularity,count,{acrossClosures:true}).then(j=>j.candles),
      mt5Symbol:()=>resolveGoldMt5Symbol(),
      mt5:(symbol,tf,count)=>bridge.bridgeHistory(symbol,tf,count),
      quote:()=>strategyBuilderQuote(),
      visible:()=>state.view==='gold'&&!document.hidden,
      storage:(()=>{try{return window.localStorage;}catch(_e){return null;}})(),
      now:()=>Date.now(),
      setInterval:(fn,ms)=>setInterval(fn,ms),
      clearInterval:id=>clearInterval(id)
    });
    window.addEventListener('pagehide',()=>{strategyBuilder?.dispose();strategyBuilder=null;},{once:true});
  }catch(e){
    const note=document.createElement('div'); note.className='empty'; note.setAttribute('role','alert');
    note.innerHTML='<b>Strategy Builder failed to start</b>'+escHtml(String(e&&e.message||e).slice(0,160))+' The Gold monitor below still works.';
    root.appendChild(note);
    strategyBuilder=null;
  }
  return strategyBuilder;
}
function renderGold(){
  const sb=ensureStrategyBuilder();if(sb)sb.start();
  const src=$('#goldSourceSelect');if(src){src.value=state.settings.goldSource||'auto';src.onchange=()=>{
    const next=['auto','deriv','mt5'].includes(src.value)?src.value:'auto';state.settings.goldSource=next;save();
    state.goldAnalysis=null;goldRuns.forget(GOLD_SYMBOL);goldAnalysisAt=0;goldNextAttemptAt=0;goldAnalysisError='';goldMt5Quote=null;goldChartRows=[];goldChartSource='';goldChartError='';goldChartAt=0;renderGoldChart();refreshGoldChart(true);
    const badge=$('#goldSignalBadge');if(badge){badge.textContent='ANALYZING';badge.className='badge gray';}
    const sig=$('#goldSignal');if(sig){sig.textContent='—';sig.className='faint';}
    ['goldEntry','goldSL','goldTP1','goldTP2'].forEach(id=>{const el=$('#'+id);if(el)el.textContent='—';});
    const votes=$('#goldVotes');if(votes)votes.textContent='Fetching fresh M1 / M5 / H1 data from the selected source.';
    const strategy=$('#goldStrategy');if(strategy){strategy.textContent='EMA 20/50 strategy: N/A';strategy.title='Waiting for fresh verified candle evidence.';}
    renderGoldStrengthUnavailable('Analysis source changed; waiting for fresh verified candles.');
    const rationale=$('#goldRationale');if(rationale)rationale.textContent='Source changed explicitly; waiting for fresh verified candles.';
    const status=$('#goldFeedStatus');if(status)status.textContent='SOURCE CHANGED · refreshing';
    updateGoldQuoteDisplay();updateGoldAnalysisNotice();runGoldAnalysis();
  };}
  const auto=$('#goldAuto');if(auto){auto.checked=state.settings.goldAuto!==false;auto.onchange=()=>{state.settings.goldAuto=auto.checked;save();goldNextAttemptAt=0;if(auto.checked)runGoldAnalysis();else updateGoldAnalysisNotice();};}
  const connectGold=$('#goldConnectBtn');if(connectGold)connectGold.onclick=openGoldExnessConnect;
  const btn=$('#goldAnalyzeBtn');if(btn)btn.onclick=()=>runGoldAnalysis();
  const shareBtn=$('#goldShareBtn');if(shareBtn)shareBtn.onclick=()=>{if(!state.goldAnalysis){toast('No current Gold signal','Wait for a fresh analysis before sharing.','warn');return;}const u=waLink(goldSignalMessage(state.goldAnalysis));if(u)window.open(u,'_blank','noopener');};
  const newsBtn=$('#goldNewsRefresh');if(newsBtn)newsBtn.onclick=()=>refreshGoldNews(true);
  const notifyBtn=$('#goldNotifyBtn');if(notifyBtn)notifyBtn.onclick=async()=>{const p=await enableNotifications();toast('Gold alerts',p==='granted'?'Browser alerts enabled.':'Browser notifications '+p+'; in-app alerts remain available while Shelricktech is open.','ok');};
  startGoldMonitor();
  if(!goldAnalysisBusy&&(!goldAnalysisAt||Date.now()-goldAnalysisAt>=GOLD_REFRESH_MS))runGoldAnalysis();
  updateGoldQuoteDisplay();updateGoldAnalysisNotice();renderGoldAnalysis();renderGoldEvents();renderGoldHeadlines();
}
let goldQuotePollAt=0;

/* ================= News: which markets, what their prices say, when to stand aside =================
   A headline names markets; it does not say which way they will go. The Buy / Sell / Wait beside a
   market is that market's own price reading (the one the Markets view shows), and the period around a
   high-impact release is one in which no new trade is opened (src/newsimpact.js). */
const NEWS_READING_NOTE='A Buy, Sell or Wait beside a live market is that market’s own 1m/5m/1h price reading; an index may show daily trend context only, not a validated trade setup or trade-confidence score. Neither is a forecast of what the news will do to the price: a headline does not tell the direction.';
const NEWS_CHIPS=4;
const safeHref=(link)=>safeHeadlineLink(link)||'#';
/* What the price reading of one market says now, as a badge. kind: trade (Buy or Sell), wait, none. */
function readingChip(sym){
  const r=state.mktScan[sym];
  if(!r)return {kind:'none',html:'<span class="badge gray" title="No reading of this market has been made yet.">no reading yet</span>'};
  if(r.error)return {kind:'none',html:'<span class="badge gray" title="'+escHtml(r.detail||'No reading is available for this market right now.')+'">no reading</span>'};
  const daily=isDailyReading(r);
  const tip=escHtml((daily?'Daily index trend context from daily closing prices; it is not a validated trade setup or trade-confidence score. ':'Reading of the 1m/5m/1h rule'+(closeText(r)?' at the '+closeText(r)+' candle close. ':'. '))+(r.votes?'Evidence: '+r.votes+'. ':'')+(daily?'A market reading, not a direction derived from news.':'The percentage is technical agreement, not a chance of profit.'));
  if(daily&&r.analysis_status==='CONTEXT_ONLY'){
    const context=r.bias==='bullish'?'bullish trend':r.bias==='bearish'?'bearish trend':'neutral trend';
    return {kind:'wait',html:'<span class="badge wait" title="'+tip+'">Daily context · '+context+'</span>'};
  }
  if(r.signal==='BUY'||r.signal==='SELL')return {kind:'trade',html:'<span class="badge '+(r.signal==='BUY'?'buy':'sell')+'" title="'+tip+'">'+(r.signal==='BUY'?'Buy ':'Sell ')+liveScoreHtml(r,'span')+(daily?' · daily':'')+'</span>'};
  if(r.bias==='bullish')return {kind:'wait',html:'<span class="badge lean lean-up" title="'+tip+'">Wait · leans up</span>'};
  if(r.bias==='bearish')return {kind:'wait',html:'<span class="badge lean lean-dn" title="'+tip+'">Wait · leans down</span>'};
  return {kind:'wait',html:'<span class="badge wait" title="'+tip+'">Wait</span>'};
}
/* The markets a headline or a release concerns, each with its reading. First the markets the headline points at
   by name (`named`) and the market that is on the chart, then the Buy and Sell readings among the rest; what
   does not fit is counted. */
function newsMarketsHtml(markets,named){
  if(!markets.length)return '<span class="faint">no market of this application</span>';
  const rank={trade:0,wait:1,none:2}, first=(named||[]).concat(state.chart&&state.chart.sym?[state.chart.sym]:[]);
  const rows=markets.map((sym,i)=>({sym,i,named:first.includes(sym)?0:1,chip:readingChip(sym)})).sort((a,b)=>a.named-b.named||(a.named?rank[a.chip.kind]-rank[b.chip.kind]:0)||a.i-b.i);
  const shown=rows.slice(0,NEWS_CHIPS), rest=rows.slice(NEWS_CHIPS);
  const count=(kind)=>rest.filter(x=>x.chip.kind===kind).length;
  const restText=[count('trade')?count('trade')+' with a Buy or Sell':'',count('wait')?count('wait')+' on Wait':'',count('none')?count('none')+' without a reading':''].filter(Boolean).join(', ');
  return shown.map(x=>'<span class="news-mkt"><a href="#" data-news-open="'+escHtml(x.sym)+'" title="Open the '+escHtml(x.sym)+' chart">'+escHtml(x.sym)+'</a> '+x.chip.html+'</span>').join(' ')
    +(rest.length?' <span class="faint" title="'+escHtml(rest.map(x=>x.sym).join(', '))+'">+ '+rest.length+' more ('+restText+')</span>':'');
}
function newsMarketsBox(markets,named){ return '<span data-news-markets="'+escHtml(markets.join(','))+'" data-news-named="'+escHtml((named||[]).join(','))+'">'+newsMarketsHtml(markets,named)+'</span>'; }
/* After a scan the readings beside headlines and releases are redrawn; the feeds are not read again. */
function paintNewsReadings(){ const list=(text)=>text?text.split(','):[]; $$('#view-news [data-news-markets]').forEach(el=>{ el.innerHTML=newsMarketsHtml(list(el.dataset.newsMarkets),list(el.dataset.newsNamed)); }); }
function headlineConcernHtml(title){
  const c=headlineConcerns(title);
  if(!c.subjects.length)return '<div class="tiny faint news-concern">Names no market of this application.</div>';
  const why=c.subjects.filter(s=>s.explain).map(s=>s.why);
  return '<div class="tiny news-concern"><span class="faint">Concerns</span> '+c.subjects.map(s=>'<b title="'+escHtml(s.why)+'">'+escHtml(s.label)+'</b>').join(', ')
    +(c.markets.length?' <span class="faint">→</span> '+newsMarketsBox(c.markets,c.named):'')+(why.length?'<div class="faint">'+escHtml(why.join('. '))+'.</div>':'')+'</div>';
}
function newsSourcesHtml(j){
  if(!Array.isArray(j.sources)||!j.sources.length)return '';
  return '<div class="hint tiny" id="newsSources">Sources: '+j.sources.map(s=>escHtml(s.name)+' — '+(s.ok?(Number(s.headlines)===1?'1 headline':escHtml(String(s.headlines))+' headlines'):'not available ('+escHtml(String(s.error||'no answer'))+')')).join(' · ')
    +(j.fetched_at?' · read at '+escHtml(eatStamp(Number(j.fetched_at),Date.now())):'')+'</div>';
}
/* News signal validity: a headline is a SNIPER entry — its edge decays fast.
   Transparent rule (no fake precision): a directional news signal is actionable
   for 25 minutes from publish; after that it is STALE and the Execute button
   stands down until the next headline. Unknown publish time -> honest
   'freshness unknown' (never a made-up countdown). */
const NEWS_VALIDITY_MIN=25;
function newsValidity(it){
  if(!it||!it.t)return { unknown:true, label:'⏱ freshness unknown', stale:false };
  const ageMin=Math.max(0,(Date.now()-it.t)/60000);
  const leftMin=Math.max(0,NEWS_VALIDITY_MIN-ageMin);
  return { unknown:false, ageMin, leftMin, stale:leftMin<=0,
    label: leftMin>0?('⏱ valid ~'+Math.ceil(leftMin)+'m left'):('⏱ STALE ('+Math.floor(ageMin)+'m old)') };
}
function updateNewsValidity(){
  $$('#newsFeed [data-nv]').forEach(el=>{
    const it=state.newsItems[Number(el.dataset.nv)]; if(!it)return;
    const v=newsValidity(it);
    if(el.textContent!==v.label)el.textContent=v.label;
    el.className='badge tiny '+(v.unknown?'gray':(v.stale?'sell':(v.leftMin<=10?'neutral':'buy')));
    el.style.color=(v.stale)?'var(--amber)':'';
    el.title=v.unknown?'Publish time not provided by the source — treat news edges as short-lived.'
      :(v.stale?'Published '+Math.floor(v.ageMin)+'m ago — the news edge has likely played out. Wait for the next headline.'
      :'News edges decay fast: enter inside this window and pair with short contracts (≤15m).');
    const ex=$('#newsFeed .news-exec[data-i="'+el.dataset.nv+'"]');
    if(ex){ ex.disabled=v.stale; ex.title=v.stale?'Signal stale — Execute stands down until the next headline.':ex.title; }
  });
}
function newsSignalText(it){
  const b=it.bias||{};
  if(!b.dir){ /* a headline without a direction is a headline, not a trading signal */
    const c=headlineConcerns(it.title);
    return '📰 '+brandName()+' — headline\n'
      +'Headline: '+it.title+'\n'
      +(it.source?'Source: '+it.source+'\n':'')
      +'Concerns: '+(c.markets.length?c.markets.join(', '):'no market of this application')+'\n'
      +'Link: '+it.link+'\n'
      +'A headline does not tell the direction. Not advice.';
  }
  return '🚨 '+brandName()+' trading signal\n'
    +(b.pair||b.ccy||'?')+' — '+(b.dir?b.dir+' (heuristic news read)':'no direction (no confident tone)')+'\n'
    +'Headline: '+it.title+'\n'
    +(it.source?'Source: '+it.source+'\n':'')
    +(it.t&&!newsValidity(it).stale?'Valid window: ~'+Math.ceil(newsValidity(it).leftMin)+' min (news edges decay fast — sniper entry, short contracts)\n':'')
    +(it.t&&newsValidity(it).stale?'⚠ Signal is STALE (published '+Math.floor(newsValidity(it).ageMin)+'m ago) — wait for a fresh headline.\n':'')
    +'Link: '+it.link+'\n'
    +'Heuristic — not AI, not advice. Verify before trading.';
}
function executeNewsSignal(it){
  assertExecutionAvailable(); // Retained READ-ONLY boundary: no broker action during historical-code rollback.
  if(isCloudflareReadonlyMode()){ toast('Read-only staging','Cloudflare staging cannot execute news orders. Use http://127.0.0.1:8788/app.','warn'); return; }
  if(guardStopIfTripped())return;
  const b=it.bias||{};
  if(!b.pair||!b.dir){ toast('Not orderable','This headline has no orderable market direction.','warn'); return; }
  const v=newsValidity(it);
  if(v.stale){ toast('Signal stale','Published '+Math.floor(v.ageMin)+'m ago — outside the '+NEWS_VALIDITY_MIN+'m news window. Sniper entries only count inside it; wait for the next headline.','warn'); return; }
  const I=INSTRUMENT_MAP[b.pair];
  if(!I){ toast('Analysis only',b.pair+' is not orderable through Deriv — open its TradingView chart from the Watchlist.','warn'); return; }
  const dh=state.derivHealth;
  const proxyReady=!!(dh&&dh.authorized&&dh.tradingEnabled);
  const amt=Math.max(1,Number(atCfg().stake)||10);
  state.side=b.dir; syncSide();
  if(proxyReady||state.broker?.type==='deriv'){
    const mode=proxyReady?'proxy':(state.broker.mode==='pat_server'?'pat_server':'pat');
    const px=(bySym[b.pair]&&bySym[b.pair].p)||null;
    const dur=derivDurationFor(b.pair);
    const inst=bySym[b.pair]||Object.assign({s:b.pair,d:4},I);
    if(state.settings.oneClick)void executeDerivDirect({mode,I:inst,amt,sl:null,tp:null,tp2:null,px,dur});
    else openTradeModal({mode,I:inst,amt,sl:null,tp:null,tp2:null,px,dur});
    return;
  }
  if(state.broker?.type==='mt5'&&bySym[b.pair]&&state.settings.oneClick){
    setChartSymbol(b.pair);
    const mt5Amt=Math.max(1,parseFloat($('#orderAmount')?.value)||state.settings.defAmt||amt);
    void placeMt5ManualOrder({I:bySym[b.pair],amt:mt5Amt,sl:NaN,tp:NaN});
    return;
  }
  setChartSymbol(b.pair); goto('trade');
  toast('Ticket ready',b.dir+' '+b.pair+' preset — review or send inside Chart & Trade.','ok');
}
async function shareCalBrief(){
  try{
    const r=await api('/api/news/calendar');
    const j=await r.json().catch(()=>({}));
    if(!r.ok||!Array.isArray(j.events))throw new Error('calendar unavailable'); /* never share "no events" for a calendar that did not load */
    const ev=(j.events||[]).filter(e2=>e2.impact==='High'||e2.impact==='Medium').slice(0,8);
    const line=(e2)=>{
      const t=eventTime(e2,j.day);
      const aside=e2.impact==='High'&&t!=null?' — no new trade '+eatClock(t-STAND_ASIDE.beforeMin*60000)+'–'+eatClock(t+STAND_ASIDE.afterMin*60000):'';
      return (t!=null?eatClock(t)+' EAT':'all day')+' '+e2.impact.toUpperCase()+' · '+e2.country+' '+e2.event+aside;
    };
    let txt='📅 '+brandName()+' — today, Nairobi time (EAT)\n';
    txt+=ev.length?ev.map(line).join('\n'):'No high/medium events listed today.';
    const sig=(state.newsItems||[]).filter(it=>it.bias&&it.bias.dir).slice(0,5);
    if(sig.length)txt+='\n\nNews signals (heuristic):\n'+sig.map(it=>'• '+(it.bias.pair||it.bias.ccy)+' '+it.bias.dir+' — '+it.title).join('\n');
    txt+='\n\nA release can move a market either way: the calendar gives no direction. Not advice.';
    const u=waLink(txt); if(u)window.open(u,'_blank','noopener');
  }catch(e){ toast('Calendar unavailable','Nothing to share yet — refresh the calendar first.','warn'); }
}
function biasChip(b){
  if(!b||!b.dir)return '<span class="badge gray" title="No confident keyword tone — no direction is invented.">—</span>';
  const cls=b.dir==='BUY'?'buy':'sell';
  return '<span class="badge '+cls+'" title="Keyword heuristic ('+escHtml(b.ccy)+' '+(b.tone==='up'?'positive':'negative')+') — not AI, not advice. Add an AI key in Settings for real AI calls.">'+b.dir+' '+escHtml(b.pair||b.ccy)+' · heuristic</span>';
}
async function renderNewsFeed(){
  const el=$('#newsFeed'); if(!el)return;
  try{
    const r=await api('/api/news/feed');
    const j=await r.json().catch(()=>({}));
    if(!r.ok)throw new Error(j.detail||j.error||('HTTP '+r.status));
    state.newsItems=j.items||[];
    const now=Date.now();
    /* The PC server adds a keyword chip to a headline; the cloud sends headlines only. The chip column and the
       order button exist only where the server supplied them. */
    const anyBias=state.newsItems.some(it=>it.bias);
    const anyOrderable=state.newsItems.some(it=>it.bias&&it.bias.pair&&it.bias.dir&&!!INSTRUMENT_MAP[it.bias.pair]);
    el.innerHTML=newsSourcesHtml(j)+'<div class="tbl-wrap"><table class="tbl news-tbl"><tbody>'
      +state.newsItems.map((it,idx)=>{
        const b=it.bias||{};
        const orderable=b.pair&&b.dir&&!!INSTRUMENT_MAP[b.pair];
        const when=it.t?eatStamp(Number(it.t),now):(it.published||'');
        return '<tr>'+(anyBias?'<td>'+biasChip(it.bias)+'</td>':'')
          +'<td><a href="'+escHtml(safeHref(it.link))+'" target="_blank" rel="noopener">'+escHtml(it.title)+'</a><div class="hint tiny">'+escHtml(it.source||'')+(when?' · '+escHtml(when):'')+'</div>'+headlineConcernHtml(it.title)+'</td>'
          +'<td class="num nowrap">'
          +(orderable?'<span class="badge tiny gray" data-nv="'+idx+'" style="margin-right:6px">⏱ …</span>':'')
          +(orderable?'<button class="btn sm primary news-exec" data-i="'+idx+'" title="One click opens the confirm sheet — deduction happens on your linked account after you confirm">⚡ Execute</button> ':'')
          +'<button class="btn sm ghost news-wa" data-i="'+idx+'" title="Share this headline to WhatsApp">↗ WA</button> '
          +'<a class="btn sm ghost" href="'+escHtml(safeHref(it.link))+'" target="_blank" rel="noopener">Open ↗</a></td></tr>';
      }).join('')
      +'</tbody></table></div><div class="hint tiny">'+escHtml(j.note||'')+' '+escHtml(NEWS_READING_NOTE)
      +(anyOrderable?' ⚡ opens the confirm sheet on the linked account — nothing executes without your confirm. Each directional signal shows its validity window: news is a sniper entry — it counts for ~'+NEWS_VALIDITY_MIN+' minutes from publish, then goes STALE and Execute stands down. Pair news entries with short contracts (≤15m).':'')+'</div>';
    updateNewsValidity();
    $$('#newsFeed .news-exec').forEach(btn=>btn.onclick=()=>executeNewsSignal(state.newsItems[Number(btn.dataset.i)]||{}));
    /* AUTO: push new directional signals (skipped when the server timer already auto-shares) */
    if(state.settings.waAuto!==false){
      waServerStatus().then((st)=>{
        if(st.auto)return; /* server timer owns the feed pushes */
        let seen=[]; try{ seen=JSON.parse(localStorage.getItem('aurum_wa_seen')||'[]'); }catch(e){}
        const has=(l)=>seen.indexOf(l)>=0;
        let n=0;
        (j.items||[]).forEach((it)=>{
          if(n>=3||!it.bias||!it.bias.dir||has(it.link))return;
          seen.push(it.link); n++;
          pushWA(newsSignalText(it));
        });
        try{ localStorage.setItem('aurum_wa_seen',JSON.stringify(seen.slice(-100))); }catch(e){}
      });
    }
    $$('#newsFeed .news-wa').forEach(btn=>btn.onclick=()=>{ const u=waLink(newsSignalText(state.newsItems[Number(btn.dataset.i)]||{})); if(u)window.open(u,'_blank','noopener'); });
  }catch(e){
    el.innerHTML='<div class="empty"><b>Headline feed unavailable</b>'+escHtml(String(e.message||e))+' The TradingView timeline below is independent and may still work — no substitute headlines are invented.</div>';
  }
}
/* The calendar is read once for the whole page (News view, the line above the chart): at most every ten
   minutes unless asked. A failure is remembered, so that nothing reads "no releases" from a calendar
   that did not load. */
let calendarPending=null;
/* The cloud reads its calendar source every half hour and this page asks the cloud every ten minutes: a copy
   older than 45 minutes means the source has stopped answering, and the calendar card says so. */
const CALENDAR_COPY_NOTE_MS=45*60000;
/* A calendar that was read is kept ten minutes; after a read that failed, the next try comes after one. */
function calendarDue(){ return !calendarPending&&(!state.calAt||Date.now()-state.calAt>=(state.calError?60000:10*60000)); }
function loadCalendar(force){
  if(calendarPending)return calendarPending;
  if(!force&&!calendarDue())return Promise.resolve();
  calendarPending=(async()=>{
    try{
      const r=await api('/api/news/calendar');
      const j=await r.json().catch(()=>({}));
      if(!r.ok)throw new Error(j.detail||j.error||('HTTP '+r.status));
      state.calDay=j.day||new Date().toISOString().slice(0,10);
      state.calSource=j.source||'ForexFactory public weekly calendar';
      state.calEvents=j.events||[];
      state.calWeek=Array.isArray(j.week)?j.week:null;
      state.calFetched=Number(j.fetched_at)>0?Number(j.fetched_at):null; /* when the source was read: the cloud passes on an earlier copy while the source does not answer */
      state.calError='';
    }catch(e){ state.calError=String((e&&e.message)||e)||'Calendar unavailable'; }
    finally{ state.calAt=Date.now(); calendarPending=null; }
  })();
  return calendarPending;
}
/* Every calendar entry with its moment as `t` (null: all day). null while the calendar has not loaded: unknown, not empty. */
function calendarEntries(){
  if(!state.calAt||state.calError)return null;
  return (state.calWeek||state.calEvents||[]).map((e)=>Object.assign({},e,{t:eventTime(e,state.calDay)}));
}
const NEWS_ALERT_SEEN_KEY='aurum_scheduled_news_alerts_v1';
let newsAlertCheckAt=0;
const PRE_NEWS_STATE_KEY='aurum_pre_news_revisions_v1';
let preNewsRevisionState=null;
function currentPreNewsModel(nowMs=Date.now()){
  return buildPreNewsAdvisories({entries:calendarEntries(),fetchedAtMs:state.calFetched,source:state.calSource||'',readings:Object.values(state.mktScan||{}),nowMs});
}
const newsAlertMemory=new Set();
function loadNewsAlertMemory(){
  try{const seen=JSON.parse(localStorage.getItem(NEWS_ALERT_SEEN_KEY)||'[]');if(Array.isArray(seen))seen.forEach(key=>newsAlertMemory.add(key));}catch(_e){}
  return newsAlertMemory;
}
function markNewsAlertSeen(key){
  newsAlertMemory.add(key);
  try{const seen=JSON.parse(localStorage.getItem(NEWS_ALERT_SEEN_KEY)||'[]'),list=Array.isArray(seen)?seen:[];list.push(key);localStorage.setItem(NEWS_ALERT_SEEN_KEY,JSON.stringify(list.slice(-300)));}catch(_e){}
}
function freshNewsTechnicalReadings(markets){
  return markets.map(symbol=>{
    const r=state.mktScan[symbol];
    if(!r||r.error||isDailyReading(r)||signalState(r)==='stale'||!marketCandleFresh(r.latest_candle_time,5*60000))return null;
    if(r.signal!=='BUY'&&r.signal!=='SELL'&&r.signal!=='WAIT')return null;
    return symbol+' '+r.signal;
  }).filter(Boolean);
}
function checkScheduledNewsAlerts(now=Date.now()){
  if(now-newsAlertCheckAt<15000)return;
  newsAlertCheckAt=now;
  const model=currentPreNewsModel(now);
  if(preNewsRevisionState===null){
    try{const saved=JSON.parse(localStorage.getItem(PRE_NEWS_STATE_KEY)||'{}');preNewsRevisionState=saved&&typeof saved==='object'&&!Array.isArray(saved)?saved:{};}catch{preNewsRevisionState={};}
  }
  const updates=selectPreNewsUpdates(model.items,preNewsRevisionState,now);
  for(const {item,milestone,updated} of updates){
    const message=preNewsText(item);
    notify((updated?'Updated scheduled news':'Scheduled news')+' · '+item.title,message,{
      tag:'scheduled-news-'+item.id,dedupeKey:JSON.stringify(['news',item.id,item.revision,milestone]),
      kind:'warn',signalType:'NEWS_ALERT',direction:'WAIT',strength:null,source:item.source,
      expiresAtMs:item.releaseAtMs,newsEvent:{id:item.id,revision:item.revision,releaseAtMs:item.releaseAtMs,sourceFetchedAtMs:item.sourceFetchedAtMs}
    });
    pushWA('Upcoming scheduled-news advisory\n'+message+'\nShelricktech analysis only — DEMO and REAL read-only; no order sent.');
  }
  if(updates.length)try{localStorage.setItem(PRE_NEWS_STATE_KEY,JSON.stringify(preNewsRevisionState));}catch{/* Storage failure grants no trading authority. */}
}

async function renderNewsCal(){
  if(!$('#newsCal'))return;
  await loadCalendar(true);
  paintNewsCal();
}
/* The calendar card from what was read last: the timeline, or the reason there is none. */
function paintNewsCal(){
  const el=$('#newsCal'); if(!el)return;
  if(state.calError){
    el.innerHTML='<div class="empty"><b>Calendar unavailable</b>'+escHtml(state.calError)+' The TradingView calendar below is independent and may still work. Scheduled releases are unknown until the calendar loads: nothing here says there are none.</div>';
    return;
  }
  renderNewsTimeline();
}
/* timeline buckets: UPCOMING / JUST RELEASED (last 15 min = current news) /
   PAST 2 HOURS. Exact epoch from the calendar's date + HH:MM UTC. */
function newsEvT(e){ return eventTime(e,state.calDay); }
function newsBucket(t){
  const now=Date.now();
  if(t>now)return 'up';
  if(now-t<=15*60000)return 'now';
  return 'past';
}
function newsTLabel(t){
  const s=Math.round((t-Date.now())/1000);
  if(s>0)return 'in '+(s>=3600?(Math.floor(s/3600)+'h '+Math.round((s%3600)/60)+'m'):(s>=60?Math.ceil(s/60)+'m':s+'s'));
  const age=-s;
  if(age<=15*60)return 'released '+Math.max(0,Math.floor(age/60))+'m ago';
  return (age>=3600?(Math.floor(age/3600)+'h '+(Math.round((age%3600)/60)||0)+'m'):Math.max(1,Math.floor(age/60))+'m')+' ago';
}
function newsChip(v){ return v==='High'?'<span class="badge sell">High</span>':v==='Medium'?'<span class="badge" style="background:#e5b56722;color:#e5b567">Medium</span>':'<span class="badge gray">Low</span>'; }
/* "No new trade 16:00–17:00 EAT" for a high-impact release, and where the clock stands in that period. */
function standAsideLine(t,now){
  const s=standAside(t,now);
  const span=eatClock(s.from)+'–'+eatClock(s.until)+' EAT';
  if(s.phase==='ahead')return {on:false,text:'No new trade '+span+' (30 min before to 30 min after)'};
  if(s.phase==='before')return {on:true,text:'STAND ASIDE NOW · release in '+s.minutes+' min · no new trade until '+eatClock(s.until)+' EAT'};
  if(s.phase==='after')return {on:true,text:'STAND ASIDE · released · no new trade for another '+s.minutes+' min, until '+eatClock(s.until)+' EAT'};
  return {on:false,text:'Stand-aside period over since '+eatClock(s.until)+' EAT'};
}
/* The box above the calendar: per currency, the period that is running now or the next one within three hours. */
function newsAsideHtml(entries,now){
  const lines=[];
  for(const ccy of ['USD','EUR','GBP','JPY','AUD','CAD','CHF','NZD']){
    const x=exposureForCurrency(ccy,entries,now,{aheadMin:180});
    if(!x)continue;
    const names=x.events.slice(0,3).map(e=>e.event).join(', ')+(x.events.length>3?' and '+(x.events.length-3)+' more':'');
    lines.push({on:x.phase==='aside',from:x.from,html:'<div class="news-aside-line'+(x.phase==='aside'?' on':'')+'"><b>'+(x.phase==='aside'?'Stand aside now':'Next')+' · '+ccy+'</b> — '+escHtml(names)+' at '+escHtml(eatStamp(x.t,now))
      +'. No new trade in '+ccy+' markets '+(x.phase==='aside'?'until '+eatClock(x.until)+' EAT':'from '+eatClock(x.from)+' to '+eatClock(x.until)+' EAT')+' <span class="faint">('+escHtml(marketsForCurrency(ccy).join(', '))+')</span></div>'});
  }
  lines.sort((a,b)=>(Number(b.on)-Number(a.on))||(a.from-b.from));
  return lines.length?lines.map(l=>l.html).join(''):'<div class="news-aside-line">No high-impact release is listed for the next 3 hours. Unscheduled news is in no calendar.</div>';
}
function renderNewsTimeline(){
  const el=$('#newsCal'); if(!el)return;
  const all=calendarEntries()||[];
  const now=Date.now();
  const dayEnd=eatDayBounds(now)[1];
  const timed=all.filter((e)=>e.t!=null);
  const allday=all.filter((e)=>e.t==null&&(!e.day||e.day===eatDay(now)));
  const cur=timed.filter((e)=>newsBucket(e.t)==='now').sort((a,b)=>b.t-a.t);
  const up=timed.filter((e)=>newsBucket(e.t)==='up'&&e.t<dayEnd).sort((a,b)=>a.t-b.t);
  const past=timed.filter((e)=>newsBucket(e.t)==='past'&&now-e.t<=2*3600000).sort((a,b)=>b.t-a.t);
  const tomorrow=timed.filter((e)=>e.t>=dayEnd&&e.t<dayEnd+86400000&&e.impact==='High').sort((a,b)=>a.t-b.t);
  const row=(e)=>{
    const major=e.impact==='High'||e.impact==='Medium';
    const c=major?eventConcerns(e):null;
    const aside=e.impact==='High'&&e.t!=null?standAsideLine(e.t,now):null;
    /* The markets and the stand-aside period go on a line of their own under the release, across the whole
       width, so that they wrap on a phone instead of running out of sight. */
    const detail=(c?'<div class="tiny news-concern">'+(c.markets.length?'<span class="faint">'+escHtml(c.currency)+' markets</span> '+newsMarketsBox(c.markets):'<span class="faint">no market of this application is priced in '+escHtml(e.country||'this currency')+'</span>')+'</div>':'')
      +(aside&&c&&c.markets.length?'<div class="tiny news-aside'+(aside.on?' on':'')+'" data-sa="'+e.t+'">'+escHtml(aside.text)+'</div>':'');
    return '<tr'+(detail?' class="news-main"':'')+'><td class="mono tiny nowrap"'+(e.t!=null?' title="'+escHtml(new Date(e.t).toISOString().slice(0,16).replace('T',' ')+' UTC')+'"':'')+'>'+(e.t!=null?escHtml(eatStamp(e.t,now)):'all day')+'</td>'
    +'<td class="tiny nowrap">'+escHtml(e.country||'')+'</td>'
    +'<td class="tiny">'+escHtml(e.event||'')+(e.forecast?' <span class="tiny faint">f: '+escHtml(e.forecast)+(e.previous?' · p: '+escHtml(e.previous):'')+'</span>':'')+'</td>'
    +'<td class="nowrap">'+newsChip(e.impact)+'</td>'
    +'<td class="nowrap">'+(e.t!=null?'<span class="badge tiny gray" data-nt="'+e.t+'" data-b="'+newsBucket(e.t)+'">'+escHtml(newsTLabel(e.t))+'</span>':'<span class="badge tiny gray">all day</span>')+'</td></tr>'
    +(detail?'<tr class="news-sub"><td colspan="5">'+detail+'</td></tr>':'');
  };
  const sec=(title,arr)=>'<div class="tiny faint" style="margin:12px 0 4px"><b>'+title+'</b></div>'
    +(arr.length?'<div class="tbl-wrap"><table class="tbl news-tbl"><tbody>'+arr.map(row).join('')+'</tbody></table></div>':'<div class="hint tiny">— none —</div>');
  el.innerHTML='<div class="news-aside-box" id="newsAside">'+newsAsideHtml(all,now)+'</div>'
    +sec('🔴 JUST RELEASED — current news (last 15 min)',cur)
    +sec('⏭ UPCOMING TODAY — exact times, live countdown',up)
    +sec('🕘 PAST 2 HOURS',past)
    +(state.calWeek?sec('🗓 TOMORROW — high impact only',tomorrow):'')
    +(allday.length?sec('📅 ALL-DAY / UNSCHEDULED',allday):'')
    +'<div class="hint tiny">Source: '+escHtml(state.calSource||'')+(state.calFetched?' · read at '+escHtml(eatStamp(state.calFetched,Date.now()))+(Date.now()-state.calFetched>CALENDAR_COPY_NOTE_MS?' (the source has not answered since: this is the schedule as it stood then)':''):'')+' · times are Nairobi time (EAT, UTC+3); point at a time for UTC · countdowns update live. Around a high-impact release no new trade is opened from '
    +STAND_ASIDE.beforeMin+' minutes before until '+STAND_ASIDE.afterMin+' minutes after, in the markets priced in its currency. '+escHtml(releaseMeasuredText())
    +' The calendar gives the forecast and the previous figure, not the result: which way a release moves a market is not shown, because it is not known.</div>';
  updateNewsTimeline();
}
function updateNewsTimeline(){
  let need=false;
  const now=Date.now();
  $$('#newsCal [data-nt]').forEach((el)=>{
    const t=Number(el.dataset.nt); const b=newsBucket(t);
    if(b!==el.dataset.b){ need=true; return; } /* crossed a boundary -> re-section */
    const txt=newsTLabel(t);
    if(el.textContent!==txt)el.textContent=txt;
    el.className='badge tiny '+(b==='now'?'sell':b==='up'?'buy':'gray');
  });
  if(need){ renderNewsTimeline(); return; }
  $$('#newsCal [data-sa]').forEach((el)=>{
    const s=standAsideLine(Number(el.dataset.sa),now);
    if(el.textContent!==s.text)el.textContent=s.text;
    el.classList.toggle('on',s.on);
  });
  const box=$('#newsAside');
  if(box){ const html=newsAsideHtml(calendarEntries()||[],now); if(box.dataset.h!==html){ box.innerHTML=html; box.dataset.h=html; } }
}

/* ================= Watchlist page =================
   Separate view. Live instruments: REAL streaming Deriv ticks on canvas.
   Indices (not on Deriv — probe-verified): TradingView tiles, labelled delayed. */
function renderWatch(){
  renderWatchChips();
  try{ mktScanRefresh(); }catch(e){}
  const liveIds=state.watchlist.filter(w=>INSTRUMENT_MAP[w.id]);
  const idx=state.watchlist.filter(w=>!INSTRUMENT_MAP[w.id]);
  const lw=$('#watchLiveWrap'), tw=$('#watchTvWrap'), empty=$('#watchEmpty');
  if(empty)empty.classList.toggle('hidden',state.watchlist.length>0);
  if(lw)lw.classList.toggle('hidden',!liveIds.length);
  if(tw)tw.classList.toggle('hidden',!idx.length);
  const lg=$('#watchLiveGrid');
  if(lg){
    lg.innerHTML=liveIds.map((w)=>{
      const I=INSTRUMENT_MAP[w.id];
      const lbl=I.c==='indices'?(state.broker&&state.broker.type==='mt5'?'● Exness live · bridge':'● Exness — connect bridge'):'● Deriv live';
      return '<div class="watch-tile"><div class="watch-tile-head" title="Open the full chart"><b>'+I.s+'</b><span class="watch-tile-name">'+lbl+'</span></div>'
        +'<div class="row between" style="padding:6px 10px 0"><span class="mono" data-wpx="'+I.s+'">'+fmtPx(I.p,I.d)+'</span><span class="mono tiny" data-wch="'+I.s+'">'+fmtPct(chgOf(I),true)+'</span></div>'
        +'<div class="watch-tile-body"><canvas class="watchCanvas" data-wcv="'+I.s+'" height="120" style="width:100%;height:120px;display:block"></canvas></div>'
        +'<div data-short-outlook="'+escHtml(I.s)+'"><div class="short-outlook"><span class="faint">Loading verified short-horizon history…</span></div></div>'
        +'<div class="row" style="gap:6px;padding:8px 10px">'
        +'<button class="btn sm primary watch-trade" data-sym="'+I.s+'">Trade</button>'
        +'<button class="btn sm ghost watch-del" data-id="'+I.s+'">Remove</button></div></div>';
    }).join('');
    $$('#watchLiveGrid .watch-trade').forEach(b=>b.onclick=()=>{ setChartSymbol(b.dataset.sym); goto('trade'); });
    $$('#watchLiveGrid .watch-del').forEach(b=>b.onclick=()=>{ state.watchlist=state.watchlist.filter(w=>w.id!==b.dataset.id); saveWatchlist(); });
  }
  if(idx.length)tv.mountWatchlist($('#watchWidget'),idx);
  const tvOutlooks=$('#watchTvOutlooks');if(tvOutlooks)tvOutlooks.innerHTML=idx.map(w=>'<div data-short-outlook="'+escHtml(w.id)+'"></div>').join('');
  renderWatchLive();
  refreshWatchOutlooks();
}
function renderWatchLive(){
  $$('#watchLiveGrid .watchCanvas').forEach((cv)=>{
    const I=bySym[cv.dataset.wcv]; if(!I)return;
    const h=(I.hist||[]).slice(-60);
    const dpr=window.devicePixelRatio||1,W=cv.clientWidth||260,H=120;
    cv.width=W*dpr; cv.height=H*dpr;
    const ctx=cv.getContext('2d'); ctx.scale(dpr,dpr); ctx.clearRect(0,0,W,H);
    if(h.length<2){ ctx.fillStyle='#8b93a3'; ctx.font='11px system-ui'; ctx.fillText(I.c==='indices'?'waiting for Exness bridge quotes…':'building live chart from streamed ticks…',10,H/2); }
    else{
      const mn=Math.min.apply(null,h),mx=Math.max.apply(null,h),rg=(mx-mn)||1;
      ctx.beginPath();
      h.forEach((v,i)=>{ const x=2+(i/(h.length-1))*(W-4),y=6+(1-(v-mn)/rg)*(H-12); if(i)ctx.lineTo(x,y); else ctx.moveTo(x,y); });
      const up=h[h.length-1]>=h[0];
      ctx.strokeStyle=up?'#2fbf71':'#e5484d'; ctx.lineWidth=1.6; ctx.stroke();
      /* live signal levels: entry (gold) / SL (red) / TP1+TP2 (green) from the scan */
      const sr=state.mktScan[cv.dataset.wcv];
      if(sr&&!sr.error){
        const yFor=(v)=>6+(1-(v-mn)/rg)*(H-12);
        const inR=(v)=>v!=null&&Number.isFinite(Number(v))&&v>mn-0.6*rg&&v<mx+0.6*rg;
        const line=(v,color,label)=>{
          if(!inR(v))return;
          ctx.save(); ctx.strokeStyle=color; ctx.setLineDash([3,2]); ctx.lineWidth=1;
          ctx.beginPath(); ctx.moveTo(2,yFor(v)); ctx.lineTo(W-2,yFor(v)); ctx.stroke();
          ctx.setLineDash([]); ctx.fillStyle=color; ctx.font='8px system-ui';
          ctx.fillText(label,4,Math.max(8,yFor(v)-2)); ctx.restore();
        };
        const conf=sr.signal==='BUY'||sr.signal==='SELL';
        const tag=(l)=>conf?l:(l+'?');
        if(inR(sr.entry))line(Number(sr.entry),'#e0b45c',tag('E'));
        if(inR(sr.stop_loss))line(Number(sr.stop_loss),'#e5484d',tag('SL'));
        if(inR(sr.tp1))line(Number(sr.tp1),'#2fbf71',tag('TP1'));
        if(inR(sr.tp2))line(Number(sr.tp2),'#2fbf71',tag('TP2'));
      }
      ctx.lineTo(W-2,H); ctx.lineTo(2,H); ctx.closePath();
      const g2=ctx.createLinearGradient(0,0,0,H);
      g2.addColorStop(0,up?'rgba(47,191,113,.20)':'rgba(229,72,77,.20)'); g2.addColorStop(1,'rgba(0,0,0,0)');
      ctx.fillStyle=g2; ctx.fill();
    }
    const pxEl=document.querySelector('[data-wpx="'+I.s+'"]'); if(pxEl)pxEl.textContent=fmtPx(I.p,I.d);
    const chEl=document.querySelector('[data-wch="'+I.s+'"]'); if(chEl){ const ch=chgOf(I); chEl.textContent=fmtPct(ch,true); chEl.className='mono tiny '+(ch==null?'':(ch>=0?'up':'down')); }
  });
}

/* ================================================================
   MARKET STATE: trend, structure and volatility on four timeframes.
   A description, computed in src/marketstate.js from finished candles. It
   takes no part in a signal, an alert or an order, and nothing here reads
   or changes the readings of the signal pages.
   ================================================================ */
const MS_SHOWN=[...STATE_TIMEFRAMES].reverse(); /* the larger picture first */
/* After a look that came just too early for the feed, the next one follows this soon. */
const MS_RETRY_MS=30000;
const msView={sym:'',shown:'',readings:{},candles:{},sources:{},failed:{},readAt:{},liveQuote:null,lastTickAt:0,lastTickSec:0,liveFresh:false,unsubscribe:null,run:0,busy:false,nextAt:0,wired:false};
function msMarkets(){ return INSTR.filter(I=>DERIV_CODE_MAP[I.s]); }
/* Candle times are the feed's: its clock when a recent tick tells it, this device's otherwise. */
function msNowSec(){ return feedTimeMs(Date.now(),feed.feedClock())/1000; }
function msInit({followChart=false}={}){
  const sel=$('#msSym'); if(!sel)return;
  if(!sel.options.length)sel.innerHTML=msMarkets().map(I=>'<option value="'+escHtml(I.s)+'">'+escHtml(I.s+' — '+I.n)+'</option>').join('');
  if(!msView.wired){
    msView.wired=true;
    sel.onchange=()=>{ msView.sym=sel.value; msSubscribe(msView.sym); msLoad({force:true}); };
    $('#msBtn').onclick=()=>msLoad({force:true});
    $('#msMeasured').textContent=STATE_MEASURED_TEXT;
  }
  /* The chart panel follows its chart's market. The standalone Market State view retains its own selector. */
  const chart=state.chart&&state.chart.sym;
  if(followChart&&DERIV_CODE_MAP[chart])msView.sym=chart;
  /* First visit: the market of the chart when it has candles here, gold otherwise. */
  if(!msView.sym)msView.sym=DERIV_CODE_MAP[chart]?chart:DERIV_CODE_MAP['XAU/USD']?'XAU/USD':((msMarkets()[0]||{}).s||'');
  const changed=sel.value!==msView.sym;
  sel.value=msView.sym;
  if(changed||!msView.unsubscribe)msSubscribe(msView.sym);
  /* msLoad clears another market's cached readings before it paints the chart panel. */
  msLoad({force:followChart&&changed});
}
/* Subscribe to the selected market's actual Deriv tick stream. A candle-history refresh is still used
   at each timeframe boundary; ticks update the forming candle locally between those reads. */
function msSubscribe(sym){
  if(msView.unsubscribe){ try{ msView.unsubscribe(); }catch(e){} msView.unsubscribe=null; }
  msView.liveQuote=null; msView.lastTickAt=0; msView.lastTickSec=0; msView.liveFresh=false;
  const code=DERIV_CODE_MAP[sym]; if(!code)return;
  try{
    msView.unsubscribe=feed.subscribeDerivCode(code,(q)=>{
      if(q&&q.status==='live'&&Number(q.quote)>0)msApplyTick(sym,{px:Number(q.quote),time:q.time||q.epoch});
    });
  }catch(e){ /* Missing live ticks leave the last candle-based reading labelled as such. */ }
}
/* Recompute from the cached history plus its forming candle on every current quote. */
function msApplyTick(sym,q){
  if(sym!==msView.sym)return;
  const price=Number(q&&q.px), rawTime=Number(q&&q.time), sec=rawTime>1e12?rawTime/1000:rawTime;
  if(!(price>0)||!(sec>0)||!Number.isFinite(price)||!Number.isFinite(sec)||sec<msView.lastTickSec)return;
  msView.liveQuote={px:price,time:sec}; msView.lastTickAt=Date.now(); msView.lastTickSec=sec; msView.liveFresh=true;
  for(const tf of STATE_TIMEFRAMES){
    const candles=msView.candles[tf.key]; if(!candles||!candles.length)continue;
    const current=candles[candles.length-1], start=Math.floor(sec/tf.seconds)*tf.seconds;
    /* Do not fabricate an OHLC bar when history has not yet returned this period's candle. */
    if(current.time!==start)continue;
    current.high=Math.max(current.high,price); current.low=Math.min(current.low,price); current.close=price;
    const reading=timeframeState(candles,tf,{includeForming:true,asOfSec:sec,nowSec:msNowSec()});
    if(reading.ok)msView.readings[tf.key]=reading;
  }
  if(state.view==='state'||state.view==='trade')msRender();
}
/* Reads the timeframes whose state may have changed (all of them with `force`), then draws the view.
   A look that is overtaken by a newer one (another market, Read again) draws nothing. */
async function msLoad({force=false}={}){
  const ownsView=captureViewLease('msGrid');if(!ownsView())return;
  const sym=msView.sym; if(!sym)return;
  const run=++msView.run;
  if(msView.shown!==sym){ msView.shown=sym; msView.readings={}; msView.candles={}; msView.sources={}; msView.failed={}; msView.readAt={}; msView.liveQuote=null; msView.lastTickAt=0; msView.lastTickSec=0; msView.liveFresh=false; }
  msView.busy=true;
  msView.nextAt=nextReadingCheck(Date.now(),STATE_TIMEFRAMES[0].seconds*1000);
  msRender();
  try{
  const read=async(tf)=>{
    if(run!==msView.run||!ownsView())return;
    try{
      /* The newest 600 candles, also when the market was closed in between: a state needs 400 finished ones. */
      const p=await historyCandles(sym,tf.seconds,STATE_CANDLES,{acrossClosures:true});
      if(run!==msView.run||!ownsView())return;
      msView.candles[tf.key]=p.candles.map(c=>({...c}));
      msView.readings[tf.key]=timeframeState(msView.candles[tf.key],tf,{nowSec:msNowSec()});
      msView.sources[tf.key]=p.source;
      msView.readAt[tf.key]=Date.now();
      delete msView.failed[tf.key];
      if(msView.liveQuote)msApplyTick(sym,msView.liveQuote);
    }catch(e){
      if(run!==msView.run||!ownsView())return;
      const said=String((e&&e.message)||e||'no answer').slice(0,160);
      const detail=/rate.?limit|too many|429/i.test(said)?'too many candle requests within one minute; it is read again after the next 5-minute close':said;
      /* A state already on screen stays what it was at its close; its card says that the new look failed. */
      if(msView.readings[tf.key]&&msView.readings[tf.key].ok)msView.failed[tf.key]=detail;
      else msView.readings[tf.key]={ok:false,timeframe:tf.key,label:tf.label,name:tf.name,seconds:tf.seconds,reason:'FEED',detail,maStrategy:maStrategy([])};
    }
  };
  /* A series is read again when a candle of its timeframe may have finished since: the time that has
     provably passed lies in a later period than the newest candle the series holds. */
  const due=(tf,provenSec)=>{ const r=msView.readings[tf.key]; return force||!r||!r.ok||!!msView.failed[tf.key]||Math.floor(provenSec/tf.seconds)*tf.seconds>r.newestStart; };
  const shortest=STATE_TIMEFRAMES[0];
  const nowSec=msNowSec();
  if(due(shortest,nowSec))await read(shortest);
  if(run!==msView.run||!ownsView())return;
  /* For the longer timeframes the newest 5-minute candle is the proof. On a closed market it does not
     move, and they are not read again. */
  const first=msView.readings[shortest.key];
  const moving=!!(first&&first.newestStart>0&&!msView.failed[shortest.key]);
  await Promise.all(STATE_TIMEFRAMES.slice(1).filter(tf=>due(tf,moving?first.newestStart:nowSec)).map(read));
  if(run!==msView.run||!ownsView())return;
  /* The newest candle the feed showed is the one that has just closed: the feed (or a copy of the
     series kept for a minute) has not shown the next one yet. Look again soon, not at the next close. */
  if(moving&&Math.floor(msNowSec()/shortest.seconds)*shortest.seconds-first.newestStart===shortest.seconds)msView.nextAt=Math.min(msView.nextAt,Date.now()+MS_RETRY_MS);
  }finally{
    if(run===msView.run){msView.busy=false;if(ownsView())msRender();}
  }
}
/* Called every second while the view is open: the line about the feed follows the clock, and a new
   look is taken a few seconds after each 5-minute close. */
function msTick(){
  if(!msView.sym)return;
  const liveFresh=msView.lastTickAt>0&&Date.now()-msView.lastTickAt<15000;
  if(msView.liveFresh!==liveFresh){ msView.liveFresh=liveFresh; msRender(); }
  else { msFreshness(); updateChartMarketState(); }
  if(msView.busy||Date.now()<msView.nextAt)return;
  try{ if(document.hidden)return; }catch(e){}
  msLoad();
}
/* How old the newest candle is, and what that means for the states on screen. It depends on the time,
   not only on what was read: a feed that stops while the view is open turns into "closed or paused" here. */
function msFreshness(){
  const dot=$('#msFeedDot'), text=$('#msFeedText'), note=$('#msNote'); if(!dot||!text||!note)return;
  const sym=msView.sym;
  const read=STATE_TIMEFRAMES.map(tf=>msView.readings[tf.key]).filter(Boolean);
  const fresh=feedFreshness(read,msNowSec());
  /* The timeframe the freshness is judged by: the shortest one with candles. */
  const by=STATE_TIMEFRAMES.find(tf=>tf.label===fresh.label);
  const readAt=by&&msView.readAt[by.key]?' · read '+eatClock(msView.readAt[by.key])+' EAT':'';
  let mark,line;
  const tickAge=msView.lastTickAt?Date.now()-msView.lastTickAt:Infinity;
  if(msView.busy){ mark='dot warn'; line='Reading…'; }
  else if(!read.length){ mark='dot off'; line='Not read yet'; }
  else if(fresh.ageSec==null){ mark='dot off'; line='No candles'; }
  /* A recent timestamped quote is the only thing that says the state is updating in real time. */
  else if(by&&msView.failed[by.key]){ mark='dot warn'; line='Last look failed'+readAt; }
  else if(tickAge<15000){ mark='dot live'; line='Live tick · '+eatClock(msView.lastTickSec*1000)+' EAT'; }
  else if(fresh.current){ mark='dot live'; line='Feed current'+readAt; }
  else { mark='dot warn'; line='Market closed or feed paused'; }
  /* An old candle means a closed market or a paused feed only when the look that found it worked.
     After a failed look nothing is concluded about the market: the age is said, and that the look failed. */
  const lookFailed=!!(by&&msView.failed[by.key]);
  let words='';
  if(fresh.ageSec!=null){
    words=lookFailed
      ?'The newest '+fresh.label+' candle that was read started '+ageText(fresh.ageSec)+' ago.'
      :fresh.current
      ?(tickAge<15000?'Live quotes update each forming candle; these readings can change before the candle closes. The newest '+fresh.label+' candle started '+ageText(fresh.ageSec)+' ago.':'The newest '+fresh.label+' candle started '+ageText(fresh.ageSec)+' ago, but no recent live tick is arriving. Cards show the last observed price until ticks resume.')
      :'The newest '+fresh.label+' candle of '+sym+' started '+ageText(fresh.ageSec)+' ago, so the market is closed or the feed has paused. Each state below is as of the close named on its card, not the state now.';
  }
  const failed=MS_SHOWN.filter(tf=>msView.failed[tf.key]).map(tf=>tf.label);
  if(failed.length)words+=(words?' ':'')+'The last look failed for '+failed.join(', ')+': the state shown there is the one read before, as of the close named on its card.';
  if(dot.className!==mark)dot.className=mark;
  if(text.textContent!==line)text.textContent=line;
  if(note.textContent!==words)note.textContent=words;
  note.classList.toggle('warn',fresh.ageSec!=null&&(!fresh.current||lookFailed));
}
function msRender(){
  const grid=$('#msGrid'); if(!grid)return;
  const sym=msView.sym, I=bySym[sym]||{}, dec=I.d==null?2:I.d, nowSec=msNowSec();
  const readings=STATE_TIMEFRAMES.map(tf=>msView.readings[tf.key]||null);
  const read=readings.filter(Boolean);
  const sum=$('#msSummary');
  if(read.length<readings.length)sum.textContent=msView.busy?'Reading '+sym+'…':'';
  else sum.textContent=sym+' · '+summaryText(summarizeStates(readings));
  const biasEl=$('#msBias'), bias=directionalBias(readings);
  if(biasEl){
    biasEl.dataset.bias=bias.direction;
    if(!bias.available)biasEl.innerHTML='<span class="badge gray">WAIT</span><strong>Directional bias</strong><span class="ms-bias-detail">Strength unavailable · waiting for all four timeframes to be read.</span>';
    else{
      const cls=bias.direction==='BUY'?'buy':bias.direction==='SELL'?'sell':'gray';
      const dirText=bias.direction==='WAIT'?'No aligned direction · WAIT':bias.direction+' bias';
      biasEl.innerHTML='<span class="badge '+cls+'">'+bias.direction+'</span><strong>'+dirText+'</strong>'
        +'<span class="ms-bias-detail">Strength: '+bias.strengthLabel+' · '+bias.strength+'/100 timeframe alignment</span>'
        +'<span class="ms-bias-detail">'+bias.up+' up · '+bias.down+' down · '+bias.neutral+' neutral</span>';
    }
  }
  msFreshness();
  const ctx={px:(v)=>fmtPx(v,dec),when:(sec)=>escHtml(eatMoment(sec,nowSec))};
  grid.innerHTML=MS_SHOWN.map(tf=>msCard(tf,msView.readings[tf.key],ctx)).join('');
  updateChartMarketState();
}
let chartMsExpandedTf='',chartMsExpandBound=false,chartMsPreviousFocus=null;
function wireChartMsExpansion(grid){
  if(chartMsExpandBound||!grid)return;
  chartMsExpandBound=true;
  const modal=$('#chartMsModal');if(modal&&modal.parentElement!==document.body)document.body.appendChild(modal);
  grid.addEventListener('click',event=>{
    const button=event.target.closest('[data-chart-ms-expand]');if(!button)return;
    chartMsPreviousFocus=button;chartMsExpandedTf=button.dataset.chartMsExpand;
    const modal=$('#chartMsModal');if(!modal)return;
    modal.hidden=false;renderChartMsModal();$('#chartMsModalClose')?.focus();
  });
  const close=()=>{const modal=$('#chartMsModal');if(!modal||modal.hidden)return;modal.hidden=true;chartMsExpandedTf='';if(chartMsPreviousFocus?.isConnected)chartMsPreviousFocus.focus();};
  $('#chartMsModalClose')?.addEventListener('click',close);
  $('#chartMsModal')?.addEventListener('click',event=>{if(event.target.id==='chartMsModal')close();});
  document.addEventListener('keydown',event=>{if(event.key==='Escape')close();});
}
function renderChartMsModal(){
  const modal=$('#chartMsModal'),body=$('#chartMsModalBody'),title=$('#chartMsModalTitle');
  if(!modal||modal.hidden||!body||!title||!chartMsExpandedTf)return;
  const tf=STATE_TIMEFRAMES.find(item=>item.key===chartMsExpandedTf),reading=msView.readings[chartMsExpandedTf];
  if(!tf||!reading?.ok){body.innerHTML='<div class="empty">No verified chart is available for this timeframe.</div>';return;}
  const dec=bySym[state.chart.sym]&&bySym[state.chart.sym].d!=null?bySym[state.chart.sym].d:2;
  const ctx={px:value=>fmtPx(value,dec),when:sec=>escHtml(eatMoment(sec,msNowSec()))};
  title.textContent=state.chart.sym+' · '+tf.label+' · '+tf.name;
  body.innerHTML=chartMsTile(tf,reading,ctx);
}
function updateChartMarketState(){
  const grid=$('#chartMsGrid'), biasEl=$('#chartMsBias'), note=$('#chartMsNote');
  if(!grid||!biasEl||!note)return;
  wireChartMsExpansion(grid);
  const chartSym=state.chart&&state.chart.sym;
  if(!DERIV_CODE_MAP[chartSym]){
    const modal=$('#chartMsModal');if(modal)modal.hidden=true;chartMsExpandedTf='';
    biasEl.innerHTML='<span class="badge gray">WAIT</span><span>Four-timeframe candles are not available for '+escHtml(chartSym||'this market')+'.</span>';
    grid.innerHTML='<div class="empty" style="grid-column:1/-1">Market State is available for Deriv markets with intraday candle history; this chart remains unchanged.</div>';
    note.textContent='No four-timeframe reading is shown for this market.';
    updateChartSmc();
    return;
  }
  if(msView.sym!==chartSym){
    const modal=$('#chartMsModal');if(modal)modal.hidden=true;chartMsExpandedTf='';
    biasEl.innerHTML='<span class="badge gray">WAIT</span><span>Loading '+escHtml(chartSym)+' readings…</span>';
    grid.innerHTML=''; note.textContent='Waiting for the chart market’s candle history.'; updateChartSmc(); return;
  }
  const readings=STATE_TIMEFRAMES.map(tf=>msView.readings[tf.key]||null);
  const bias=directionalBias(readings);
  if(!bias.available){
    biasEl.innerHTML='<span class="badge gray">WAIT</span><strong>Directional bias</strong><span>Alignment unavailable until all four timeframes have readings.</span>';
  }else{
    const cls=bias.direction==='BUY'?'buy':bias.direction==='SELL'?'sell':'gray';
    const desc=bias.direction==='WAIT'?'No aligned direction':'Timeframe bias';
    biasEl.innerHTML='<span class="badge '+cls+'">'+bias.direction+'</span><strong>'+desc+'</strong><span>'+bias.strengthLabel+' · '+bias.strength+'/100 alignment · '+bias.up+' up / '+bias.down+' down / '+bias.neutral+' neutral</span>';
  }
  const dec=bySym[chartSym]&&bySym[chartSym].d!=null?bySym[chartSym].d:2;
  const ctx={px:(v)=>fmtPx(v,dec),when:(sec)=>escHtml(eatMoment(sec,msNowSec()))};
  grid.innerHTML=MS_SHOWN.map(tf=>chartMsTile(tf,msView.readings[tf.key]||null,ctx)).join('');
  renderChartMsModal();
  const tickAge=msView.lastTickAt?Date.now()-msView.lastTickAt:Infinity;
  note.textContent=tickAge<15000
    ?'Deriv tick received '+eatClock(msView.lastTickSec*1000)+' EAT · cards mark LIVE only when that tick belongs to the timeframe’s forming candle. Readings can change before close. Alignment is not probability of profit.'
    :msView.lastTickAt
      ?'No recent tick · last received '+eatClock(msView.lastTickSec*1000)+' EAT. Each card shows the time of its last observed reading; none is labelled LIVE. Alignment is not probability of profit.'
      :'No timestamped live tick received yet. Each card shows the time of its last observed reading; alignment is not probability of profit.';
  updateChartSmc();
}
let smcChartCache={key:'',result:null};
function updateChartSmc(){
  const biasEl=$('#chartSmcBias'), summary=$('#chartSmcConfluence'), grid=$('#chartSmcGrid');
  if(!biasEl||!summary||!grid)return;
  const sym=state.chart&&state.chart.sym;
  if(!DERIV_CODE_MAP[sym]){
    biasEl.innerHTML='<span class="badge gray">WAIT</span><span>H1/H4 bias unavailable for '+escHtml(sym||'this market')+'.</span>';
    summary.textContent='SMC checklist is available only where intraday Deriv candle history is available.';
    grid.innerHTML=''; clearChartPlaybooks(); return;
  }
  if(msView.sym!==sym){
    biasEl.innerHTML='<span class="badge gray">WAIT</span><span>Loading '+escHtml(sym)+' trend readings…</span>';
    summary.textContent='Waiting for the selected chart market.'; grid.innerHTML=''; clearChartPlaybooks(); return;
  }
  const raw=msView.candles.m5||[], finished=raw.length>1?raw.slice(0,-1):[];
  const h1=msView.readings.h1||null,h4=msView.readings.h4||null;
  const key=[sym,finished.length?finished[finished.length-1].time:0,h1&&h1.newestStart||0,h1&&h1.trend&&h1.trend.state||'',h4&&h4.newestStart||0,h4&&h4.trend&&h4.trend.state||''].join('|');
  if(smcChartCache.key!==key){
    smcChartCache={key,result:evaluateSmcSetups(finished,{h1,h4})};
  }
  const reading=smcChartCache.result;
  const biasClass=reading.bias.direction==='BUY'?'buy':reading.bias.direction==='SELL'?'sell':'gray';
  const htAsOf=(tf,r)=>r&&r.ok?tf+' state as of '+eatMoment(r.asOf,msNowSec())+' EAT':'No '+tf+' state';
  biasEl.innerHTML='<span class="badge '+biasClass+'">H1/H4 '+reading.bias.direction+'</span><span>'+escHtml(reading.bias.reason)+'</span><span class="faint">'+escHtml(htAsOf('H1',h1))+' · '+escHtml(htAsOf('H4',h4))+'</span>';
  if(!reading.available){
    summary.textContent=reading.reason; grid.innerHTML=''; clearChartPlaybooks(); return;
  }
  const confluenceClass=reading.confluence.status==='ALIGNED'?'buy':'gray';
  summary.innerHTML='<span class="badge '+confluenceClass+'">'+(reading.confluence.status==='ALIGNED'?'3/3 CHECKLISTS ALIGN':'WAIT · '+reading.confluence.count+'/3 confirmed')+'</span> '+escHtml(reading.confluence.text)
    +' <span class="faint">As of completed M5 candle close '+escHtml(eatMoment(reading.asOf,msNowSec()))+' EAT · '+escHtml(ageText(Math.max(0,msNowSec()-reading.asOf)))+' ago.</span>';
  const statusClass={CONFIRMED:'buy',CONFLICT:'ms-warn',WAIT:'ms-warn',NONE:'gray'};
  const statusLabel={CONFIRMED:'Conditions found',CONFLICT:'HTF conflict · filtered',WAIT:'Wait / incomplete',NONE:'Not detected'};
  grid.innerHTML=reading.setups.map((setup)=>{
    const rule=SMC_SETUP_RULES.find((item)=>item.key===setup.key);
    const when=setup.time?' · event bar opened '+eatMoment(setup.time,msNowSec())+' EAT':'';
    return '<article class="chart-smc-tile" data-smc-setup="'+escHtml(setup.key)+'" data-smc-status="'+escHtml(setup.status)+'"><b>'+escHtml(rule?rule.name:setup.key)+' <span class="badge '+(statusClass[setup.status]||'gray')+'">'+escHtml(statusLabel[setup.status]||setup.status)+(setup.direction?' · '+escHtml(setup.direction):'')+'</span></b><div class="chart-smc-detail">'+escHtml(setup.detail)+when+'</div></article>';
  }).join('');
  updateChartPlaybooks(sym, reading.asOf);
}
/* Chart playbooks (server/lib/smc/playbooks.js via /api/orb/playbooks): the five
   setups from the SMC/ICT reference charts (incl. MACD model and the
   minimum-3-confluences stack). Read-only tiles like the checklist
   above — structural reference levels only, no controls, nothing executable.
   Fetched at most once per completed M5 close for the selected market; on the
   hosted (subset) API the endpoint is absent and the tile says so honestly. */
let playbookCache={key:'',busy:false,result:null,failed:false};
const PLAYBOOK_NAMES={
  'structure-anchored-levels':'Structural SL/TP',
  'ict-ote-reversal':'ICT reversal → OTE',
  'ema-crossover-smc':'9/21 EMA + SMC',
  'cup-and-handle':'Cup & handle (4H)',
  'mtf-ladder':'Daily/4H→5M ladder',
  'macd-crossover-model':'MACD (12,26,9) + structure',
  'multiple-confluences':'3+ confluences',
  'fvg-execution-model':'FVG execution model'
};
function playbookLevelsText(p,px){
  const L=p.levels; if(!L)return '';
  if(p.playbook==='structure-anchored-levels')return 'Pullback '+px(L.entryPullback)+' · breakout '+px(L.entryBreakout)+' · SL '+px(L.stop)+' ('+L.stopBasis+') · TP '+px(L.takeProfit)+' · RR 1:'+(L.rewardToRiskPullback??'n/a');
  if(p.playbook==='ict-ote-reversal'&&L.entryZone)return 'OTE '+px(L.entryZone.low)+'–'+px(L.entryZone.high)+' · stop '+px(L.stop)+' · target '+px(L.takeProfit)+' · RR 1:'+(L.rewardToRisk??'n/a');
  if(p.playbook==='ema-crossover-smc')return 'Entry '+px(L.entry)+' · SL '+px(L.stop)+' · TP '+(L.takeProfit!=null?px(L.takeProfit):'— (no structural target)')+' · RR 1:'+(L.rewardToRisk??'n/a');
  if(p.playbook==='cup-and-handle'&&L.neckline)return 'Neckline '+px(L.neckline.price)+' · cup low '+px(L.cupLow)+' · measured target '+px(L.measuredMoveTarget)+' · A: '+p.options.optionA.status.replace(/_/g,' ')+' · B: '+p.options.optionB.status.replace(/_/g,' ');
  if(p.playbook==='mtf-ladder')return p.stages.map(s=>s.timeframe+' '+s.status).join(' · ');
  if(p.playbook==='macd-crossover-model'){const mom='MACD '+L.macdLine+' vs signal '+L.signalLine+' · hist '+L.histogram+(L.histogramExpanding?' expanding':'');return L.entry!=null?('Cross '+px(L.entry)+' · SL '+px(L.stop)+' · TP '+(L.takeProfit!=null?px(L.takeProfit):'—')+' · RR 1:'+(L.rewardToRisk??'n/a')+' · '+mom):mom+' · '+L.momentum;}
  if(p.playbook==='fvg-execution-model'&&L.entryZone)return (p.breakKind||'')+' · FVG '+px(L.entryZone.low)+'–'+px(L.entryZone.high)+' · entry '+px(L.entry)+' · SL '+px(L.stop)+' · TP '+(L.takeProfit!=null?px(L.takeProfit):'—')+' · RR 1:'+(L.rewardToRisk??'n/a')+(L.ltfMss?' · LTF MSS':' · LTF MSS pending');
  if(p.playbook==='multiple-confluences')return 'Confluences '+L.confluenceCount+'/'+L.requiredConfluences+' ('+(L.confluencesSatisfied||[]).join(', ')+')'+(L.entry!=null?' · entry '+px(L.entry)+' · SL '+px(L.stop)+' · TP '+(L.takeProfit!=null?px(L.takeProfit):'—')+' · RR 1:'+(L.rewardToRisk??'n/a'):'');
  return '';
}
function clearChartPlaybooks(){const el=$('#chartPlaybooks');if(el)el.innerHTML='';}
function renderChartPlaybooks(sym,result){
  const grid=$('#chartPlaybooks'); if(!grid)return;
  if(!result||!Array.isArray(result.playbooks)){grid.innerHTML='';return;}
  const dec=bySym[sym]&&bySym[sym].d!=null?bySym[sym].d:2;
  const px=v=>v!=null?fmtPx(v,dec):'—';
  const good=s=>['CONFIRMED','ALIGNED','OPTION_A_BREAKOUT_HELD'].includes(s);
  const warn=s=>typeof s==='string'&&(/FORMING|WAITING|REJECTION|RETEST/.test(s));
  grid.innerHTML=result.playbooks.map(p=>{
    const cls=good(p.status)?'buy':warn(p.status)?'ms-warn':'gray';
    const name=(PLAYBOOK_NAMES[p.playbook]||p.playbook)+(p.direction&&p.playbook!=='mtf-ladder'&&p.playbook!=='cup-and-handle'?' · '+p.direction:'');
    const when=p.asOfSec?' · as of '+eatMoment(p.asOfSec,msNowSec())+' EAT':'';
    const levels=playbookLevelsText(p,px);
    const detail=p.nextRequiredCondition||(p.evidence&&p.evidence[0])||'';
    return '<article class="chart-smc-tile" data-playbook="'+escHtml(p.playbook)+'" data-playbook-status="'+escHtml(p.status)+'"><b>'+escHtml(name)+' <span class="badge '+cls+'">'+escHtml(String(p.status).replace(/_/g,' '))+'</span></b>'
      +(levels?'<div class="chart-smc-detail">'+escHtml(levels)+'</div>':'')
      +'<div class="chart-smc-detail">'+escHtml(detail)+when+'</div></article>';
  }).join('');
}
function updateChartPlaybooks(sym,asOfSec){
  const grid=$('#chartPlaybooks'); if(!grid||!sym)return;
  const key=sym+'|'+(asOfSec||0);
  if(playbookCache.key===key){
    if(playbookCache.result)renderChartPlaybooks(sym,playbookCache.result);
    else if(playbookCache.failed)grid.innerHTML='<div class="empty" style="grid-column:1/-1">Playbook service unavailable on this build (the hosted API serves a smaller subset); the checklist above is unaffected.</div>';
    return;
  }
  if(playbookCache.busy)return;
  playbookCache={key,busy:true,result:null,failed:false};
  grid.innerHTML='<div class="empty" style="grid-column:1/-1">Loading chart playbooks for '+escHtml(sym)+'…</div>';
  orbIntelPost('/api/orb/playbooks',{symbol:sym}).then(res=>{
    playbookCache.busy=false;
    if(playbookCache.key!==key)return;
    playbookCache.result=res; renderChartPlaybooks(sym,res);
  }).catch(()=>{
    playbookCache.busy=false;
    if(playbookCache.key!==key)return;
    playbookCache.failed=true;
    grid.innerHTML='<div class="empty" style="grid-column:1/-1">Playbook service unavailable on this build (the hosted API serves a smaller subset); the checklist above is unaffected.</div>';
  });
}
function chartMsTile(tf,r,ctx){
  const title='<div class="chart-ms-tile-head"><b>'+tf.label+' · '+tf.name+'</b>';
  const expand='<button class="chart-ms-expand" type="button" data-chart-ms-expand="'+tf.key+'" aria-label="Maximize '+tf.label+' graph" title="Maximize graph">⛶</button>';
  if(!r)return '<article class="chart-ms-tile" data-chart-ms-tf="'+tf.key+'">'+title+'<span class="badge gray">Waiting</span></div><div class="chart-ms-asof">No reading yet</div></article>';
  if(!r.ok){
    const why=UNAVAILABLE_WORDS[r.reason]||UNAVAILABLE_WORDS.FEED;
    return '<article class="chart-ms-tile" data-chart-ms-tf="'+tf.key+'">'+title+'<span class="badge gray">Unavailable</span></div><div class="chart-ms-asof">'+escHtml(why+(r.detail?': '+r.detail:''))+'</div></article>';
  }
  const tickInPeriod=msView.lastTickSec>0&&Math.floor(msView.lastTickSec/tf.seconds)*tf.seconds===r.newestStart;
  const live=!!(r.forming&&msView.liveFresh&&tickInPeriod);
  const t=r.trend,s=r.structure,v=r.volatility;
  const trendBadge={UP:['ms-up','▲ '+TREND_WORDS.UP],DOWN:['ms-down','▼ '+TREND_WORDS.DOWN],RANGE:['ms-flat',TREND_WORDS.RANGE],UNCLEAR:['ms-flat',TREND_WORDS.UNCLEAR]}[t.state];
  const structBadge=s.state==='UP'?['ms-up','▲ '+structureWords(s)]:s.state==='DOWN'?['ms-down','▼ '+structureWords(s)]:['ms-flat',structureWords(s)];
  const volClass={QUIET:'ms-flat',NORMAL:'ms-flat',HIGH:'ms-warn',EXTREME:'ms-hot',UNKNOWN:'ms-flat'}[v.state];
  const asOf=r.forming?(live?'LIVE tick at ':'last tick at ')+ctx.when(r.asOf)+' EAT':'as of '+ctx.when(r.asOf)+' EAT';
  return '<article class="chart-ms-tile" data-chart-ms-tf="'+tf.key+'" data-chart-ms-live="'+(live?'true':'false')+'">'+title+expand+(live?'<span class="badge buy">LIVE</span>':'<span class="badge gray">'+(r.forming?'Provisional':'Closed')+'</span>')+'</div>'
    +msSketch(tf,r,ctx.px,'-chart')
    +'<div class="chart-ms-state"><span class="badge '+trendBadge[0]+'">'+trendBadge[1]+'</span><span class="badge '+structBadge[0]+'">'+escHtml(structBadge[1])+'</span><span class="badge '+volClass+'">'+VOLATILITY_WORDS[v.state]+'</span></div>'
    +'<div class="chart-ms-asof">'+asOf+' · close '+ctx.px(r.price)+' · EMA 20/50 strategy: '+escHtml(maStrategyText(r.maStrategy))+'</div></article>';
}
function msCard(tf,r,ctx){
  const open=(stateName,extra)=>'<article class="card ms-card" data-ms-tf="'+tf.key+'" data-ms-state="'+stateName+'"'+(extra||'')+' aria-label="'+tf.name+'">';
  const title='<div><span class="ms-tf">'+tf.label+'</span><span class="faint">'+tf.name+'</span></div>';
  if(!r)return open(msView.busy?'reading':'none')+'<div class="ms-card-head">'+title+'</div><div class="empty">'+(msView.busy?'<b>Reading…</b>The last '+STATE_CANDLES+' candles of this timeframe.':'<b>Not read yet</b>')+'</div></article>';
  if(!r.ok){
    const why=UNAVAILABLE_WORDS[r.reason]||UNAVAILABLE_WORDS.FEED;
    const more=r.reason==='NOT_ENOUGH_CANDLES'?' '+r.have+' of the '+r.need+' needed.':r.detail?' ('+r.detail+')':'';
    return open('unavailable')+'<div class="ms-card-head">'+title+'</div><div class="empty"><b>No state</b>'+escHtml(why+more)+' Nothing is estimated. EMA 20/50 strategy: '+escHtml(maStrategyText(r.maStrategy))+'.</div></article>';
  }
  const t=r.trend, s=r.structure, v=r.volatility, px=ctx.px, when=ctx.when;
  const source=msView.sources[tf.key]==='deriv-public'?'Deriv public candles, read through the Shelricktech API':'Deriv public candles, read by this browser';
  const tickInPeriod=msView.lastTickSec>0&&Math.floor(msView.lastTickSec/tf.seconds)*tf.seconds===r.newestStart;
  const asOf=r.forming?(msView.liveFresh&&tickInPeriod?'live tick at ':'last tick at ')+when(r.asOf)+' EAT · '+r.finishedCandles+' finished + forming '+tf.label+' candle':'as of '+when(r.asOf)+' EAT · '+r.candles+' finished candles';
  const head='<div class="ms-card-head">'+title+'<div class="ms-asof">'+asOf+(msView.failed[tf.key]?' · last look failed':'')+'</div></div>';
  /* trend */
  const trendBadge={UP:['ms-up','▲ '],DOWN:['ms-down','▼ '],RANGE:['ms-flat','↔ '],UNCLEAR:['ms-flat','']}[t.state];
  const n=t.candlesInState;
  const held=t.sinceOpen?'for at least '+n+' candles':'for '+n+' candle'+(n===1?'':'s')+', since '+when(t.since);
  const order={up:'EMA 20 above EMA 50 above EMA 200, close above EMA 50',down:'EMA 20 below EMA 50 below EMA 200, close below EMA 50',mixed:'averages and close not in one order'}[t.stack];
  const strength=t.adx>=ADX_TREND?ADX_TREND+' or more':t.adx<ADX_RANGE?'below '+ADX_RANGE:'between '+ADX_RANGE+' and '+ADX_TREND;
  const trend='<div class="ms-row"><dt>Trend</dt><dd><span class="badge '+trendBadge[0]+'">'+trendBadge[1]+TREND_WORDS[t.state]+'</span><span class="ms-held">'+held+'</span>'
    +'<div class="ms-evidence">EMA 20 <b>'+px(t.ema20)+'</b> · EMA 50 <b>'+px(t.ema50)+'</b> · EMA 200 <b>'+px(t.ema200)+'</b> · close <b>'+px(r.price)+'</b>: '+order+'. ADX 14 <b>'+t.adx.toFixed(1)+'</b>: '+strength+'.</div></dd></div>';
  const strategy='<div class="ms-row"><dt>EMA 20/50 strategy</dt><dd><b>'+escHtml(maStrategyText(r.maStrategy))+'</b><div class="ms-evidence">'+escHtml(r.maStrategy?.detail||'Supplemental only; 50 closed candles required.')+'</div></dd></div>';
  /* structure */
  const structBadge=s.state==='UP'?['ms-up','▲ ']:s.state==='DOWN'?['ms-down','▼ ']:['ms-flat',''];
  const swing=(point)=>'<b>'+px(point.price)+'</b> ('+when(point.time)+')';
  const place={above:'above the last swing high',below:'below the last swing low',inside:'between the last swing low and the last swing high'}[s.position];
  const structure='<div class="ms-row"><dt>Structure</dt><dd><span class="badge '+structBadge[0]+'">'+structBadge[1]+escHtml(structureWords(s))+'</span>'
    +'<div class="ms-evidence">'+(s.state==='UNKNOWN'
      ?'Fewer than two swing highs and two swing lows in the candles read.'
      :'Highs: '+swing(s.lastHigh)+' after '+swing(s.prevHigh)+'. Lows: '+swing(s.lastLow)+' after '+swing(s.prevLow)+'. Last close <b>'+px(r.price)+'</b>: '+place+'.')+'</div></dd></div>';
  /* volatility */
  const volBadge={QUIET:'ms-flat',NORMAL:'ms-flat',HIGH:'ms-warn',EXTREME:'ms-hot',UNKNOWN:'ms-flat'}[v.state];
  const volatility='<div class="ms-row"><dt>Volatility</dt><dd><span class="badge '+volBadge+'">'+VOLATILITY_WORDS[v.state]+'</span>'
    +'<div class="ms-evidence">'+(v.state==='UNKNOWN'
      ?'ATR 14 <b>'+px(v.atr)+'</b>; too few candles to compare it with.'
      :'ATR 14 <b>'+px(v.atr)+'</b> ('+v.atrPct.toFixed(2)+'% of the price): higher than in <b>'+Math.round(v.rank)+'%</b> of the '+VOL_WINDOW+' candles before it'+(v.ratio?', '+v.ratio.toFixed(1)+' times their middle value':'')+(v.change?', '+v.change:'')+'.')+'</div></dd></div>';
  return open('ok',' data-ms-trend="'+t.state+'" data-ms-structure="'+s.state+'" data-ms-volatility="'+v.state+'"')+head+msSketch(tf,r,px)
    +'<div class="ms-key"><span><i class="e50"></i>EMA 50</span><span><i class="e200"></i>EMA 200</span>'+(msView.liveFresh&&tickInPeriod?'<span><i class="live"></i>Live price</span>':'')+'<span>HH, HL, LH, LL: a swing against the one before it</span></div>'
    +'<dl class="ms-rows">'+trend+strategy+structure+volatility+'</dl><div class="ms-asof" style="margin-top:8px">'+source+'</div></article>';
}
/* The candles of one timeframe as high-low bars, with EMA 50 and EMA 200 and the swings the structure was read from. */
function msSketch(tf,r,formatPrice=(value)=>String(value),idSuffix=''){
  const W=320,H=120,padX=8,padTop=15,padBottom=15;
  const cs=r.sketch.candles,n=cs.length;
  let lo=Infinity,hi=-Infinity;
  for(const c of cs){ if(c.low<lo)lo=c.low; if(c.high>hi)hi=c.high; }
  const span=hi>lo?hi-lo:(hi*0.001||1);
  const X=(i)=>padX+(n>1?i/(n-1):0.5)*(W-2*padX), Y=(v)=>padTop+(1-(v-lo)/span)*(H-padTop-padBottom);
  const f=(v)=>v.toFixed(1);
  let up='',down='';
  cs.forEach((c,i)=>{ const seg='M'+f(X(i))+' '+f(Y(c.high))+'V'+f(Y(c.low)); if(c.close>=c.open)up+=seg; else down+=seg; });
  const line=(values)=>{ let d='',pen=false; values.forEach((v,i)=>{ if(typeof v!=='number'){ pen=false; return; } d+=(pen?'L':'M')+f(X(i))+' '+f(Y(v)); pen=true; }); return d; };
  const width=Math.max(0.7,Math.min(1.6,((W-2*padX)/Math.max(1,n-1))*0.55)).toFixed(2);
  let marks='',levels='';
  const labelled={high:-99,low:-99}, lastOf={high:null,low:null};
  for(const sw of r.sketch.swings){
    const x=X(sw.index),y=Y(sw.price),high=sw.kind==='high';
    lastOf[sw.kind]=sw;
    marks+='<circle class="ms-swing" cx="'+f(x)+'" cy="'+f(y)+'" r="1.9"/>';
    /* Marks that would run into the one before them on the same side are left out; the dot stays. */
    if(x-labelled[sw.kind]>=15){ marks+='<text x="'+f(Math.min(W-9,Math.max(9,x)))+'" y="'+f(high?y-4.5:y+10.5)+'" text-anchor="middle">'+sw.mark+'</text>'; labelled[sw.kind]=x; }
  }
  for(const sw of [lastOf.high,lastOf.low])if(sw)levels+='<path class="ms-level" d="M'+f(X(sw.index))+' '+f(Y(sw.price))+'H'+f(W-padX)+'"/>';
  const tickInPeriod=msView.lastTickSec>0&&Math.floor(msView.lastTickSec/tf.seconds)*tf.seconds===r.newestStart;
  const liveTick=!!(r.forming&&msView.liveFresh&&tickInPeriod&&cs.length);
  const liveClass=cs.length&&r.price>=cs[cs.length-1].open?'ms-live-up':'ms-live-down';
  const liveY=Math.max(padTop+3,Math.min(H-padBottom-2,Y(r.price)));
  const liveMark=liveTick
    ?'<path class="ms-live-price '+liveClass+'" d="M'+f(padX)+' '+f(liveY)+'H'+f(W-padX)+'"/><circle class="ms-live-point '+liveClass+'" cx="'+f(X(n-1))+'" cy="'+f(liveY)+'" r="3"/><text class="ms-live-label '+liveClass+'" x="'+f(W-padX-2)+'" y="'+f(Math.max(9,liveY-4))+'" text-anchor="end">LIVE '+formatPrice(r.price)+'</text>'
    :'';
  const clip='msClip-'+tf.key+idSuffix;
  const candleDescription=liveTick?(Math.max(0,n-1)+' finished candles plus the forming candle'):n+' finished candles';
  const liveDescription=liveTick?'; live price '+formatPrice(r.price):'';
  return '<svg class="ms-sketch" viewBox="0 0 '+W+' '+H+'" role="img" aria-label="'+tf.label+': the last '+candleDescription+' with EMA 50, EMA 200 and the swing highs and lows'+liveDescription+'">'
    +'<defs><clipPath id="'+clip+'"><rect x="0" y="0" width="'+W+'" height="'+H+'"/></clipPath></defs>'
    +'<g fill="none" stroke-linecap="round" clip-path="url(#'+clip+')">'
    +'<path class="ms-ema200" d="'+line(r.sketch.ema200)+'"/><path class="ms-ema50" d="'+line(r.sketch.ema50)+'"/>'
    +levels
    +'<path class="ms-bar-up" stroke-width="'+width+'" d="'+up+'"/><path class="ms-bar-down" stroke-width="'+width+'" d="'+down+'"/></g>'
    +marks+liveMark+'</svg>';
}

function render(view){
  switch(view){
    case 'overview': renderOverview(); break;
    case 'health': renderSystemHealth(); break;
    case 'records': renderAnalysisHistory(); break;
    case 'markets': renderMarkets(); break;
    case 'trade': updateTradeHeader(); syncSide(); msInit({followChart:true}); refreshManualCentre(); break;
    case 'state': if(marketStateCentreMode()==='classic')msInit(); break;
    case 'backtest': syncOrbIntelligence('backtest'); break;
    case 'signals': initSignalAnalyzer(); break;
    case 'sniper': renderSniperView(); break;
    case 'gold': renderGold(); break;
    case 'proscalper': if(proScalperMode()==='classic')renderProScalper(); break;
    case 'portfolio': renderPortfolio(); scheduleMt5SnapshotRefresh(); break;
    case 'learn': learnInit(); break;
    case 'watch': renderWatch(); refreshWatchCentre(); break;
    case 'settings': loadKeysUI(); refreshNotifBtn(); fetchAiBudget(); bindBrand(); applyBrand(); connUI(); renderBots(); break;
  }
}
function psFrames(tf){ return tf==='1m'?['5m','1h']:['15m','1h']; }
function psSeconds(tf){ return ({'1m':60,'5m':300,'15m':900,'1h':3600,'4h':14400})[tf]; }
function psClosed(candles,tf){ const step=psSeconds(tf)*1000, now=Date.now(); return candles.filter(c=>Number(c.time)*1000+step<=now); }
function psRecord(event){
  try{ const key='aurum-proscalper-audit-v1'; const rows=JSON.parse(localStorage.getItem(key)||'[]'); rows.unshift({...event,recordedAt:new Date().toISOString(),execution:'disabled'}); localStorage.setItem(key,JSON.stringify(rows.slice(0,100))); }catch(_e){}
}
function psPaperAdvance(sym,tf,candles){
  try{
    const key='aurum-proscalper-paper-v1', rows=JSON.parse(localStorage.getItem(key)||'[]'); let changed=false;
    for(const p of rows){
      if(p.status!=='open'||p.symbol!==sym||p.timeframe!==tf)continue;
      const bar=candles.find(c=>Number(c.time)>Number(p.openedCandleTime)); if(!bar)continue;
      const stopped=p.side==='BUY'?Number(bar.low)<=p.invalidation:Number(bar.high)>=p.invalidation;
      const delta=(Number(bar.close)-p.entry)*(p.side==='BUY'?1:-1);
      p.status='settled';p.settledCandleTime=bar.time;p.outcome=stopped?'invalidation reached':delta>0?'next close favorable':delta<0?'next close adverse':'next close unchanged';changed=true;
    }
    if(changed){localStorage.setItem(key,JSON.stringify(rows.slice(0,100)));return rows;}
    return rows;
  }catch(_e){return [];}
}
function psChart(candles){
  const pts=candles.slice(-70), lo=Math.min(...pts.map(c=>Number(c.low))), hi=Math.max(...pts.map(c=>Number(c.high))), span=hi-lo||1;
  const points=pts.map((c,i)=>`${(i/(pts.length-1||1))*600},${140-((Number(c.close)-lo)/span)*125}`).join(' ');
  return '<svg viewBox="0 0 600 150" role="img" aria-label="Close-price history for the latest verified candles" style="width:100%;height:auto;margin-top:12px"><path d="M0 140H600M0 75H600M0 10H600" stroke="currentColor" opacity=".12"/><polyline fill="none" stroke="var(--accent)" stroke-width="2.5" points="'+points+'"/></svg>';
}
function renderProScalper(){
  const select=$('#psSymbol');
  if(!select.options.length){
    const list=INSTR;
    select.innerHTML=list.map(x=>'<option value="'+escHtml(x.s)+'">'+escHtml(x.n||x.s)+' · '+escHtml(x.s)+'</option>').join('');
    if(DERIV_CODE_MAP['XAU/USD'])select.value='XAU/USD';
  }
  const audit=(()=>{try{return JSON.parse(localStorage.getItem('aurum-proscalper-audit-v1')||'[]')}catch(_e){return []}})();
  $('#psAudit').textContent=audit.length?`${audit.length} local analysis audit event${audit.length===1?'':'s'}; latest ${new Date(audit[0].recordedAt).toLocaleString()}. Stored in this browser only.`:'No analysis event recorded.';
  const btn=$('#psAnalyze'), bt=$('#psBacktest'), paper=$('#psPaper');
  let latestResult=null;
  if(btn.dataset.bound)return; btn.dataset.bound='1';
  const getData=async(sym,tf)=>{
    if(state.broker?.type==='mt5'){
      const code=({'1m':'M1','5m':'M5','15m':'M15','1h':'H1'})[tf];
      if(!code)throw new Error('No approved MT5 timeframe mapping.');
      const result=await bridge.bridgeHistory(sym,code,300);
      if(!result||result.type==='error'||!Array.isArray(result.candles))throw new Error(result?.message||`MT5 ${code} candle history unavailable.`);
      return psClosed(result.candles,tf);
    }
    if(!DERIV_CODE_MAP[sym])throw new Error('No public Deriv candle mapping for this market; connect the read-only MT5 candle source.');
    /* Request a full 600-candle lookback across market closures. The one-shot history helper
       can return fewer than 220 bars over weekends/session gaps, even when the API call succeeds. */
    const raw=await candleHistory.fetchCandles(sym,psSeconds(tf),600,{acrossClosures:true});
    return psClosed(raw,tf);
  };
  const withVolumeEvidence=async(sym,tf,candles)=>{
    if(state.broker?.type==='mt5')return candles;
    try{
      const ticks=await candleHistory.fetchTicks(sym,5000);
      return attachDerivTickVolume(candles,ticks,tf).candles;
    }catch(err){
      return attachDerivTickVolume(candles,[],tf,String(err?.message||'Deriv tick history unavailable.')).candles;
    }
  };
  const paintResult=(r,candles)=>{
    latestResult=r; paper.disabled=!(r.signal==='BUY'||r.signal==='SELL')||!Number.isFinite(r.entryReference)||!Number.isFinite(r.invalidation);
    $('#psSignal').textContent=r.signal; $('#psSignal').className=r.signal==='BUY'?'buy':r.signal==='SELL'?'sell':'';
    $('#psFresh').textContent=typeof r.dataFreshness==='object'?`${r.dataFreshness.status} · ${Math.round(r.dataFreshness.ageMs/1000)}s`:'UNVERIFIED';
    $('#psFresh').className='badge '+(r.dataFreshness?.status==='fresh'?'buy':'gray');
    const mtf=r.evidence?.timeframeSignals?Object.entries(r.evidence.timeframeSignals).map(([k,v])=>`${k} ${v}`).join(' / '):'MTF unavailable';
    $('#psSummary').textContent=`${r.symbol} · ${r.timeframe} · entry reference ${r.entryReference==null?'—':fmtPx(r.entryReference,5)} · invalidation ${r.invalidation==null?'—':fmtPx(r.invalidation,5)} · confidence ${r.confidence}% · ${mtf} · execution disabled`;
    $('#psRejects').textContent=r.rejectionReasons?.length?'Withheld: '+r.rejectionReasons.join(' '):'No validation rejection. Technical signal only; not authorization to trade.';
    const strategyEl=$('#psStrategy'); if(strategyEl){ strategyEl.textContent='EMA 20/50 strategy: '+maStrategyText(r.maStrategy); strategyEl.title=r.maStrategy?.detail||'Supplemental only; existing signals and gates are unchanged.'; }
    $('#psForecast').innerHTML=r.forecast?['up','sideways','down'].map(k=>`<div class="row between" style="padding:7px 0;border-bottom:1px solid var(--border-soft)"><span>${k==='up'?'Up':k==='down'?'Down':'Sideways'}</span><b>${(r.forecast[k]*100).toFixed(1)}%</b></div>`).join(''):'Unavailable until validation passes.';
    const i=r.indicators;
    $('#psIndicators').innerHTML=i?`<div class="grid c2"><div>EMA 200 <b>${fmtPx(i.ema200,5)}</b></div><div>Parabolic SAR <b>${fmtPx(i.parabolicSar,5)}</b></div><div>MACD histogram <b>${fmtPx(i.macd.histogram,5)}</b></div><div>RSI 14 <b>${fmtPx(i.rsi,1)}</b></div><div>ADX 14 <b>${fmtPx(i.adx.adx,1)} · +DI ${fmtPx(i.adx.plusDI,1)} / −DI ${fmtPx(i.adx.minusDI,1)}</b></div><div>ATR 14 <b>${fmtPx(i.atr,5)}</b></div><div>Bollinger bands <b>${fmtPx(i.bollinger.lower,5)} / ${fmtPx(i.bollinger.mid,5)} / ${fmtPx(i.bollinger.upper,5)}</b></div><div>Volume ratio <b>${fmtPx(i.volume.ratio,2)}×</b> <span class="faint">${escHtml(i.volume.source)}</span></div></div>`:'Indicator values withheld: input validation failed.';
    {const vv=r.volume;if(vv){const imb=vv.imbalance,prof=vv.profile,fvg=vv.fvg;const el=$('#psIndicators');if(el)el.innerHTML+=`<div style="margin-top:8px"><b>Volume intelligence</b> <span class="faint">${escHtml(vv.kindLabel||'')}</span> — ${vv.available&&imb?`imbalance ${String(imb.imbalanceBias).toLowerCase()} · delta ${imb.deltaPct20>0?'+':''}${Number(imb.deltaPct20).toFixed(1)}% · strength ${Math.round(imb.imbalanceStrengthPct)}/100${prof?` · POC ${fmtPx(prof.poc,5)} · VAH ${fmtPx(prof.vah,5)} · VAL ${fmtPx(prof.val,5)}`:''}`:escHtml(vv.reason||'Volume unavailable.')} ${fvg?`· FVG ${fvg.unfilledBullish}↑ / ${fvg.unfilledBearish}↓ unfilled`:''}</div>`;}}
    $('#psLevels').innerHTML=r.support?.length?`Support: ${r.support.map(v=>fmtPx(v,5)).join(' · ')}<br>Resistance: ${r.resistance.map(v=>fmtPx(v,5)).join(' · ')}${psChart(candles)}`:'Levels withheld pending valid data.';
    const old=(()=>{try{return JSON.parse(localStorage.getItem('aurum-proscalper-audit-v1')||'[]')}catch(_e){return []}})();
    const paperLog=(()=>{try{return JSON.parse(localStorage.getItem('aurum-proscalper-paper-v1')||'[]')}catch(_e){return []}})();
    $('#psAudit').textContent=`Analysis audit · ${old.length} browser-local events · paper setups ${paperLog.filter(x=>x.status==='open').length} open / ${paperLog.filter(x=>x.status==='settled').length} settled. No orders submitted.`;
  };
  btn.onclick=async()=>{
    btn.disabled=true; btn.textContent='Validating candle history…';
    const sym=select.value,tf=$('#psTimeframe').value;
    try{
      const frames=psFrames(tf), [primaryRaw,...other]=await Promise.all([tf,...frames].map(f=>getData(sym,f)));
      const primary=await withVolumeEvidence(sym,tf,primaryRaw);
      const confirmations=Object.fromEntries(frames.map((f,i)=>[f,deriveProScalperTimeframe(other[i],f,Date.now())]));
      const paperRows=psPaperAdvance(sym,tf,primary);
      $('#psAudit').textContent=paperRows.length?`Paper log: ${paperRows.filter(x=>x.status==='open').length} open · ${paperRows.filter(x=>x.status==='settled').length} settled. Hypothetical only; no money or orders.`:'No paper setups recorded.';
      const result=analyzeProScalper({symbol:sym,timeframe:tf,candles:primary,confirmations});
      psRecord({symbol:sym,timeframe:tf,signal:result.signal,confidence:result.confidence,rejectionReasons:result.rejectionReasons,forecast:result.forecast,maStrategy:result.maStrategy});
      paintResult(result,primary);
    }catch(err){
      const result={symbol:sym,timeframe:tf,signal:'WAIT',confidence:0,rejectionReasons:[String(err.message||err)],dataFreshness:'unavailable',forecast:null};
      psRecord({symbol:sym,timeframe:tf,signal:'WAIT',rejectionReasons:result.rejectionReasons}); paintResult(result,[]);
    }finally{btn.disabled=false;btn.textContent='Read live candles';}
  };
  paper.onclick=()=>{
    if(paper.disabled||!latestResult)return;
    const key='aurum-proscalper-paper-v1';
    try{
      const rows=JSON.parse(localStorage.getItem(key)||'[]');
      const item={id:globalThis.crypto?.randomUUID?.()||String(Date.now()),symbol:latestResult.symbol,timeframe:latestResult.timeframe,side:latestResult.signal,entry:latestResult.entryReference,invalidation:latestResult.invalidation,openedCandleTime:latestResult.dataFreshness.lastCandleTime,status:'open',openedAt:new Date().toISOString(),note:'Hypothetical analytical paper record; no funds, order or broker call.'};
      rows.unshift(item);localStorage.setItem(key,JSON.stringify(rows.slice(0,100)));
      psRecord({event:'paper-setup-opened',symbol:item.symbol,timeframe:item.timeframe,side:item.side,entry:item.entry,invalidation:item.invalidation});
      $('#psAudit').textContent='Paper setup recorded locally. It will be checked against the next closed candle; no funds or orders are involved.';
    }catch(_e){$('#psAudit').textContent='Browser-local paper log unavailable; no setup was recorded.';}
  };
  bt.onclick=async()=>{
    bt.disabled=true;bt.textContent='Replaying historical bars…';
    const sym=select.value,tf=$('#psTimeframe').value,frames=psFrames(tf);
    try{
      const [primaryRaw,...higher]=await Promise.all([tf,...frames].map(f=>getData(sym,f)));
      const primary=await withVolumeEvidence(sym,tf,primaryRaw);
      const result=backtestProScalper({symbol:sym,timeframe:tf,candles:primary,higherCandles:Object.fromEntries(frames.map((f,i)=>[f,higher[i]]))});
      $('#psRejects').textContent=`Walk-forward replay: ${result.signals} qualifying analytical signals · ${result.wins} next-close advances · ${result.losses} declines · ${result.winRate==null?'no measured sample':(result.winRate*100).toFixed(1)+'% advances'}. ${result.disclaimer} No orders.`;
      psRecord({symbol:sym,timeframe:tf,event:'backtest',signals:result.signals,wins:result.wins,losses:result.losses});
      $('#psAudit').textContent='Replay audit recorded locally; analysis only. No orders submitted.';
    }catch(err){$('#psRejects').textContent='Replay unavailable: '+String(err.message||err)+'. No estimates substituted.';}
    finally{bt.disabled=false;bt.textContent='Run walk-forward replay';}
  };
}

let booted=false;
function boot(){
  try{ controlRuntime?.start(); }catch(_e){}
  enteredWorkspace=true; /* cloud viewer: from here on this browser may read Deriv candles (see hostedSignalBatch) */
  syncExecButton(state.view||'overview');
  applyBrand();
  setTimeout(()=>{ if(atCfg().on)resumeAutoTrade(); },6000); /* armed survives reloads/deploys */
  setTimeout(()=>{ if(paperHubWanted())ensurePaperHub()?.start(); },7000); /* PAPER automation and monitoring resume after reloads (simulation only) */
  if(booted){
    /* re-login: refresh connection-dependent UI without re-wiring */
    wireFeed();
    renderNavCounts(); renderPortfolio(); renderBots(); connUI();
    syncOneClickUI(); renderPatAccounts();
    updateKpis(); updateTradeHeader(); updateSessionInfo();
    render(state.view||'overview');
    return;
  }
  booted=true;
  /* Settings › General › Landing page (first sign-in of this page) */
  /* A #/view deep link wins over Settings › General › Landing page (first sign-in of this page). */
  setTimeout(()=>{ try{ const hv=viewFromHash(location.hash); if(hv&&hv!=='overview'&&state.view==='overview'){ goto(hv,{replace:true}); return; } const lp=controlRuntime&&controlRuntime.get().general.landingPage; if(lp&&lp!=='overview'&&VIEW_META[lp]&&state.view==='overview')goto(lp,{replace:true}); }catch(_e){} },0);
  applyTheme();
  document.body.classList.toggle('compact',!!state.settings.compact);
  $('#compactChk').checked=!!state.settings.compact;
  $('#defAmt').value=state.settings.defAmt;
  $('#orderAmount').value=state.settings.defAmt;
  $('#riskRange').value=state.settings.maxRisk;
  $('#riskVal').textContent=Number(state.settings.maxRisk).toFixed(1)+'%';
  $('#confirmChk').checked=state.settings.confirmClose;
  syncOneClickUI();
  renderPatAccounts();
  renderAutoTrade();
  buildTicker();
  const sel=$('#chartSymbol');
  sel.innerHTML=INSTR.map(I=>'<option value="'+I.s+'">'+I.s+' — '+I.n+'</option>').join('');
  sel.value=state.chart.sym;
  sel.onchange=()=>setChartSymbol(sel.value);
  $$('#chartModeSwitch [data-chart-mode]').forEach(button=>button.onclick=()=>setChartDisplayMode(button.dataset.chartMode));
  setChartDisplayMode(chartDisplayMode,false);
  syncSide(); updateTradeHeader();
  scanSignals();
  fetchAiBudget();
  loadKeysUI(); refreshNotifBtn();
  renderNavCounts(); renderPortfolio(); renderBots(); connUI();
  render('overview');
  wireFeed();
  tickUI();
  repickAfterEntering();
}

/* ================================================================
   SNIPER — read-only signal scanner.
   Scans Exness-first with labelled fallback; shows market, entry,
   SL, TP1 and TP2/exit references. Entries are explicitly blocked.
   ================================================================ */
const AT_INTERVAL=30000; /* Active preset cadence — careful users just get faster scans, same strict gates */
let atTimer=null, atBusy=false, atFails=0;
let atScanInfo={ at:0, checked:0, best:null };
const sniperWatchSymbols=new Set((()=>{const v=store.get('sniperWatchSymbols',[]);return Array.isArray(v)?v:[];})());
let sniperSelectedSymbol='',sniperPickerOpen=false;
function saveSniperWatchSymbols(){store.set('sniperWatchSymbols',[...sniperWatchSymbols]);renderNavCounts();}
function setSniperWatch(symbol,on){
  if(on)sniperWatchSymbols.add(symbol);else sniperWatchSymbols.delete(symbol);
  saveSniperWatchSymbols();
  const active=store.get('sniperActiveSetups',{});if(!on&&active&&active[symbol]){delete active[symbol];store.set('sniperActiveSetups',active);}
  renderSniperMarketList();
  renderSniperSignalAlerts(Object.values(state.mktScan||{}),new Set());
  if(on&&atTimer)autoTradeCycle();
}
function renderSniperView(){
  const alertCentre=ensureSniperAlerts(); if(alertCentre)alertCentre.start();
  renderSniperMarketList();
  const search=$('#sniperMarketSearch');if(search)search.oninput=renderSniperMarketList;
  const picker=$('#sniperPickerToggle');if(picker)picker.onclick=()=>{sniperPickerOpen=!sniperPickerOpen;picker.textContent=sniperPickerOpen?'Hide unselected':'Add markets';picker.setAttribute('aria-expanded',String(sniperPickerOpen));renderSniperMarketList();};
  const refresh=$('#sniperRefreshMarkets');if(refresh)refresh.onclick=async()=>{refresh.disabled=true;refresh.textContent='Refreshing…';try{await mktScanRefresh(true);renderSniperMarketList();}finally{refresh.disabled=false;refresh.textContent='Refresh signals';}};
  const toggle=$('#sniperMonitorToggle');if(toggle)toggle.onclick=()=>{const c=$('#atChk');if(!c)return;if(!atTimer&&!sniperWatchSymbols.size){toast('Select a market first','Check at least one market for Sniper entry/exit alerts.','warn');return;}c.checked=!atTimer;c.dispatchEvent(new Event('change',{bubbles:true}));renderSniperMonitorUi();};
  const body=$('#sniperWatchList');if(body){body.onchange=e=>{const c=e.target.closest('[data-sniper-watch]');if(c)setSniperWatch(c.dataset.sniperWatch,c.checked);};body.onclick=e=>{const b=e.target.closest('[data-sniper-view]');if(b){sniperSelectedSymbol=b.dataset.sniperView;renderSniperSelectedDetail();}};}
  renderSniperMonitorUi();renderSniperSignalAlerts(Object.values(state.mktScan||{}),new Set());
  if(!mktScanAt||Date.now()-mktScanAt>90*1000)mktScanRefresh(true).then(renderSniperMarketList).catch(()=>{});
}
function renderSniperMonitorUi(){
  const on=!!atTimer,b=$('#sniperMonitorToggle'),badge=$('#sniperMonitorState');
  if(b){b.textContent=on?'Stop monitoring':'Start monitoring';b.classList.toggle('primary',!on);}
  if(badge){badge.textContent=on?'Monitoring active · read-only':'Monitoring off';badge.className='badge '+(on?'buy':'gray');}
}
function renderSniperMarketList(){
  const body=$('#sniperWatchList');if(!body)return;
  const q=String(($('#sniperMarketSearch')||{}).value||'').trim().toLowerCase();
  const matches=INSTR.filter(I=>!q||I.s.toLowerCase().includes(q)||I.n.toLowerCase().includes(q));
  const rows=(sniperPickerOpen||q)?matches:matches.filter(I=>sniperWatchSymbols.has(I.s));
  if(!rows.length){
    const message=q?'No markets match that search.':(sniperWatchSymbols.size?'No selected markets.':'No markets selected yet — choose Add markets to pick what to monitor.');
    body.innerHTML='<tr><td colspan="10" class="faint">'+escHtml(message)+'</td></tr>';return;
  }
  const price=(r,key,digits)=>{const n=Number(r&&r[key]);return Number.isFinite(n)&&n>0?fmtPx(n,digits):'—';};
  body.innerHTML=rows.map(I=>{
    const r=state.mktScan[I.s],checked=sniperWatchSymbols.has(I.s),available=r&&!r.error;
    /* A WAIT is a reading, not a plan: the levels the engine measured for a withheld direction are not
       offered here as entry, stop and target (the same rule the Markets table and the alerts follow). */
    const directional=available&&(r.signal==='BUY'||r.signal==='SELL');
    const signal=available?'<span class="badge '+(r.signal==='BUY'?'buy':r.signal==='SELL'?'sell':'gray')+'">'+escHtml(r.signal||'WAIT')+'</span>':'<span class="badge gray">'+(r?(signalState(r)==='stale'?'STALE':signalState(r)==='no-data'?'NO DATA':'UNAVAILABLE'):'WAITING')+'</span>';
    const source=available?(r.data_source||r.source||'source unavailable'):(r&&r.data_source||'—'),digits=I.d||2;
    /* Score of the reading as it stands now; a BUY/SELL also says how far the market has moved since it was first read. */
    const confidence=available?sniperConfidenceCell(r):'—';
    return '<tr><td><input type="checkbox" data-sniper-watch="'+escHtml(I.s)+'" aria-label="Notify on entry and exit for '+escHtml(I.s)+'" '+(checked?'checked':'')+'></td><td><b>'+escHtml(I.s)+'</b><div class="tiny faint">'+escHtml(I.n)+'</div></td><td>'+signal+'</td><td class="mono">'+confidence+'</td><td class="tiny">'+escHtml(available?(r.tf||'—'):'—')+'</td><td class="mono">'+(directional?price(r,'entry',digits):'—')+'</td><td class="mono down">'+(directional?price(r,'stop_loss',digits):'—')+'</td><td class="mono up">'+(directional?price(r,'tp1',digits):'—')+'</td><td class="tiny">'+escHtml(source)+'</td><td><button class="btn ghost sm" type="button" data-sniper-view="'+escHtml(I.s)+'" title="View '+escHtml(I.s)+' signal details" aria-label="View '+escHtml(I.s)+' signal details"><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12Z"/><circle cx="12" cy="12" r="2.6"/></svg></button></td></tr>';
  }).join('');
}
function renderSniperSelectedDetail(){
  const el=$('#sniperSelectedDetail');if(!el)return;
  const symbol=sniperSelectedSymbol,r=state.mktScan[symbol];
  if(!symbol||!r){el.innerHTML='<div class="empty"><b>No current scan result</b>Refresh signals to load this market.</div>';return;}
  if(r.error){el.innerHTML='<div class="empty"><b>Signal unavailable for '+escHtml(symbol)+'</b>'+escHtml(r.detail||'No verified source data.')+' No levels are shown as current.</div>';return;}
  const I=bySym[symbol],digits=I&&I.d||2,plan=r.signal==='BUY'||r.signal==='SELL',fmt=k=>{if(!plan)return '—';const n=Number(r[k]);return Number.isFinite(n)&&n>0?fmtPx(n,digits):'—';},source=r.data_source||r.source||'unavailable';
  el.innerHTML='<div class="row between wrap"><div><b style="font-size:18px">'+escHtml(symbol)+'</b> <span class="badge '+(r.signal==='BUY'?'buy':r.signal==='SELL'?'sell':'gray')+'">'+escHtml(r.signal||'WAIT')+'</span></div><label class="row tiny" style="gap:6px"><input type="checkbox" data-sniper-detail-watch="'+escHtml(symbol)+'" '+(sniperWatchSymbols.has(symbol)?'checked':'')+'> Notify on entry &amp; exit</label></div><div class="az-tiles" style="margin-top:12px"><div class="az-tile"><div class="k">ENTRY REFERENCE</div><div class="v">'+fmt('entry')+'</div></div><div class="az-tile"><div class="k">STOP LOSS</div><div class="v down">'+fmt('stop_loss')+'</div></div><div class="az-tile"><div class="k">TP1</div><div class="v up">'+fmt('tp1')+'</div></div><div class="az-tile"><div class="k">TP2 / EXIT</div><div class="v up">'+fmt('tp2')+'</div></div></div><div class="hint">Price: '+(Number(r.price)>0?fmtPx(Number(r.price),digits):'—')+' · Confidence: '+liveScoreHtml(r,'span')+' · Source: '+escHtml(source)+' · '+escHtml(r.tf||'')+(closeText(r)?' · read at the '+closeText(r)+' candle close':'')+'. Analysis only — no order sent.'+(plan?'':' This reading is '+escHtml(String(r.signal||'WAIT'))+', so no entry, stop or target is shown.')+'</div>'+liveNoteHtml(r,false)+(measuredText(r)?'<div class="tiny faint" data-measured="'+escHtml(symbol)+'">'+escHtml(measuredText(r))+'</div>':'');
  const watch=el.querySelector('[data-sniper-detail-watch]');if(watch)watch.onchange=()=>setSniperWatch(symbol,watch.checked);
}
function renderSniperSignalAlerts(results,qualifiedSymbols=new Set()){
  const targets=[$('#atSignalAlerts'),$('#sniperSignalList')].filter(Boolean);if(!targets.length)return;
  if(!sniperWatchSymbols.size){targets.forEach(el=>el.innerHTML='<div class="tiny faint">No markets selected. Choose markets above to show only the alerts you want.</div>');return;}
  const rows=(results||[]).filter(r=>r&&!r.error&&sniperWatchSymbols.has(r.symbol)&&(r.signal==='BUY'||r.signal==='SELL'))
    .sort((a,b)=>(Number(b.confidence)||0)-(Number(a.confidence)||0));
  if(!rows.length){targets.forEach(el=>el.innerHTML='<div class="tiny faint">No directional setup in your selected markets yet. Waiting for fresh, source-labelled data.</div>');return;}
  const level=(r,key)=>{const n=Number(r[key]);if(!Number.isFinite(n)||n<=0)return '—';const digits=(bySym[r.symbol]&&bySym[r.symbol].d)||2;return fmtPx(n,digits);};
  const html='<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Market</th><th>Signal</th><th>Confidence</th><th>Timeframe</th><th>Entry</th><th>SL</th><th>TP1</th><th>Source</th></tr></thead><tbody>'+rows.map(r=>{
    const qualified=qualifiedSymbols.has(r.symbol), cls=r.signal==='BUY'?'buy':'sell';
    return '<tr><td><b>'+escHtml(r.symbol)+'</b></td><td><span class="badge '+cls+'">'+escHtml(r.signal)+'</span><div class="tiny faint">'+(qualified?'filter match':'selected market')+'</div></td><td class="mono">'+sniperConfidenceCell(r)+'</td><td class="tiny">'+escHtml(r.tf||'—')+'</td><td class="mono">'+level(r,'entry')+'</td><td class="mono down">'+level(r,'stop_loss')+'</td><td class="mono up">'+level(r,'tp1')+'</td><td class="tiny">'+escHtml(r.data_source||r.source||'unavailable')+'</td></tr>';
  }).join('')+'</tbody></table></div><div class="tiny faint" style="margin-top:5px">Updated '+new Date().toLocaleTimeString()+' · technical references only; no order was placed.</div>';
  targets.forEach(el=>el.innerHTML=html);
}
function emitSniperSignalAlerts(qualified,allResults){
  const subscribed=new Set(sniperWatchSymbols),current=new Map((qualified||[]).filter(r=>subscribed.has(r.symbol)).map(r=>[r.symbol,r]));
  const active=store.get('sniperActiveSetups',{})||{},latest=new Map((allResults||[]).filter(r=>r&&!r.error).map(r=>[r.symbol,r])),started=new Set();
  const level=(symbol,value)=>Number.isFinite(Number(value))&&Number(value)>0?fmtPx(Number(value),(bySym[symbol]&&bySym[symbol].d)||2):'—';
  for(const r of current.values()){
    const source=String(r.data_source||r.source||'source unavailable'),old=active[r.symbol];
    if(old&&old.signal===r.signal&&old.source===source)continue;
    const fingerprint=[r.signal,source,'levels-v1'].join('|');
    const details='Market: '+r.symbol+' · '+r.signal+' '+(Number(r.confidence)||0)+'%\nTimeframe: '+String(r.tf||'—')+'\nEntry: '+level(r.symbol,r.entry)+' · SL: '+level(r.symbol,r.stop_loss)+' · TP1: '+level(r.symbol,r.tp1)+' · TP2 / exit: '+level(r.symbol,r.tp2)+'\nSource: '+source+'\nSignal alert only — no order was placed.'+(measuredLine(r)?'\n'+measuredLine(r):'');
    sniperNotify('confirmation',r.symbol,'Sniper entry setup · '+r.symbol,details,{tag:'sniper-'+r.symbol+'-entry',kind:r.signal==='BUY'?'ok':'warn',...signalNotificationFields(r)});
    active[r.symbol]={signal:r.signal,source,entry:r.entry,stop_loss:r.stop_loss,tp1:r.tp1,tp2:r.tp2,tf:r.tf||'',stage:0,startedAt:Date.now(),fingerprint};
    started.add(r.symbol);
  }
  for(const symbol of Object.keys(active)){
    if(!subscribed.has(symbol)){delete active[symbol];continue;}
    const setup=active[symbol],r=latest.get(symbol);if(!r||started.has(symbol))continue;
    if(setup.closed){if(!current.has(symbol))delete active[symbol];continue;}
    const isDaily=String(r.tf||'').toUpperCase().includes('DAILY')||String(r.data_source||r.source||'').startsWith('Yahoo Finance');
    const price=Number(r.price);
    if(!isDaily&&price>0){
      const buy=setup.signal==='BUY',sl=Number(setup.stop_loss),tp1=Number(setup.tp1),tp2=Number(setup.tp2);
      const slHit=sl>0&&(buy?price<=sl:price>=sl),tp1Hit=tp1>0&&(buy?price>=tp1:price<=tp1),tp2Hit=tp2>0&&(buy?price>=tp2:price<=tp2);
      if(slHit){updateNotificationStatusBySignal(symbol,setup.signal,'INVALIDATED','Setup stop level touched.');sniperNotify('levels',symbol,'Sniper SL touched · '+symbol,'Market: '+symbol+' · '+setup.signal+' setup stop level touched at '+level(symbol,price)+' (SL '+level(symbol,sl)+'). Source: '+String(r.data_source||r.source||setup.source)+'. Analysis only — no position was closed.',{tag:'sniper-'+symbol+'-sl',kind:'warn'});setup.closed=true;setup.closedReason='SL';continue;}
      if(tp1Hit&&!setup.tp1Notified){updateNotificationStatusBySignal(symbol,setup.signal,'CLOSED','Setup target reached; fresh analysis required.');setup.tp1Notified=true;setup.stage=Math.max(1,Number(setup.stage)||0);sniperNotify('levels',symbol,'Sniper TP1 reached · '+symbol,'Market: '+symbol+' · price '+level(symbol,price)+' reached TP1 '+level(symbol,tp1)+'. TP2/exit reference: '+level(symbol,tp2)+' · SL: '+level(symbol,sl)+'. Source: '+String(r.data_source||r.source||setup.source)+'. Analysis only — no order was closed.',{tag:'sniper-'+symbol+'-tp1',kind:'ok'});}
      if(tp2Hit){updateNotificationStatusBySignal(symbol,setup.signal,'CLOSED','Setup exit target reached.');sniperNotify('levels',symbol,'Sniper exit target reached · '+symbol,'Market: '+symbol+' · price '+level(symbol,price)+' reached TP2/exit reference '+level(symbol,tp2)+'. Source: '+String(r.data_source||r.source||setup.source)+'. Analysis only — no position was closed.',{tag:'sniper-'+symbol+'-tp2',kind:'ok'});setup.closed=true;setup.closedReason='TP2';continue;}
      setup.lastPrice=price;
    }
    if(!current.has(symbol)){
      updateNotificationStatusBySignal(symbol,setup.signal,'INVALIDATED','Setup withdrawn.');
      sniperNotify('invalidation',symbol,'Sniper setup withdrawn · '+symbol,'Market: '+symbol+' no longer meets the selected Sniper filters. No TP/SL touch was confirmed; no order was placed. Latest source: '+String(r.data_source||r.source||setup.source)+'.',{tag:'sniper-'+symbol+'-withdrawn',kind:'warn'});
      delete active[symbol];
    }
  }
  store.set('sniperActiveSetups',active);
}
setInterval(()=>{ /* 1s countdown repaint while read-only scanning runs */
  if(!atTimer||!atScanInfo.at)return;
  const left=Math.max(0,Math.ceil((atScanInfo.at+AT_INTERVAL-Date.now())/1000));
  const b=$('#atStatus'); if(!b||!/scanning|hunting|analysis-only/.test(b.textContent||''))return;
  if(atScanInfo.best){
    b.textContent='🔍 analysis-only · best '+atScanInfo.best.symbol+' '+atScanInfo.best.signal+' '+atScanInfo.best.confidence+'% (filter ≥ '+atCfg().conf+'%) · next scan '+left+'s';
  }else{
    b.textContent='🔍 analysis-only · '+atScanInfo.checked+' markets checked · no setup ≥ '+atCfg().conf+'% · next scan '+left+'s';
  }
},1000);
let atSession=null; /* {startedAt, entries} */

function atCfg(){ const c=state.settings.autotrade; if(c.brakes==null)c.brakes='run'; if(c.durMode==null)c.durMode='fast'; if(c.targetPct==null)c.targetPct=50; if(c.mode==null)c.mode='active'; if(c.maxConc==null)c.maxConc=1; if(c.prefResale==null)c.prefResale=false; if(c.atSynth==null)c.atSynth=false; /* synthetics are random-walks: excluded from AUTO by default */ if(c.conf==null)c.conf=70; return c; }
/* Runs-until-stopped: armed survives reloads/deploys; session-expiry pauses it and
   the session heal re-arms automatically. Only the user's switch stops it for good. */
let atCooldownUntil=0;
{ /* one-time migration: 60% was the old default bar — 70% reflects the payout math */
  const c=state.settings.autotrade||{};
  if(c.conf===60){ c.conf=70; try{ toast('Sniper bar raised','Confidence minimum moved 60% \u2192 70% (60% had almost no edge after payouts \u2014 change it back in Automation if you disagree).','ok'); }catch(e){} } }
function resumeAutoTrade(){
  if(sniperExecConfig.emergencyHalted)return;
  const c=atCfg();
  if(!c.on||atTimer)return;
  enableAutoTrade(true);
  toast('Sniper analysis resumed','Read-only signal scanning is active; entries remain blocked.','ok');
}
function atBrokerPath(){
  const dh=state.derivHealth;
  if(dh&&dh.authorized&&dh.tradingEnabled)return 'proxy';
  if(state.broker?.type==='deriv')return state.broker.mode==='pat_server'?'pat_server':'pat';
  if(state.broker?.type==='mt5')return 'mt5';
  return null;
}
function atStatusUI(kind,text,title){
  if(sniperExecConfig.emergencyHalted){kind='off';text='STOPPED · Emergency STOP active';title='Owner recovery required; automation is not armed.';}
  sniperRuntimeStatus = text + (title ? ' — ' + title : '');
  paintSniperRuntimeStatus();
  const el=$('#atStatus'); if(!el)return;
  const map={off:'gray',armed:'buy',scan:'neutral',pos:'neutral',target:'buy',max:'neutral',loss:'sell',err:'sell',wait:'gray'};
  el.className='badge '+(map[kind]||'gray');
  el.textContent=text;
  if(title!=null)el.title=title;
}
function renderAutoTrade(){
  const c=atCfg();
  const checkbox=$('#atChk');if(checkbox)checkbox.checked=!!c.on&&!!atTimer&&!sniperExecConfig.emergencyHalted; /* armed intent persists; boot resume restarts the loop */
  $('#atConf').value=c.conf; $('#atConfVal').textContent=c.conf+'%';
  $('#atStake').value=c.stake; $('#atTarget').value=c.target;
  { const t=document.getElementById('atSynth'); if(t){ t.checked=!!c.atSynth; if(!t.__wired){ t.__wired=1; t.addEventListener('change',()=>{ c.atSynth=t.checked; save();
    toast('Synthetics in auto-trade',t.checked?'Re-included \u2014 random-walk families (VOL/BOOM/CRASH) can be sniper-traded again.':'Excluded \u2014 the sniper only hunts forex, metals and crypto (manual trading unrestricted).','ok'); }); } } }
  { const hEl=document.getElementById('atHealth'); if(hEl)hEl.innerHTML=atHealthHtml(); }
  { const gEl=document.getElementById('guardStatus'); if(gEl)gEl.innerHTML=guardStatusHtml(); }
  $('#atMax').value=c.maxTrades; $('#atDir').value=c.dir;
  $('#atBrakes').value=c.brakes||'run';
  $('#atConc').value=c.maxConc||1;
  if(!atTimer)atStatusUI('off','off','Read-only Sniper signal scanning is stopped; no entries are possible.');
}
function atRealized(){
  if(!atSession)return 0;
  let sum=0;
  for(const h of state.history){
    if(h.at&&h.t>=atSession.startedAt&&typeof h.pl==='number')sum+=h.pl;
  }
  return sum;
}
function atCheckProfit(){
  if(!atTimer||!atSession)return;
  const c=atCfg(), r=Math.round(atRealized()*100)/100;
  if(r>=c.target){
    if(c.brakes==='stop'){
      disableAutoTrade('target','Profit target reached: '+fmtMoney(r,true)+' ≥ '+fmtMoney(c.target)+'. Auto-trade stopped.');
      notify('Auto-trade target reached','Session profit '+fmtMoney(r,true)+' — the sniper stood down until you re-arm it.',{tag:'auto',kind:'ok'});
      return;
    }
    if(!atSession.targetNotified){ atSession.targetNotified=true;
      notify('Session target passed — still running','Session profit '+fmtMoney(r,true)+' passed your '+fmtMoney(c.target)+' mark. The sniper keeps hunting until you stop it (server caps remain).',{tag:'auto',kind:'ok'});
    }
  }else if(r<=-c.target){
    if(c.brakes==='stop'){
      disableAutoTrade('loss','Loss guard hit: '+fmtMoney(r,true)+'. Auto-trade stopped.');
      notify('Auto-trade stopped (loss guard)','Session P&L '+fmtMoney(r,true)+' reached the -'+fmtMoney(c.target)+' guard. Positions remain managed by SL/TP.',{tag:'auto',kind:'err'});
      return;
    }
    if(!atSession.lossNotified){ atSession.lossNotified=true;
      notify('Session loss guard passed — still running','Session P&L '+fmtMoney(r,true)+' passed −'+fmtMoney(c.target)+'. Still hunting per your runs-until-stopped setting — the server-side daily loss limit is the hard backstop.',{tag:'auto',kind:'err'});
    }
  }
  atStatusUI(atTimer?'armed':'off','running · session P&L '+fmtMoney(r,true),atSession.entries+' entries so far · until you stop it');
}
function enableAutoTrade(silent){
  if(sniperExecConfig.emergencyHalted){ if(!silent)toast('Emergency STOP active','Owner recovery is required before automation can resume.','err'); return; }
  const c=atCfg(); c.on=true; save();
  if(!atSession)atSession={startedAt:Date.now(),entries:0};
  atFails=0;
  atStatusUI('armed','analysis-only · scanning','Exness-first signal analysis with labelled fallback. Sniper entries are blocked; no broker orders can be placed.');
  if(!silent)notify('Sniper analysis armed','Read-only signal scanning is active. Exness is primary, fallbacks are labelled, and no entries will be placed.',{tag:'auto',kind:'ok'});
  if(atTimer)clearInterval(atTimer);
  atTimer=setInterval(autoTradeCycle,AT_INTERVAL);
  renderSniperMonitorUi();
  autoTradeCycle();
}
function disableAutoTrade(reason,text,keepArmed){
  const c=atCfg(); if(!keepArmed){ c.on=false; save(); }
  if(atTimer){ clearInterval(atTimer); atTimer=null; }
  renderSniperMonitorUi();
  atStatusUI(reason==='off'?'off':reason, text||('stopped ('+(reason||'off')+')'));
  if(reason==='off'){const checkbox=$('#atChk');if(checkbox)checkbox.checked=false;}
}
let sniperScanCursor = 0;
async function autoTradeCycle(){
  if(sniperExecConfig.emergencyHalted){if(atTimer)disableAutoTrade('off','Emergency STOP active; owner recovery required.');return;}
  if(!atTimer||atBusy||!atSession)return;
  const c=atCfg();
  const mode=c.mode||'active';
  atBusy=true;
  try{
    if(Date.now()<atCooldownUntil){ atStatusUI('scan','cool-down after scan failures · still armed','retrying in '+Math.ceil((atCooldownUntil-Date.now())/1000)+'s'); atBusy=false; return; }
    if(sniperExecConfig.execEnabled && !automationSnapshotCheck().ok){
      atStatusUI('wait','Automation paused',automationSnapshotCheck().reason); return;
    }
    const breadth=(c.mode||'active')==='careful'?6:10;
    /* early-exit pool (optional, default OFF): hunt only families Deriv usually
       lets you resell (synthetics). Falls back to the full universe if the pool
       has no live prices yet — the sniper never dead-ends. */
    const scopedInstruments=INSTR.filter(I=>sniperMarketAllowed(I,sniperExecConfig.marketScope,sniperExecConfig.selectedMarkets)
      &&(!sniperExecConfig.allowedInstruments?.length||sniperExecConfig.allowedInstruments.includes(I.s))
      &&(c.atSynth||I.c!=='synthetics'));
    let universe=scopedInstruments.filter(I=>I.p!=null||I.c==='indices'); /* index CFDs can be scanned via Exness or labelled daily fallback without a Deriv tick */
    /* synthetics (VOL/BOOM/CRASH/STEP) are engineered random-walks — candle
       signals have no edge there, so AUTO skips them unless you explicitly
       re-include them in Automation. Manual trading is never restricted. */
    if(!c.atSynth)universe=universe.filter(I=>I.c!=='synthetics');
    /* Keep existing analysis filter setting, but no execution follows a scan. */
    if(c.prefResale){ const early=universe.filter(I=>I.resale==='usually'); if(early.length)universe=early; }
    const batch=sniperScanBatch(universe,sniperExecConfig.execEnabled?sniperScanCursor:0,breadth);
    if(sniperExecConfig.execEnabled)sniperScanCursor=batch.nextCursor;
    const syms=batch.symbols;
    const baseSyms=syms.length?syms:scopedInstruments.slice(0,breadth).map(I=>I.s);
    const ident = getActiveBrokerIdentity();
    const currentNotificationCandidates = () => notificationSignalCandidates(listNotifications(), {
      broker: ident.broker, environment: ident.environment, knownSymbols: new Set(INSTR.map(i=>i.s)),
      instruments: INSTR, allowSynthetics: Boolean(c.atSynth),
      allowedInstruments: sniperExecConfig.allowedInstruments, allowedTimeframes: sniperExecConfig.allowedTimeframes, marketScope: sniperExecConfig.marketScope, selectedMarkets: sniperExecConfig.selectedMarkets,
    });
    const notificationCandidates = currentNotificationCandidates();
    const scopedSymbols = new Set(scopedInstruments.map(i=>i.s));
    const regularSymbols = new Set([...baseSyms,...sniperWatchSymbols].filter(symbol=>scopedSymbols.has(symbol)));
    const notificationBySymbol = new Map(notificationCandidates.map(n=>[n.symbol,n]));
    // Notification levels never enter an order: reanalyse every added symbol first.
    const useSyms=[...new Set([...notificationBySymbol.keys(),...regularSymbols])];
    if(!useSyms.length){
      atStatusUI('wait','No markets in the selected Sniper scope','Choose another scope or check the allowed instruments. Scope is never widened automatically.');
      return;
    }
    const results=await scanSignalsPreferred(useSyms);
    results.forEach(r=>{state.mktScan[r.symbol]=r;});
    if(state.view==='sniper'){renderSniperMarketList();renderSniperSelectedDetail();}
    const data={results};
    const sigs=(data.results||[]).filter(r=>!r.error
      &&(regularSymbols.has(r.symbol)||notificationBySymbol.get(r.symbol)?.direction===r.signal)
      &&(r.signal==='BUY'||r.signal==='SELL')
      &&(c.dir==='both'||r.signal===c.dir)
      &&(r.confidence||0)>=c.conf
      /* quality gate: reward:risk >= 1 (skipped only if levels are missing) */
      &&(()=>{const e=Number(r.entry),sl=Number(r.stop_loss),t=Number(r.tp1); if(!(e>0&&sl>0&&t>0))return true; return Math.abs(t-e)/Math.abs(e-sl)>=1.0;})())
      .sort((a,b)=>(b.confidence||0)-(a.confidence||0));
    renderSniperSignalAlerts(data.results||[],new Set(sigs.map(r=>r.symbol)));
    emitSniperSignalAlerts(sigs,results);
    try{ ensureSniperAlerts()?.observe(results,sigs.map(r=>r.symbol),Number(c.conf)||70,[...sniperWatchSymbols]); }catch(_e){}
    if(!sigs.length){
      /* best candidate across all checked markets (direction-aware) for the hunting display */
      const cands=(data.results||[]).filter(r=>!r.error&&(r.signal==='BUY'||r.signal==='SELL')&&(c.dir==='both'||r.signal===c.dir));
      const best=cands.length?cands.reduce((a,b)=>((b.confidence||0)>(a.confidence||0)?b:a)):null;
      const source=best&&String(best.data_source||best.source||'source unavailable');
      atScanInfo={ at:Date.now(), checked:(data.results||[]).length, best:best?{symbol:best.symbol,signal:best.signal,confidence:best.confidence||0,source}:null };
      atStatusUI('scan','🔍 analysis-only · '+atScanInfo.checked+' markets · no setup ≥ '+c.conf+'%',
        best?('closest setup: '+best.symbol+' '+best.signal+' '+best.confidence+'% — waiting for ≥'+c.conf+'% · source: '+source):'no directional setups yet · no entries are placed');
      return;
    }
    const candidate=sigs[0], source=String(candidate.data_source||candidate.source||'source unavailable');
    atScanInfo={at:Date.now(),checked:results.length,best:{symbol:candidate.symbol,signal:candidate.signal,confidence:candidate.confidence||0,source}};
    if(typeof isSniperExecutionArmedNow==='function'&&isSniperExecutionArmedNow()){
      const authorizedKey = getActiveBrokerIdentity().authKey;
      const outcome = await trySniperCandidates(sigs, {
        canContinue: () => Boolean(atTimer) && isSniperExecutionArmedNow()
          && getActiveBrokerIdentity().authKey === authorizedKey && automationSnapshotCheck().ok,
        attempt: (next) => {
          if (!regularSymbols.has(next.symbol) && !currentNotificationCandidates().some(n=>n.symbol===next.symbol && n.direction===next.signal)) {
            return { status: 'skipped', reason: 'Notification expired, resolved or changed before execution.' };
          }
          return autoEntry(next,results);
        },
        onSkip: (next, result) => atStatusUI('scan', `Skipped ${next.symbol} · checking next market`, result.reason),
      });
      if(outcome.status==='exhausted'){
        atStatusUI('scan', `Still hunting · ${outcome.skipped.length} candidate(s) skipped · next scan in ${Math.round(AT_INTERVAL/1000)}s`,
          outcome.skipped.map(x=>x.symbol+': '+x.reason).join(' | ') || 'No executable setup this cycle.');
      }
      return;
    }
    atStatusUI('scan','🔍 analysis-only · '+candidate.symbol+' '+candidate.signal+' '+(candidate.confidence||0)+'%','Sniper execution is OFF (monitoring only). Source: '+source+' · no order placed.');
    return;
  }catch(e){
    const msg=String(e&&e.message||e||'Signal scan unavailable');
    atFails++;
    atStatusUI('err','signal scan unavailable ('+atFails+')',msg.slice(0,140)+' · no entries were placed');
    if(atFails>=3){atFails=0;atCooldownUntil=Date.now()+60000;notify('Sniper scan paused','Three consecutive scan failures. Analysis will retry in one minute; no entry was placed.',{tag:'auto-scan',kind:'warn'});}
  }finally{ atBusy=false; }
}
async function autoEntry(sig,_allResults){
  if(typeof executeSupervisedSniperEntry!=='function'||!isSniperExecutionArmedNow()){
    throw new Error('Sniper execution is disarmed for this account; explicitly enable Arm Sniper Execution on a verified connected broker account first. No broker order was sent.');
  }
  return executeSupervisedSniperEntry(sig);
}


/* ---------- Cloud sync (Supabase) settings + online history ---------- */
{
  const esc = (x) => String(x == null ? '' : x).replace(/[<>&\"]/g, (c) => ({'<':'&lt;','>':'&gt;','&':'&amp;','\"':'&quot;'}[c]));
  const when = (t) => t ? new Date(t).toISOString().replace('T', ' ').slice(0, 16) : '—';
  const setMsg = (txt) => { const el = document.getElementById('cloudMsg'); if (el) el.textContent = txt; };
  const setPill = (txt, cls) => { const el = document.getElementById('cloudStatus'); if (el) { el.textContent = 'cloud · ' + txt; el.className = 'pill' + (cls ? ' ' + cls : ''); } };
  const value = (id) => document.getElementById(id)?.value || '';
  const setAuthButtons = () => {
    const signed = cloudAuthStatus().signedIn;
    const out = document.getElementById('cloudSignOut');
    if (out) out.style.display = signed ? '' : 'none';
    const si = document.getElementById('cloudSignIn'), su = document.getElementById('cloudSignUp');
    if (si) si.style.display = signed ? 'none' : '';
    if (su) su.style.display = signed ? 'none' : '';
  };
  const updateCloudState = () => {
    const cfg = cloudConfig(), auth = cloudAuthStatus();
    setAuthButtons();
    if (cfg && auth.signedIn) {
      setPill('signed in');
      setMsg('Signed in as ' + (auth.email || 'your Supabase user') + '. Select Save & test to verify secure history access.');
    } else if (cfg) {
      setPill('sign in');
      setMsg('Project saved on this device. Sign in with the same Supabase account on each device to sync.');
    } else {
      setPill('off');
      setMsg('Not connected — history stays on this device only.');
    }
  };
  const saveConfigFromForm = () => cloudSaveConfig(value('cloudUrl'), value('cloudKey'));
  const showVerifyResult = (result) => {
    if (result.ok) {
      setPill('connected');
      setMsg('Connected & verified — all four history tables are readable under your account RLS.');
      toast('Cloud sync', 'Supabase connected — your analysis history is online.', 'ok');
    } else if (result.reason === 'not_configured') {
      setPill('off'); setMsg('Enter the Project URL and publishable/anon key first.');
    } else if (result.reason === 'not_signed_in') {
      setPill('sign in'); setMsg('Project saved. Sign in or create a Supabase account before testing sync.');
    } else if (result.reason === 'session_expired') {
      setPill('sign in'); setMsg('Your cloud session expired. Sign in again; your saved history is unchanged.');
    } else if (result.reason === 'missing_tables') {
      const missing = (result.checks || []).filter(x => !x.ok).map(x => x.table);
      setPill('setup needed'); setMsg('Missing table(s): ' + missing.join(', ') + '. In Supabase SQL Editor, run migrations 0001_init.sql, 0002_signals.sql, then 0003_cloud_sync.sql; save & test again.');
    } else if (result.reason === 'auth_denied') {
      setPill('access denied'); setMsg('Supabase denied this account. Confirm the email, sign in to the intended project, and verify the migrations/RLS policies.');
    } else {
      setPill('error'); setMsg('Could not verify cloud tables. Check the Project URL, internet connection, Supabase status, and that the migrations completed.');
    }
  };

  const cfg0 = cloudConfig();
  if (cfg0) {
    const u = document.getElementById('cloudUrl'), k = document.getElementById('cloudKey');
    if (u) u.value = cfg0.url;
    if (k) k.value = cfg0.key;
  }
  updateCloudState();

  const cloudSignInBtn = document.getElementById('cloudSignIn');
  if (cloudSignInBtn) cloudSignInBtn.onclick = async () => {
    try {
      saveConfigFromForm();
      cloudSignInBtn.disabled = true; cloudSignInBtn.textContent = 'signing in…';
      const result = await cloudSignIn(value('cloudEmail'), value('cloudPassword'));
      const pass = document.getElementById('cloudPassword'); if (pass) pass.value = '';
      updateCloudState();
      toast('Cloud sync', 'Signed in. Save & test to verify the RLS tables.', 'ok');
      const v = await cloudVerifyTables();
      if (v.ok) showVerifyResult(v);
      else if (v.reason === 'missing_tables') showVerifyResult(v);
      else if (v.reason === 'auth_denied') showVerifyResult(v);
    } catch (e) {
      const pass = document.getElementById('cloudPassword'); if (pass) pass.value = '';
      setPill('sign-in failed'); setMsg(String(e.message || 'Sign-in failed. Check the email/password and Supabase Auth settings.').slice(0, 220));
      toast('Cloud sync', 'Sign-in failed; check the message below.', 'err');
    } finally { cloudSignInBtn.disabled = false; cloudSignInBtn.textContent = 'Sign in'; }
  };

  const cloudSignUpBtn = document.getElementById('cloudSignUp');
  if (cloudSignUpBtn) cloudSignUpBtn.onclick = async () => {
    try {
      saveConfigFromForm();
      cloudSignUpBtn.disabled = true; cloudSignUpBtn.textContent = 'creating…';
      const result = await cloudSignUp(value('cloudEmail'), value('cloudPassword'));
      const pass = document.getElementById('cloudPassword'); if (pass) pass.value = '';
      if (result.confirmationRequired) {
        setPill('confirm email');
        setMsg('Account created. Check your email for Supabase confirmation, then return and sign in on each device.');
        toast('Cloud sync', 'Confirm your email, then sign in.', 'ok');
      } else {
        updateCloudState();
        const v = await cloudVerifyTables();
        if (v.ok || v.reason === 'missing_tables' || v.reason === 'auth_denied') showVerifyResult(v);
        else setMsg('Account created and signed in. Select Save & test to verify tables.');
      }
    } catch (e) {
      const pass = document.getElementById('cloudPassword'); if (pass) pass.value = '';
      setPill('sign-up failed'); setMsg(String(e.message || 'Account creation failed. Check Supabase Auth settings.').slice(0, 220));
      toast('Cloud sync', 'Account creation failed; check the message below.', 'err');
    } finally { cloudSignUpBtn.disabled = false; cloudSignUpBtn.textContent = 'Create account'; }
  };

  const cloudSignOutBtn = document.getElementById('cloudSignOut');
  if (cloudSignOutBtn) cloudSignOutBtn.onclick = async () => {
    await cloudSignOut();
    updateCloudState();
    toast('Cloud sync', 'Signed out on this device. Cloud history remains in your project.');
  };

  const cloudSaveBtn = document.getElementById('cloudSave');
  if (cloudSaveBtn) cloudSaveBtn.onclick = async () => {
    try { saveConfigFromForm(); }
    catch (e) {
      setPill('error'); setMsg(String(e.message || e));
      toast('Cloud sync', String(e.message || e), 'err');
      return;
    }
    cloudSaveBtn.disabled = true; cloudSaveBtn.textContent = 'testing…';
    try { showVerifyResult(await cloudVerifyTables()); }
    finally { cloudSaveBtn.disabled = false; cloudSaveBtn.textContent = 'Save & test'; setAuthButtons(); }
  };

  const cloudClearBtn = document.getElementById('cloudClear');
  if (cloudClearBtn) cloudClearBtn.onclick = async () => {
    await cloudSignOut();
    cloudClearConfig();
    const u = document.getElementById('cloudUrl'), k = document.getElementById('cloudKey');
    if (u) u.value = ''; if (k) k.value = '';
    const p = document.getElementById('cloudPassword'); if (p) p.value = '';
    updateCloudState();
    toast('Cloud sync', 'Disconnected on this device. Cloud rows remain in Supabase.');
  };

}

/* ---------- PWA: service worker + install button ---------- */
/* --- Deriv contract settlement watcher: poll Deriv for each open binary
   contract; on expiry Deriv credits the payout (win) or not (loss). We book
   the settled trade into history exactly like a manual close, then sync the
   authoritative balance from Deriv (account list) so demo AND real balances
   always end up correct. --- */
let derivSyncBusy=false;
async function syncDerivContracts(){
  if(derivSyncBusy)return;
  const open=(state.positions||[]).filter(p=>p.broker==='deriv'&&p.contract_id&&!p.settled);
  if(!open.length)return;
  if(!state.broker||state.broker.type!=='deriv')return;
  derivSyncBusy=true;
  try{
    /* ---- account reconciliation: Deriv is the source of truth. Pull the
       account's full open-contract list so EVERY device shows EVERY open
       contract (fixes "3 on the computer vs 1 on the phone"). ---- */
    try{
      const pres=await api('/api/deriv/pat/portfolio',{method:'POST',body:{sid:state.broker.sid,accountId:state.broker.accountId},headers:{'x-aurum-user':state.user||'local'}});
      if(pres.ok){
        const pj=await pres.json().catch(()=>null);
        const rows=(pj&&pj.contracts)||[];
        const rev={}; for(const [k,v] of Object.entries(DERIV_CODE_MAP||{})) rev[v]=k;
        const known=new Set(open.map((p)=>p.contract_id));
        let added=0;
        for(const c of rows){
          if(known.has(Number(c.contract_id)))continue;
          const raw=c.symbol||'', sym=rev[raw]||raw||'DERIV';
          state.positions.push({ id:'x'+c.contract_id, sym, side:c.contract_type==='PUT'?'SELL':'BUY',
            amt:c.buy_price||0, entry:null, t:c.date_start?c.date_start*1000:Date.now(),
            broker:'deriv', contract_id:c.contract_id, payout:c.payout, buy_price:c.buy_price,
            settleAt:c.date_settlement?c.date_settlement*1000:(c.date_expiry?c.date_expiry*1000:null),
            external:true, flags:{} });
          added++;
        }
        if(added){ save(); renderNavCounts(); renderPortfolio(); toast('Account sync',added+' open contract(s) synced from your Deriv account — this device now shows every trade on the account.','ok'); }
      }
    }catch(e){ /* reconciliation is best-effort; the per-contract watcher below still runs */ }
    for(const p of state.positions.filter((x)=>x.broker==='deriv'&&x.contract_id&&!x.settled)){
      try{
        const res=await api('/api/deriv/pat/contract_status',{method:'POST',body:{sid:state.broker.sid,accountId:state.broker.accountId,contract_id:p.contract_id},headers:{'x-aurum-user':state.user||'local'}});
        if(!res.ok)continue;
        const j=await res.json().catch(()=>null);
        const c=j&&j.contract; if(!c)continue;
        if(c.is_expired&&c.is_sold){
        const profit=(c.profit!=null)?Number(c.profit):(c.payout!=null?(Number(c.payout)-Number(p.buy_price||p.amt)):-Number(p.buy_price||p.amt));
        p.settled=true;
        state.history.unshift({sym:p.sym,side:p.side,amt:p.amt,entry:p.entry,exit:c.exit_spot!=null?Number(c.exit_spot):null,
          pl:profit,t:Date.now(),broker:'deriv',at:!!(p.flags&&p.flags.at),contract:p.contract_id,result:profit>=0?'won':'lost'});
        histPersist(); guardRecheckAfterClose();
        state.positions=state.positions.filter(x=>x.id!==p.id);
        if(p.flags&&p.flags.at&&typeof atSession!=='undefined'&&atSession){
          if(profit>=0)atSession.consecLosses=0;
          else atSession.consecLosses=(atSession.consecLosses||0)+1;
          if(atSession.consecLosses>=3){
            atSession.consecLosses=0;
            if((atCfg().brakes)==='stop'){
              notify('Sniper stood down','3 sniper losses in a row. Auto-trade is disarmed — review the Sniper record and re-arm when ready.',{tag:'auto',kind:'warn'});
              disableAutoTrade('loss','3 losses in a row — stood down (loss guard)');
            }else{
              notify('3 sniper losses in a row','Still running per your runs-until-stopped setting — watch the Sniper record; the server-side caps remain.',{tag:'auto',kind:'warn'});
            }
          }
        }
        if(typeof renderAtRecord==='function')renderAtRecord();
        save(); renderNavCounts(); renderPortfolio(); updateKpis();
        toast(profit>=0?'Contract won 🎉':'Contract lost',p.sym+' '+p.side+' · P&L '+fmtMoney(profit,true)+(state.balance!=null?(' · balance '+fmtMoney(state.balance)):''),profit>=0?'ok':'err');
        pushWA((profit>=0?'✅ WON ':'❌ LOST ')+p.sym+' '+p.side+' · P&L '+fmtMoney(profit,true)+' · balance '+fmtMoney(state.balance));
        notify(profit>=0?'Contract won':'Contract lost',p.sym+' '+p.side+' settled · P&L '+fmtMoney(profit,true)+' · contract #'+p.contract_id+'.',{tag:'trade',kind:profit>=0?'ok':'err'});
        }else{
          /* still open: refresh Deriv's own live valuation + sellability + expiry */
          if(c.is_expired){ p.liveProfit=null; p.settling=true; }
          else if(c.profit!=null)p.liveProfit=Number(c.profit);
          const wasSellable=!!p.canSell;
          p.canSell=!!c.can_sell;
          if(p.canSell&&!wasSellable){
            notify('Early exit unlocked',p.sym+' can now be closed before expiry — the Close button on its row is live.'+(p.profitTarget?' Your +$'+p.profitTarget+' target stays armed and closes it automatically if reached.':''),{tag:'trade',kind:'ok'});
            renderPortfolio();
          }
          /* target already reached while Deriv-locked: keep the force close armed */
          if(p.targetHit&&!p.canSell)p.closeOnUnlock=true;
          /* FORCE CLOSE QUEUE: user asked to stop this trade — the instant Deriv
             unlocks resale, close it for real (every 5s check, no babysitting) */
          if(p.canSell&&p.closeOnUnlock&&!p.__selling){
            p.__selling=true;
            notify('Force close executing',p.sym+' resale just unlocked — closing now as you queued.',{tag:'trade',kind:'ok'});
            Promise.resolve(closeWithBroker(p,null,'force close (unlocked)')).finally(()=>{ p.__selling=false; try{save();}catch(e){} });
          }
          if(c.date_settlement)p.settleAt=c.date_settlement*1000;
          else if(c.date_expiry)p.settleAt=c.date_expiry*1000;
          const tgt=p.profitTarget||((p.flags&&p.flags.at)?p.target:null);
          if(tgt&&!p.targetHit&&p.liveProfit!=null&&p.liveProfit>=tgt){
            p.targetHit=true; save(); renderPortfolio();
            if(p.canSell){
              notify('🎯 Target hit — closing',p.sym+' +'+fmtMoney(p.liveProfit,true)+' — resale allowed, booking the profit now.',{tag:'trade',kind:'ok'});
              closeWithBroker(p,null,'target reached');
            }else{
              p.closeOnUnlock=true; save(); /* target reached while locked — close the instant Deriv unlocks */
              notify('Profit target reached',p.sym+' +'+fmtMoney(p.liveProfit,true)+' — Deriv locks this contract to expiry; the profit is already yours at settlement.',{tag:'trade',kind:'ok'});
              toast('🎯 +'+fmtMoney(p.liveProfit,true)+' on '+p.sym,'Target hit. Deriv does not allow resale on this one — it settles '+(p.settleAt?('in '+expiresFmt(Math.max(0,Math.round((p.settleAt-Date.now())/1000)))):'moments')+' and the profit books automatically.','ok');
            }
          }
        }
      }catch(e){ /* skip this one this round; retried next cycle */ }
    }
    if(document.querySelector('#view-portfolio.active,#view-portfolio:not(.hidden)'))renderPortfolio();
    updatePortfolioLive();
    /* authoritative balance refresh (covers wins/losses server-side) */
    if(state.broker&&state.broker.type==='deriv'&&state.broker.sid){
      patRefreshAccounts().then((accts)=>{
        state.broker.accounts=accts;
        const cur=accts.find(a=>a.account_id===state.broker.accountId)||accts[0];
        if(cur&&cur.balance!=null){ state.balance=Number(cur.balance); save(); updateKpis(); renderPortfolio(); renderPatAccounts(); updateSessionInfo(); }
      }).catch(()=>{});
    }
  }finally{ derivSyncBusy=false; }
}
/* MT5-style live P&L: while contracts are open, poll Deriv's own valuation every
   5s (still Deriv's real numbers — no interpolation); 20s when idle. */
let derivSyncT=null;
function scheduleDerivSync(){
  if(derivSyncT)clearTimeout(derivSyncT);
  const open=(state.positions||[]).filter((p)=>p.broker==='deriv'&&p.contract_id&&!p.settled).length;
  derivSyncT=setTimeout(()=>{ try{ syncDerivContracts(); }catch(e){} scheduleDerivSync(); }, open?5000:20000);
}
scheduleDerivSync();
renderAuthDaily(); renderOvDaily(); refreshBestPick();
setInterval(()=>{ try{ refreshBestPick(); }catch(e){} },BEST_PICK_EVERY_MS);

/* --- activity login: any real use of the app (click/key) quietly restores
   the Deriv session from this computer's remembered token if the server
   dropped it (restart/deploy) — you notice nothing while you work. --- */
let lastActHeal=0;
['click','keydown'].forEach((ev)=>document.addEventListener(ev,()=>{
  if(Date.now()-lastActHeal<60000)return;
  lastActHeal=Date.now();
  try{
    if(state.broker&&state.broker.type==='deriv')return;            /* healthy */
    const sess=store.get('session',null);
    if(!sess||sess.mode!=='deriv')return;                            /* not a deriv session */
    if(!patStore.get())return;                                       /* nothing remembered */
    patHeal().catch(()=>{});
  }catch(e){}
},{passive:true}));

/* --- stale-tab guard: every deploy restarts the server and mints a new
   boot id. If the running page sees a different id, it was loaded before
   the latest deploy — show a Reload banner (this is how old UI survived
   across deploys and kept hitting fixed bugs). --- */
(async function(){
  const showBanner=()=>{
    if($('#buildBanner'))return;
    const b=document.createElement('div');
    b.id='buildBanner';
    b.style.cssText='position:fixed;top:0;left:0;right:0;z-index:9999;background:#8a6d1a;color:#fff;padding:8px 14px;font-size:13px;display:flex;gap:10px;align-items:center;justify-content:center';
    b.innerHTML='<span>The server was just updated — this page is running the previous version.</span>';
    const btn=document.createElement('button');
    btn.className='btn primary sm'; btn.textContent='Reload now';
    btn.onclick=()=>location.reload();
    b.appendChild(btn);
    document.body.appendChild(b);
  };
  const check=async()=>{
    try{
      const r=await api('/api/health'); if(!r||!r.ok)return;
      const j=await r.json().catch(()=>null); if(!j||!j.build)return;
      const prev=(()=>{try{return sessionStorage.getItem('aurum_build')}catch(e){return null}})();
      if(prev&&prev!==j.build)showBanner();
      try{sessionStorage.setItem('aurum_build',j.build)}catch(e){}
    }catch(e){}
  };
  check(); setInterval(check,60000);
})();
/* The app works without the offline shell, so a failed registration is not
   fatal — but it is reported on the console instead of being swallowed. */
registerServiceWorker();
/* Release detection + delivery diagnostics (src/buildinfo.js): compares the
   build id stamped in this page with /build.json, offers NEW VERSION
   AVAILABLE, refreshes only when it is safe, and fills Settings · Build &
   delivery with this release's facts. */
{
  initBuildUpdateWatch();
  /* While automatic updates are on and healthy there is nothing for the user to do, so the notice stays away. */
  initUpstreamReleaseNotice({automatic:async()=>{
    const r=await api('/api/system/updates',{timeoutMs:8000}); if(!r.ok)return false;
    const u=await r.json(), s=u&&u.settings||{}, last=u&&u.state&&u.state.lastInstall;
    return u.available===true&&s.autoCheck===true&&s.autoDownload===true&&s.autoInstall===true&&!(last&&['ROLLED_BACK','ROLLBACK_NEEDS_ATTENTION','INSTALL_FAILED'].includes(last.status));
  }});
  const refill = (forceUpstream = false) => fillDiagnostics({ bridgeStatus: () => bridge.bridgeStatus(), forceUpstream });
  refill(false);
  try {
    const settingsBtn = document.querySelector('.nav-item[data-view="settings"]');
    if (settingsBtn) settingsBtn.addEventListener('click', () => setTimeout(() => refill(false), 150));
    const checkBtn = document.getElementById('diagCheckUpdateBtn');
    if (checkBtn) checkBtn.addEventListener('click', () => {
      const u = document.getElementById('diagUpstream');
      if (u) u.textContent = 'Checking GitHub main…';
      refill(true);
    });
  } catch (_e) { /* diagnostics stay as of load if the nav hook is missing */ }
}
{
  let deferred = null;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e;
    const b = document.getElementById('installBtn');
    if (b) b.classList.remove('hidden');
  });
  window.addEventListener('appinstalled', () => {
    deferred = null;
    const b = document.getElementById('installBtn');
    if (b) b.classList.add('hidden');
  });
  const btn = document.getElementById('installBtn');
  if (btn) btn.onclick = async () => {
    if (!deferred) return;
    deferred.prompt();
    try { await deferred.userChoice; } catch {}
    deferred = null;
    btn.classList.add('hidden');
  };
}

/* ---------- restore session ---------- */
applyTheme();
let workspaceSessionRestoreStarted=false;
function restoreWorkspaceSession(){
  if(workspaceSessionRestoreStarted)return;
  workspaceSessionRestoreStarted=true;
  const s=store.get('session',null);
  if(!s)return;
  if(s.mode==='deriv'){
    if(!BROKER_SCOPE.derivConnectivity)return; // Preserve saved data, never restore broker authority.
    const pat=patStore.get(), appId=patStore.getAppId();
    if(!pat||!appId){ store.del('session'); return; }
    const restore=async()=>{
      try{
        if(s.brokerMode==='pat_browser'||s.brokerMode==='cloud_readonly'||await isCloudflareHostedApp()){
          await connectDeriv(appId,pat);
        }else{
          const sess=await patConnect(appId,pat);
          state.broker={type:'deriv',mode:'pat_server',sid:sess.sid,accountId:sess.primary.account_id,appId,account:sess.primary,observedAt:Date.now(),accounts:sess.accounts,limits:sess.limits,environment:sess.environment};
          state.balance=sess.primary.balance!=null?Number(sess.primary.balance):null;
          state.connections.deriv=true; save(); renderPatAccounts();
        }
        sessLog.add('restored','Auto-reconnected from this browser tab');
        resumeAutoTrade();
        showApp(s.name||'Deriv','deriv');
      }catch(e){
        store.del('session');
        sessLog.add('expired','Deriv session could not be restored — reconnect needed');
        showApp('Live','live');
        toast('Deriv reconnect needed',String(e.message||'The saved PAT session could not be restored. Reconnect from the Connect screen.'),'err');
      }
    };
    void restore();
    return;
  }
  if(s.mode==='mt5'){
    const restoreMt5=async()=>{
      if(await isCloudflareHostedApp()){
        store.del('session'); clearMt5Session();
        showApp('Live','live');
        toast('Exness stays local','Cloudflare staging does not read saved Exness credentials or contact the PC bridge. Open the local app at http://127.0.0.1:8788/app.','warn');
        return;
      }
      store.del('session');clearMt5Session();
      const tab=$('#authTabMt5');if(tab)tab.click();
      authShowError('Reconnect Exness explicitly. MT5 passwords are not saved across refresh.','Choose DEMO or REAL, enter the password and give the 4-minute authorization again.');
    };
    void restoreMt5();
    return;
  }
  const restoredName=(s.mode==='hfm'||s.name==='HFM')?'Live':(s.name||'Live');
  showApp(restoredName,'live');
}
queueMicrotask(restoreWorkspaceSession);

/* ---------- kill switch (master §16): Settings toggle ---------- */
{
  const btn=$('#killSwitchBtn'), stEl=$('#killSwitchState');
  if(btn){
    const paint=(on)=>{ if(!stEl)return; stEl.textContent=on?'ON — all new orders blocked':'off'; stEl.style.color=on?'var(--red,#e5484d)':'var(--muted,#8b93a7)'; };
    const refresh=async()=>{ try{ const r=await (await api('/api/ctl/killswitch')).json(); paint(!!r.enabled); }catch(_e){ if(stEl)stEl.textContent='?'; } };
    refresh();
    btn.onclick=async()=>{
      try{
        const r=await toggleApiStop({api,bridge,browserPaused:()=>sniperExecConfig.emergencyHalted,
          confirm:()=>askConfirm('Release emergency STOP?','Confirm you inspected broker positions, pending orders and execution history. Releasing STOP does not arm trading.','Release Stop'),
          diagnosticsKey:()=>prompt('If configured, enter the diagnostics key (AURUM_DIAG_KEY). Leave empty if none is configured:')});
        if(r===null)return;
        if(r&&r.ok===false||r?.error){ toast('Kill switch',r.detail||r.error||'refused','err'); }
        else toast('Kill switch',r.enabled?'ALL new orders are now blocked server-side (closing positions stays allowed).':'STOP released. Trading is not armed.','ok');
        if(typeof r?.enabled==='boolean')paint(r.enabled);
        if(r?.ok===true&&r.enabled===true){applyBrowserEmergencyStop();void bridge.emergencyStopBridge().catch(()=>{});}
        if(r?.ok===true&&r.enabled===false){const bridgeStop=await Promise.resolve().then(()=>bridge.supervisorCommand('status')).then(s=>s?.stop_latched!==false).catch(()=>true);if(!bridgeStop){sniperExecConfig.emergencyHalted=false;saveSniperExecConfig();syncSniperUiControls();}}
      }catch(e){ toast('Kill switch','Request failed: '+String(e.message||e),'err'); }
    };
  }
}

/* ---------- position sizer + trade planner (master §11) ---------- */
async function freshManualMt5Quote(sym) {
  const clock=()=>typeof performance!=='undefined' ? performance.now() : Date.now();
  for(let attempt=0;attempt<2;attempt++){
    const started=clock();
    const result=await bridge.quoteBridge([sym.replace('/','')]);
    const check=inspectMt5Quote(result,{symbol:sym,nowMs:Date.now(),roundTripMs:clock()-started});
    if(check.ok)return check.quote;
    if(!check.retryable||attempt===1)throw new Error(check.reason);
    // One read-only retry handles the first tick arriving just after symbol selection. Never retry an order.
    await new Promise(resolve=>setTimeout(resolve,250));
  }
}

async function reviewManualMt5Minimum() {
  const ident={...getActiveBrokerIdentity()},sym=state.chart?.sym,side=state.side;
  if(ident.broker!=='mt5'||!ident.connected||!ident.authKey){toast('Connect MT5','Connect and verify the MT5 account first.','warn');return;}
  const kind=$('#orderTypeSelect')?.value||'MARKET';
  const entry=Number($('#orderEntryPrice')?.value);
  const button=$('#reviewMt5MinSizeBtn');if(button)button.disabled=true;
  try {
    const quote=await freshManualMt5Quote(sym);
    if(kind!=='MARKET'&&!(Number.isFinite(entry)&&entry>0))throw new Error('Enter a valid pending trigger price first.');
    const size=checkMt5OrderSize({quote:kind==='MARKET'?quote:{...quote,bid:entry,ask:entry},side,usdSize:1,lotSize:Number(quote.volume_min)});
    if(!size.ok)throw new Error(size.reason);
    const stillCurrent=()=>state.broker?.type==='mt5'&&state.chart?.sym===sym&&state.side===side
      &&getActiveBrokerIdentity().authKey===ident.authKey&&getActiveBrokerIdentity().connected
      &&($('#orderTypeSelect')?.value||'MARKET')===kind
      &&(kind==='MARKET'||Number($('#orderEntryPrice')?.value)===entry);
    if(!stillCurrent())throw new Error('Account or ticket changed. Review the new selection again.');
    const confirmed=await askConfirm('Review broker minimum — '+sym,
      String(ident.environment||'').toUpperCase()+' account '+String(ident.accountId||'')+'\n'
      +quote.symbol+' · '+(kind==='MARKET'?side:kind)+' · minimum '+size.minLots+' lots · volume step '+quote.volume_step+'\n'
      +'Approximate exposure: $'+size.minNotional.toFixed(2)+' notional. This is NOT required margin, maximum loss, or a profit target.\n\n'
      +'Selecting this replaces the ticket lot size with '+size.minLots+' lots; the USD notional input is overridden by explicit lots. 1-click will be switched OFF. This only fills the ticket; it does not place an order or arm Sniper.\n\n'
      +(kind==='MARKET'?'Review the next broker preview for actual margin and stop risk. ':'Review the pending ticket before pressing Place, which submits the pending order. Margin is not estimated here. ')+'If you intended to limit loss or funding to $1, do not assume the minimum lot meets that budget. Cancel if this exposure is not acceptable.',
      'Set '+size.minLots+' lots — no order');
    if(!confirmed)return;
    if(!stillCurrent())throw new Error('Account or ticket changed during review. Size was not applied.');
    const lots=$('#orderLots');if(!lots)throw new Error('Lot-size control unavailable.');
    lots.value=String(size.minLots);
    lots.min=String(size.minLots);lots.step=String(quote.volume_step);lots.max=String(quote.volume_max);
    const strict=$('#strictMinLotChk');if(strict)strict.checked=true;
    state.settings.oneClick=false;save();syncOneClickUI();
    renderSizePlan();refreshTicketSupervisorBanner();
    toast('Ticket size selected',size.minLots+' lots for '+sym+'. No order sent. Review SL/TP, exposure and the ticket before placing an order.','warn');
  } catch(e) { toast('Minimum size not selected',String(e.message||e),'warn'); }
  finally { if(button)button.disabled=false; }
}

function renderManualMt5SizingHelp() {
  const hint=$('#mt5TicketSizingHelp'),button=$('#reviewMt5MinSizeBtn');
  const isMt5=state.broker?.type==='mt5';
  if(button)button.classList.toggle('hidden',!isMt5);
  if(!hint)return;
  if(!isMt5){hint.textContent='Deriv uses the USD stake; MT5 lots do not apply.';return;}
  const spec=state.cfdSpec,age=Date.now()-Number(spec?.quoteAt);
  if(!spec||spec.sym!==state.chart?.sym||!Number.isFinite(age)||age < -5000||age > 60000){hint.textContent='MT5: lots override USD. Broker limits apply; review the minimum if needed.';return;}
  const kind=$('#orderTypeSelect')?.value||'MARKET',entry=Number($('#orderEntryPrice')?.value);
  const quote={symbol:spec.brokerSymbol,bid:spec.bid,ask:spec.ask,contract_size:spec.contractSize,volume_min:spec.volumeMin,volume_max:spec.volumeMax,volume_step:spec.volumeStep};
  if(kind!=='MARKET'&&entry>0)quote.bid=quote.ask=entry;
  const raw=$('#orderLots')?.value?.trim()||'';
  const result=checkMt5OrderSize({quote,side:state.side,usdSize:Number($('#orderAmount')?.value),lotSize:raw===''?null:Number(raw)});
  hint.textContent=result.ok
    ? `${result.lots} lots ≈ $${result.notional.toFixed(2)} exposure — not margin or maximum loss. ${raw?'Lots override USD.':'Sized from USD.'}`
    : result.minLots ? `Broker minimum: ${result.minLots} lots ≈ $${result.minNotional.toFixed(2)} exposure. Adjust lots or review the minimum; size is never raised automatically.` : result.reason;
}

async function sizePlanSpecs(){
  /* All CFD specs and the sizing entry quote must come from this MT5 terminal.
     Do not derive broker volume steps or substitute the app's Deriv price. */
  const I=bySym[state.chart&&state.chart.sym];
  if(!I||state.broker?.type!=='mt5')return null;
  const now=Date.now(),cached=state.cfdSpec;
  const freshQuote=(spec)=>spec&&spec.sym===I.s&&Number.isFinite(spec.quoteAt)
    &&now-spec.quoteAt>=-5000&&now-spec.quoteAt<=60000;
  if(cached&&cached.sym===I.s&&now-cached.at<30000&&freshQuote(cached)
     &&cached.volumeMin>0&&cached.volumeStep>0&&cached.volumeMax>=cached.volumeMin&&cached.contractSize>0)return cached;
  try{
    const q=await bridge.quoteBridge([I.s.replace('/','')]);
    const r=q&&q.quotes&&q.quotes[0];
    const quoteAt=Number(r?.time)*1000;
    if(state.broker?.type!=='mt5'||state.chart.sym!==I.s)return null;
    if(r&&Number.isFinite(quoteAt)&&now-quoteAt>=-5000&&now-quoteAt<=60000
       &&Number.isFinite(Number(r.bid))&&Number(r.bid)>0
       &&Number.isFinite(Number(r.ask))&&Number(r.ask)>0
       &&Number.isFinite(Number(r.volume_min))&&Number(r.volume_min)>0
       &&Number.isFinite(Number(r.volume_max))&&Number(r.volume_max)>=Number(r.volume_min)
       &&Number.isFinite(Number(r.volume_step))&&Number(r.volume_step)>0
       &&Number.isFinite(Number(r.contract_size))&&Number(r.contract_size)>0){
      state.cfdSpec={sym:I.s,at:now,quoteAt,volumeMin:Number(r.volume_min),
        volumeStep:Number(r.volume_step),volumeMax:Number(r.volume_max),
        contractSize:Number(r.contract_size),currencyBase:r.currency_base||null,
        currencyProfit:r.currency_profit||null,ask:Number(r.ask),bid:Number(r.bid),brokerSymbol:r.symbol||null,
        point:r.point!=null?Number(r.point):null,tickSize:r.tick_size!=null?Number(r.tick_size):null,
        tickValue:r.tick_value!=null?Number(r.tick_value):null,
        stopsLevel:r.trade_stops_level!=null?Number(r.trade_stops_level):null,
        digits:r.digits!=null?Number(r.digits):null,category:r.category||null,
        specSource:r.spec_source||null,specAt:r.spec_at!=null?Number(r.spec_at):null};
      return state.cfdSpec;
    }
  }catch(_e){}
  return freshQuote(cached)&&cached.sym===I.s?cached:null;
}
function refreshMt5SizePlan(){
  if(state.broker?.type!=='mt5')return;
  void sizePlanSpecs().then(()=>renderSizePlan()).catch(()=>renderSizePlan());
}
function renderSizePlan(){
  renderManualMt5SizingHelp();
  const el=document.getElementById('sizePlanBody'); if(!el)return;
  const I=bySym[state.chart&&state.chart.sym];
  const amt=parseFloat(($('#orderAmount')||{}).value), sl=parseFloat(($('#orderSL')||{}).value), tp=parseFloat(($('#orderTP')||{}).value);
  const requestedRiskPct=Number(($('#riskRange')||{}).value)||2;
  const acct=state.broker&&state.broker.account||{};
  const isMt5=state.broker?.type==='mt5';
  const riskPct=isMt5?Math.min(requestedRiskPct,0.5):requestedRiskPct;
  const spec=state.cfdSpec&&state.cfdSpec.sym===(I&&I.s)?state.cfdSpec:null;
  const quoteAge=spec&&Number.isFinite(spec.quoteAt)?Date.now()-spec.quoteAt:Infinity;
  const freshBrokerEntry=spec&&quoteAge>=-5000&&quoteAge<=60000
    ?(state.side==='SELL'?spec.bid:spec.ask):null;
  // Exness CFD risk sizing must use the terminal-reported equity; never substitute balance.
  const reportedEquity=isMt5&&acct.equity!=null&&Number.isFinite(Number(acct.equity))?Number(acct.equity):null;
  const equity=isMt5?reportedEquity:state.balance, equityCurrency=acct.currency||'USD';
  const fixedRisk=!isMt5;
  const plan=planPosition(fixedRisk
    ? {venue:'fixed',stake:isNaN(amt)?null:amt,currency:'USD',equity,riskPct}
    : {
        venue:'cfd',equity,equityCurrency,orderCurrency:'USD',
        conversionRate:(equityCurrency==='USD')?1:Number(($('#convRate')||{}).value)||null,
        riskPct,entry:freshBrokerEntry,
        sl:isNaN(sl)?null:sl,tp1:isNaN(tp)?null:tp,side:state.side||'BUY',
        contractSize:spec&&spec.contractSize>0?spec.contractSize:null,
        volumeMin:spec&&spec.volumeMin>0?spec.volumeMin:null,
        volumeStep:spec&&spec.volumeStep>0?spec.volumeStep:null,
        volumeMax:spec&&spec.volumeMax>=spec.volumeMin?spec.volumeMax:null,
        leverage:acct.leverage?Number(acct.leverage):null,
        /* Parity with bridge/mt5_bridge.py: stop loss is buffered ×1.25 before its
           0.5%-of-equity cap, and the notional intent cap is max(amount×1.5, equity×10)
           with the broker minimum lot exempt. */
        riskBuffer:isMt5?1.25:1,
        maxNotional:(isMt5&&Number.isFinite(equity)&&equity>0)?Math.max((isNaN(amt)?0:amt)*1.5,equity*10):null
      });
  const cur=plan.currency||'USD';
  let h='';
  const row=(k,v)=>'<div class="row between wrap" style="gap:8px"><span class="faint">'+k+'</span><b class="mono">'+v+'</b></div>';
  const CATEGORY_LABEL={forex:'Forex CFD',metals:'Metal CFD (commodity)',energies:'Energy CFD (commodity)',commodities:'Commodity CFD',indices:'Index CFD',crypto:'Crypto CFD',stocks:'Stock CFD',etfs:'ETF CFD',bonds:'Bond CFD',other:'CFD (broker path unclassified)'};
  if(isMt5){
    const equityText=reportedEquity==null?'unavailable — refresh/reconnect Exness':reportedEquity.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})+' '+escHtml(equityCurrency);
    const lev=Number(acct.leverage);
    const leverageText=acct.leverage!=null&&Number.isFinite(lev)&&lev>0?'1:'+lev.toLocaleString('en-US',{maximumFractionDigits:2}):'unknown — margin not estimated';
    h+=row('MT5 equity (latest broker snapshot)',equityText);
    h+=row('MT5 leverage',leverageText);
    h+=row('Balance / free margin',(acct.balance!=null&&Number.isFinite(Number(acct.balance))?Number(acct.balance).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}):'—')+' / '+(acct.margin_free!=null&&Number.isFinite(Number(acct.margin_free))?Number(acct.margin_free).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}):'—')+' '+escHtml(equityCurrency));
    const env=acct.environment;
    h+=row('Account type (MT5-verified)',env==='demo'?'DEMO — MT5 trade mode verified':env==='real'?'REAL — MT5 trade mode verified':'UNVERIFIED — simulated eligibility blocked until MT5 verifies the mode');
    const catLabel=spec&&spec.category?(CATEGORY_LABEL[spec.category]||spec.category):'UNKNOWN — broker metadata not available';
    h+=row('Instrument',escHtml(I?(I.n||I.s):'—')+' · Exness MT5 · '+escHtml(String(catLabel)));
    h+=row('Broker specification source',spec?escHtml(spec.specSource||'local MT5 terminal')+' · tick '+new Date(spec.quoteAt).toLocaleTimeString()+' · age '+Math.max(0,Math.round(quoteAge/1000))+'s':'UNKNOWN — no fresh broker quote (≤60s required); simulated eligibility blocked');
    h+=row('Broker contract / volume specs',spec?escHtml(String(spec.contractSize))+' contract · '+escHtml(String(spec.volumeMin))+'–'+escHtml(String(spec.volumeMax))+' lots · step '+escHtml(String(spec.volumeStep)):'waiting for fresh MT5 quote/specs');
    if(spec){
      h+=row('Minimum volume',escHtml(String(spec.volumeMin))+' lots'+(Number.isFinite(plan.minNotional)?' ≈ '+fmtMoney(plan.minNotional)+' notional':''));
      const tickBits=[];
      if(Number.isFinite(spec.tickSize))tickBits.push('tick size '+spec.tickSize);
      if(Number.isFinite(spec.tickValue))tickBits.push('tick value ≈ '+fmtMoney(spec.tickValue));
      if(Number.isFinite(spec.point))tickBits.push('point '+spec.point);
      if(Number.isFinite(spec.stopsLevel))tickBits.push('stop level '+spec.stopsLevel+' pts');
      h+=row('Tick / stop specs',tickBits.length?tickBits.join(' · '):'not reported by broker');
      if(Number.isFinite(freshBrokerEntry))h+=row('Size-plan entry (live '+(state.side==='SELL'?'bid':'ask')+')',fmtPx(freshBrokerEntry,I&&I.d||2)+(Number.isFinite(spec.quoteAt)?' @ '+new Date(spec.quoteAt).toLocaleTimeString():''));
      if(Number.isFinite(equity)&&equity>0)h+=row('Exposure limit (broker minimum lot exempt)',fmtMoney(Math.max((isNaN(amt)?0:amt)*1.5,equity*10))+' — max(amount×1.5, 10× equity); the broker minimum lot is always allowed');
    }
  }
  if(plan.status==='INCOMPLETE'){
    h+='<div style="color:var(--amber)">INCOMPLETE — '+escHtml(plan.reason)+'</div>';
    if(isMt5&&!spec)h+='<div style="color:var(--red,#e5484d);margin-top:4px">UNKNOWN — broker specification/quote is missing or stale; simulated eligibility stays blocked until a fresh MT5 quote arrives. No contract values are substituted or cached.</div>';
    if(equityCurrency!=='USD'&&!Number(($('#convRate')||{}).value)){
      h+='<div class="row" style="margin-top:8px"><span>'+escHtml(equityCurrency)+'→USD rate (you supply — never fetched or assumed):</span><input class="input mono" id="convRate" type="number" step="any" style="width:110px" placeholder="e.g. 129"></div>';
      const cr=document.getElementById('convRate'); if(cr)cr.addEventListener('input',()=>{ state.settings.usdConvRate=Number(cr.value)||null; save(); renderSizePlan(); });
      if(state.settings.usdConvRate&&cr)cr.value=state.settings.usdConvRate;
    }
  }else if(plan.status==='BLOCKED'){
    h+='<div style="color:var(--red,#e5484d)">BLOCKED — '+escHtml(plan.reason)+'</div>';
    if(plan.minNotional)h+=row('Broker minimum exposure','≈ '+fmtMoney(plan.minNotional));
    if(plan.expectedLoss&&plan.status==='BLOCKED'&&plan.lots===0)h+=row('Min-lot risk at this stop',fmtMoney(plan.expectedLoss));
    if(plan.minNotional&&isMt5&&Number(acct.leverage)>0){
      const convRate=Number(plan.inputs&&plan.inputs.conversionRate)||1;
      h+=row('Estimated margin at minimum size','≈ '+fmtMoney(plan.minNotional/convRate/Number(acct.leverage))+' (leverage 1:'+Number(acct.leverage)+')');
    }
    if(Number.isFinite(plan.riskBudget))h+=row('Risk budget ('+escHtml(String(riskPct))+'% of equity)',fmtMoney(plan.riskBudget));
    if(Number.isFinite(plan.riskBudgetBuffered)&&isMt5)h+=row('Risk budget after bridge buffer (×1.25)',fmtMoney(plan.riskBudgetBuffered));
    if(Number.isFinite(plan.riskBudgetAccount)&&equityCurrency!=='USD')h+=row('Risk budget (account ccy)',fmtMoney(plan.riskBudgetAccount)+' '+escHtml(equityCurrency));
  }else{
    if(plan.lots!=null)h+=row('Valid size (rounded DOWN to broker step)','<b>'+plan.lots+' lots</b>');
    h+=row('Risk budget ('+escHtml(String(riskPct))+'% of equity)',fmtMoney(plan.riskBudget||0));
    if(Number.isFinite(plan.riskBudgetBuffered)&&isMt5)h+=row('Risk budget after bridge buffer (×1.25)',fmtMoney(plan.riskBudgetBuffered));
    if(Number.isFinite(plan.riskBudgetAccount)&&equityCurrency!=='USD')h+=row('Risk budget (account ccy)',fmtMoney(plan.riskBudgetAccount)+' '+escHtml(equityCurrency));
    h+=row('Expected loss at SL (max estimate)',fmtMoney(plan.expectedLoss||0)+(plan.currency!=='USD'?' '+escHtml(plan.currency):''));
    if(plan.notional!=null)h+=row('Notional exposure','≈ '+fmtMoney(plan.notional));
    if(plan.rr!=null)h+=row('Reward-to-risk (TP1)',plan.rr.toFixed(2)+'×');
    if(plan.marginEstimate!=null)h+=row('Estimated margin'+(plan.leverage?' @1:'+plan.leverage:''),'≈ '+fmtMoney(plan.marginEstimate));
    else h+=row('Estimated margin','— (leverage unknown, not assumed)');
    if(plan.tiers&&plan.lots!=null){
      h+='<div class="row" style="gap:6px;margin-top:8px;flex-wrap:wrap">';
      for(const t of ['SMALL','MEDIUM','FULL']){
        const v=plan.tiers[t];
        h+='<button type="button" class="chip size-tier" data-tier="'+t+'" '+(v==null?'disabled':'')+'>'+t+(v!=null?' '+v+'L':' (below min)')+'</button>';
      }
      h+='</div><div class="faint" style="margin-top:4px">Tiers only shrink — they never exceed the risk cap.</div>';
    }
    $$('#sizePlan .size-tier').forEach(b=>b.onclick=()=>{
      const v=plan.tiers[b.dataset.tier]; if(v==null)return;
      const spec=state.cfdSpec; const px=isMt5?freshBrokerEntry:((I&&I.p)||0);
      if(spec&&px>0){ const usd=v*spec.contractSize*px; const amtEl=$('#orderAmount'); if(amtEl){ amtEl.value=Math.round(usd); toast('Sizer','Amount set to ≈'+fmtMoney(usd)+' ('+v+' lots at '+fmtPx(px,I&&I.d||2)+')','ok'); } }
    });
  }
  h+='<details class="faint" style="margin-top:8px"><summary style="cursor:pointer">Formula + assumptions</summary><div style="margin-top:6px">'+escHtml(plan.formula||'')+'</div>'+(plan.warnings||[]).map(w=>'<div>• '+escHtml(w)+'</div>').join('')+'</details>';
  el.innerHTML=h;
}
{ const wire=['orderAmount','orderSL','orderTP','orderTP2'];
  wire.forEach(id=>{ const el=document.getElementById(id); if(el)el.addEventListener('input',()=>renderSizePlan()); });
  const rr2=document.getElementById('riskRange'); if(rr2)rr2.addEventListener('input',()=>renderSizePlan());
  /* specs arrive from the broker quote (never assumed) — fetch, then render */
  renderSizePlan();
  sizePlanSpecs().then(()=>renderSizePlan()).catch(()=>{});
}


/* ============================================================================
 * SHELRICKTECH INSTITUTIONAL TERMINAL CONTROLLER (Sections 3–20)
 * Account Top Bar · Notification Centre · TradingView Command Centre ·
 * 7-TF Confluence · AI Trade Supervisor · Automated Sniper & Dynamic Net-Profit
 * Target Auto-Closure · Open Positions · Pending Orders · Trade History ·
 * AI Market Intelligence · Backtesting Lab · Security & Audit Trail
 * ============================================================================ */

const sniperRuntime = createSniperRuntime();
let mt5DemoDailyLossOverrideKey = null; // Session-only, never persisted or inherited by another account.
let profitTargetWatcherBusy = false;
const profitTargetCloseAttempts = new Set();
const SNIPER_CFG_STORAGE_KEY = 'aurum_sniper_v2';
const AUDIT_STORAGE_KEY = 'aurum_audit_trail_v2';

function loadSniperExecConfig() {
  try {
    const raw = localStorage.getItem(SNIPER_CFG_STORAGE_KEY);
    return normalizeSniperConfig({...raw ? JSON.parse(raw) : {},execEnabled:false,autoProfitCloseEnabled:false,authorizedKey:''});
  } catch {
    return normalizeSniperConfig({});
  }
}
let sniperExecConfig = loadSniperExecConfig();
let mt5PendingOrdersCache = [];
let mt5DealsHistoryCache = [];
const activeSignalEnvelopes = {};
let lastMtfConfluenceBySym = {};

try {
  const savedAudit = JSON.parse(localStorage.getItem(AUDIT_STORAGE_KEY) || '[]');
  if (Array.isArray(savedAudit)) {
    savedAudit.slice(0, 150).reverse().forEach((e) => sniperRuntime.auditEvents.unshift(e));
  }
} catch {}

function recordPlatformAudit(category, action, detail = {}) {
  const actor = state.user || 'local-operator';
  const entry = sniperRuntime.recordAudit(category, action, detail, actor);
  try {
    localStorage.setItem(AUDIT_STORAGE_KEY, JSON.stringify(sniperRuntime.auditEvents.slice(0, 200)));
  } catch {}
  if (state.view === 'security') renderSecurityAuditView();
  return entry;
}

function saveSniperExecConfig() {
  try { localStorage.setItem(SNIPER_CFG_STORAGE_KEY, JSON.stringify(sniperExecConfig)); } catch {}
}

function getActiveBrokerIdentity() {
  if(state.readOnlyIdentityPending)return {connected:false,broker:null,brokerLabel:"Identity pending",accountId:null,environment:null,authKey:null};
  if (state.broker?.type === 'mt5' && state.broker.account) {
    const acct = state.broker.account;
    const env = acct.environment === 'demo' ? 'demo' : acct.environment === 'real' ? 'real' : null;
    if (!env || isCloudflareReadonlyMode() || !verifiedMt5Account(acct,bridge.bridgeStatus().status,state.mt5SnapshotFailed))
      return { connected: false, broker: null, accountId: null, environment: null, authKey: null };
    const id = typeof acct.account==='string' && /^•+[A-Za-z0-9]{1,4}$/.test(acct.account)
      ? acct.account : typeof acct.login==='number'||typeof acct.login==='string' ? '••••'+String(acct.login).slice(-4) : 'MASKED';
    const money=v=>typeof v==='number'&&Number.isFinite(v)&&typeof acct.currency==='string'&&/^[A-Z]{3}$/.test(acct.currency)?v:null;
    return {
      connected: true,
      broker: 'mt5',
      brokerLabel: 'EXNESS MT5',
      accountId: id,
      environment: env,
      currency: typeof acct.currency==='string'&&/^[A-Z]{3}$/.test(acct.currency)?acct.currency:null,
      balance: money(acct.balance),
      equity: money(acct.equity),
      freeMargin: money(acct.margin_free),
      marginLevel: typeof acct.margin_level==='number'&&Number.isFinite(acct.margin_level)?acct.margin_level:null,
      dailyRealizedPl: money(acct.daily_realized_pl),
      syncTsSec: acct.ts || 0,
      authKey: typeof acct.journal_account_key==='string'&&acct.journal_account_key?buildAccountAuthKey('mt5',acct.journal_account_key,env):null,
    };
  }
  if (state.broker?.type === 'deriv') {
    const b = state.broker, acct = b.account || {};
    const snapshot = derivSnapshotIdentity(acct, {environment:b.environment, observedAtMs:b.observedAt});
    return {...snapshot, broker:'deriv', brokerLabel:'DERIV · READ-ONLY',
      authKey: snapshot.connected ? buildAccountAuthKey('deriv', String(acct.loginid ?? acct.account_id), snapshot.environment) : null};
  }
  const dh = state.derivHealth;
  if (dh?.authorized === true) {
    const snapshot = derivSnapshotIdentity(dh, {environment:typeof dh.demo === 'boolean' ? dh.demo ? 'demo' : 'real' : null,
      observedAtMs:typeof dh.ts === 'number' ? dh.ts * 1000 : null});
    return {...snapshot, broker:'deriv', brokerLabel:'DERIV PROXY · READ-ONLY',
      authKey:snapshot.connected ? buildAccountAuthKey('deriv',String(dh.loginid),snapshot.environment) : null};
  }
  return { connected: false, broker: null, brokerLabel: 'Disconnected', accountId: null, environment: null, authKey: null };
}

function demoDailyLossOverrideActive(ident = getActiveBrokerIdentity()) {
  return ident.connected === true && ident.broker === 'mt5' && ident.environment === 'demo'
    && Boolean(ident.authKey) && mt5DemoDailyLossOverrideKey === ident.authKey;
}
function paintDemoDailyLossOverride() {
  const ident=getActiveBrokerIdentity();
  const eligible=ident.connected && ident.broker==='mt5' && ident.environment==='demo';
  if(!eligible || mt5DemoDailyLossOverrideKey!==ident.authKey)mt5DemoDailyLossOverrideKey=null;
  $$('[data-demo-loss-override]').forEach(input=>{
    input.checked=demoDailyLossOverrideActive(ident);
    input.disabled=!eligible;
    input.closest('label')?.classList.toggle('hidden',!eligible);
  });
}
async function changeDemoDailyLossOverride(event) {
  const input=event.target,ident={...getActiveBrokerIdentity()};
  const wantOn=input.checked;
  input.checked=false;
  if(!wantOn){mt5DemoDailyLossOverrideKey=null;paintDemoDailyLossOverride();return;}
  if(!ident.connected || ident.broker!=='mt5' || ident.environment!=='demo' || !ident.authKey){paintDemoDailyLossOverride();return;}
  const confirmed=await askConfirm('DEMO testing override',
    'This legacy DEMO preference cannot bypass the protected 1% daily-loss cap on account '+ident.accountId+'. Other bridge protections remain mandatory. It does not place an order or arm Sniper. Resets on reload/account change.',
    'Enable DEMO override');
  const current=getActiveBrokerIdentity();
  if(confirmed && current.connected && current.broker==='mt5' && current.environment==='demo' && current.authKey===ident.authKey){
    mt5DemoDailyLossOverrideKey=ident.authKey;
    recordPlatformAudit('DEMO_RISK_OVERRIDE','BRIDGE_DAILY_LOSS_BYPASS',{account:ident.accountId,environment:'demo'});
  }
  paintDemoDailyLossOverride();
}

function automationSnapshotCheck() {
  return checkAutomationSnapshot({ ...getActiveBrokerIdentity(), snapshotAt: state.mt5LastSnapshotAt,
    snapshotFailed: state.mt5SnapshotFailed, positions: state.mt5LivePositions });
}
function paintSniperRuntimeStatus() {
  const check = automationSnapshotCheck();
  const paused = (sniperExecConfig.execEnabled || sniperExecConfig.autoProfitCloseEnabled) && !check.ok;
  const el = $('#sniperRuntimeStatus');
  if (el) el.textContent = sniperExecConfig.emergencyHalted ? 'STOPPED · Emergency STOP active; owner recovery required.' : paused ? 'AUTOMATION PAUSED: ' + check.reason : sniperRuntimeStatus;
  const badge = $('#sniperSupBadge');
  if (sniperExecConfig.emergencyHalted) { if(badge){badge.className='badge sell';badge.textContent='HALTED';} return; }
  if (!paused && badge && badge.textContent === 'PAUSED · BROKER DATA') { badge.className = 'badge gray'; badge.textContent = 'DATA RECOVERED · WAITING FOR SCAN'; }
  if (paused && badge) { badge.className = 'badge wait'; badge.textContent = 'PAUSED · BROKER DATA'; }
}

function isSniperExecutionArmedNow() {
  if(AUTOMATION_REPAIR_LOCK)return false;
  if (isCloudflareReadonlyMode() || sniperExecConfig.emergencyHalted || !sniperExecConfig.execEnabled) return false;
  const ident = getActiveBrokerIdentity();
  if (!ident.connected || !ident.authKey) return false;
  return sniperExecConfig.authorizedKey === ident.authKey;
}

/* Owner report 20 Dec 2026: the pill said only "Broker: Disconnected". It now says why, and a session that is
   still alive but between reads (MT5 terminal reconnecting, slow read) shows as re-verifying, not disconnected. */
function brokerDisconnectReason(){
  const st=bridge.bridgeStatus();
  if(state.readOnlyIdentityPending)return {text:'Broker: verifying identity…',hint:'Waiting for the broker to confirm the account.',reconnecting:true};
  if(isCloudflareReadonlyMode())return {text:'Broker: not available on the hosted page',hint:'Exness MT5 connects only in the PC app at http://127.0.0.1:8788/app.',reconnecting:false};
  if(state.broker?.type==='mt5'&&st.status==='connected'&&st.account){
    const env=st.account.environment==='real'?'REAL':st.account.environment==='demo'?'DEMO':'';
    const code=String(state.mt5SnapshotError||'');
    const terminal=/MT5_TERMINAL_RECONNECTING|TERMINAL/i.test(code);
    return {text:'Broker: Exness '+env+' · re-verifying…',reconnecting:true,
      hint:terminal?'The MT5 terminal is reconnecting to Exness. Orders stay blocked until a fresh read confirms the same account; no password needed.'
        :'Waiting for a fresh account read from the bridge. Orders stay blocked until it confirms the same account; no password needed.'};
  }
  if(st.status==='connecting')return {text:'Broker: connecting…',hint:'Signing in to Exness MT5.',reconnecting:true};
  if(state.connections?.mt5||store.get('session')?.mode==='mt5')return {text:'Broker: Disconnected — sign in again',hint:'The Exness session ended (bridge restarted, PC slept, account changed or signed out). Open Connections and sign in to Exness again.',reconnecting:false};
  return {text:'Broker: Disconnected — not signed in',hint:'Open Connections and sign in to your Exness account.',reconnecting:false};
}

/* ---------- 1. Permanently Visible Live Account Status Top Bar (Section 3) ---------- */
function updateAccountTopBar() {
  paintSystemStatus($('#sharedSystemStatus'),systemStatus({buildId:pageBuildId(),
    hosted:isCloudflareReadonlyMode(),transport:bridge.bridgeStatus().status,
    account:state.readOnlyIdentityPending?null:state.broker?.type==='mt5'?state.broker.account:null,
    snapshotFailed:state.mt5SnapshotFailed,permissions:mt5PermissionReport,
    permissionFailed:mt5PermissionRefreshFailed,market:feed.feedStatus(),lastTickAt:feed.lastTickAt(),
    browserPaused:sniperExecConfig.emergencyHalted,
    emergencyStopped:state.broker?.type==='mt5'?state.broker.account?.emergency_stopped:null
  }));
  paintDemoDailyLossOverride();
  const ident = getActiveBrokerIdentity();
  const dot = $('#topBarBrokerDot');
  const txt = $('#topBarBrokerText');
  const modeBadge = $('#topBarModeBadge');
  const balEl = $('#topBarBalance');
  const eqEl = $('#topBarEquity');
  const fmEl = $('#topBarFreeMargin');
  const mlEl = $('#topBarMarginLevel');
  const opEl = $('#topBarOpenPl');
  const dpEl = $('#topBarDailyPl');
  const cntEl = $('#topBarCounts');
  const syncEl = $('#topBarSyncTs');
  const sniperBadge = $('#topBarSniperBadge');

  const mt5List = Array.isArray(state.mt5LivePositions) ? state.mt5LivePositions : [];
  const appOpenList = Array.isArray(state.positions) ? state.positions : [];
  const openCount = ident.broker === 'mt5' ? mt5List.length : appOpenList.length;
  const pendCount = ident.broker === 'mt5' ? mt5PendingOrdersCache.length : 0;

  // Sidebar open/pending badges
  const openNavBadge = $('#navOpenPosBadge');
  if (openNavBadge) { openNavBadge.textContent = String(openCount); openNavBadge.style.display = openCount > 0 ? '' : 'none'; }
  const pendNavBadge = $('#navPendingBadge');
  if (pendNavBadge) { pendNavBadge.textContent = String(pendCount); pendNavBadge.style.display = pendCount > 0 ? '' : 'none'; }

  if (!ident.connected) {
    // Pause Sniper safely on broker disconnect (never force-close open positions)
    if (sniperExecConfig.execEnabled) {
      sniperExecConfig.execEnabled = false;
      saveSniperExecConfig();
      recordPlatformAudit('SNIPER_SAFETY_PAUSE', 'BROKER_DISCONNECTED', { note: 'Broker disconnected; Sniper paused safely without closing open positions.' });
      syncSniperUiControls();
    }
    const why = brokerDisconnectReason();
    if (dot) dot.className = why.reconnecting ? 'dot warn' : 'dot off';
    if (txt) { txt.textContent = why.text; txt.title = why.hint; }
    if (modeBadge) { modeBadge.className = 'badge gray'; modeBadge.textContent = 'NO ACCOUNT'; }
    if (balEl) balEl.textContent = '—';
    if (eqEl) eqEl.textContent = '—';
    if (fmEl) fmEl.textContent = '—';
    if (mlEl) mlEl.textContent = '—';
    if (opEl) { opEl.textContent = '—'; opEl.className = 'v'; }
    if (dpEl) { dpEl.textContent = '—'; dpEl.className = 'v'; }
    if (cntEl) cntEl.textContent = '— / —';
    if (syncEl) syncEl.textContent = 'Sync: Disconnected · no sample balance shown';
  } else {
    const syncAgeSec = ident.syncTsSec ? Math.max(0, Math.floor(Date.now() / 1000) - ident.syncTsSec) : null;
    const isStale = syncAgeSec===null || syncAgeSec > 45;
    if (dot) dot.className = isStale ? 'dot warn' : 'dot live';
    if (txt) txt.textContent = `${ident.brokerLabel} · ${ident.accountId}`;
    if (modeBadge) {
      modeBadge.className = ident.environment === 'real' ? 'badge sell' : 'badge buy';
      modeBadge.textContent = ident.environment.toUpperCase();
    }
    const ccy = ident.currency || 'USD';
    if (balEl) balEl.textContent = Number.isFinite(ident.balance) ? fmtAcctMoney(ident.balance, ccy) : '—';

    let floatingNet = 0;
    if (ident.broker === 'mt5') {
      floatingNet = mt5List.reduce((s, p) => s + Number(p.net_profit ?? p.profit ?? 0), 0);
    } else {
      floatingNet = appOpenList.reduce((s, p) => s + Number(typeof posPnl === 'function' ? (posPnl(p) || 0) : 0), 0);
    }
    const eqVal = Number.isFinite(ident.equity) ? ident.equity : (Number.isFinite(ident.balance) ? ident.balance + floatingNet : NaN);
    if (eqEl) eqEl.textContent = Number.isFinite(eqVal) ? fmtAcctMoney(eqVal, ccy) : '—';
    if (fmEl) fmEl.textContent = Number.isFinite(ident.freeMargin) ? fmtAcctMoney(ident.freeMargin, ccy) : '—';
    if (mlEl) mlEl.textContent = Number.isFinite(ident.marginLevel) && ident.marginLevel > 0 ? `${ident.marginLevel.toFixed(1)}%` : '—';
    if (opEl) {
      opEl.textContent = openCount > 0 ? fmtAcctMoney(floatingNet, ccy, true) : '$0.00';
      opEl.className = 'v ' + (floatingNet > 0 ? 'up' : floatingNet < 0 ? 'down' : '');
    }
    if (dpEl) {
      const dpl = ident.dailyRealizedPl;
      dpEl.textContent = Number.isFinite(dpl) ? fmtAcctMoney(dpl, ccy, true) : '—';
      dpEl.className = 'v ' + (dpl > 0 ? 'up' : dpl < 0 ? 'down' : '');
    }
    if (cntEl) cntEl.textContent = `${openCount} / ${pendCount}`;
    if (syncEl) {
      const iso = ident.syncTsSec ? new Date(ident.syncTsSec * 1000).toISOString().slice(11, 19) : null;
      syncEl.textContent = iso===null ? 'Sync: UNKNOWN — no broker timestamp' : isStale ? `STALE (${syncAgeSec}s ago · ${iso} UTC)` : `Synced ${iso} UTC`;
    }
    // Verify account lock if Sniper was armed for a different account
    if (sniperExecConfig.execEnabled && sniperExecConfig.authorizedKey !== ident.authKey) {
      sniperExecConfig.execEnabled = false;
      saveSniperExecConfig();
      recordPlatformAudit('SNIPER_SAFETY_PAUSE', 'ACCOUNT_CHANGED', { previous: sniperExecConfig.authorizedKey, current: ident.authKey });
      toast('Sniper disarmed safely', 'Active broker account changed — re-authorize Sniper explicitly for this account if desired.', 'warn');
      syncSniperUiControls();
    }
  }

  if (sniperBadge) {
    const armed = isSniperExecutionArmedNow();
    const profitOn = sniperExecConfig.autoProfitCloseEnabled;
    if (sniperExecConfig.emergencyHalted) {
      sniperBadge.className = 'badge sell';
      sniperBadge.textContent = 'EMERGENCY HALTED';
    } else if (exnessDemoAuto?.snapshot().armed) {
      sniperBadge.className = 'badge buy';
      sniperBadge.textContent = 'SNIPER ON · EXNESS DEMO ONLY';
    } else if ((armed || profitOn) && !automationSnapshotCheck().ok) {
      sniperBadge.className = 'badge wait';
      sniperBadge.textContent = 'AUTOMATION PAUSED · BROKER DATA';
    } else if (armed && profitOn) {
      sniperBadge.className = 'badge buy';
      sniperBadge.textContent = `SNIPER ON · +$${Number(sniperExecConfig.netProfitTargetUsd).toFixed(2)} NET`;
    } else if (armed) {
      sniperBadge.className = 'badge buy';
      sniperBadge.textContent = 'SNIPER ARMED';
    } else if (profitOn) {
      sniperBadge.className = 'badge gold';
      sniperBadge.textContent = `AUTO-CLOSE +$${Number(sniperExecConfig.netProfitTargetUsd).toFixed(2)} NET`;
    } else {
      sniperBadge.className = 'badge gray';
      sniperBadge.textContent = 'SNIPER OFF';
    }
  }
}

/* ---------- 2. Signal Notification Centre UI (Section 9) ---------- */
function renderNotificationDrawer() {
  const badge = $('#notifBadge');
  const unread = unreadNotificationCount();
  if (badge) {
    badge.textContent = unread > 99 ? '99+' : String(unread);
    badge.classList.toggle('hidden', unread === 0);
  }
  const listEl = $('#notifDrawerList');
  if (!listEl) return;
  const items = listNotifications({
    query: $('#notifSearch')?.value || '',
    includeArchived: $('#notifIncludeArchived')?.checked !== false,
    status: $('#notifFilterStatus')?.value || 'ALL',
    broker: $('#notifFilterBroker')?.value || 'ALL',
    unreadOnly: Boolean($('#notifUnreadOnlyChk')?.checked),
  });
  if (!items.length) {
    listEl.innerHTML = '<div class="empty"><b>No matching notifications</b>Adjust filters or wait for new setups and trade updates.</div>';
    return;
  }
  listEl.innerHTML = items.map((n) => {
    const cls = n.direction === 'BUY' ? 'buy' : n.direction === 'SELL' ? 'sell' : n.status === 'INVALIDATED' ? 'sell' : 'neutral';
    const stamp = value => typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= 8.64e15 ? new Date(value).toISOString().replace('T',' ').replace('Z',' UTC') : 'UNKNOWN';
    const ts = stamp(n.createdAtMs);
    const remaining = n.status === 'ACTIVE' && n.expiresAtMs ? Math.max(0, Math.ceil((n.expiresAtMs - Date.now()) / 1000)) + 's' : n.status;
    const ref = value => typeof value === 'number' && Number.isFinite(value) ? String(value) : 'UNKNOWN';
    return `<div class="notif-card ${n.read ? '' : 'unread'}" data-ntf-id="${escHtml(n.id)}" data-ntf-sym="${escHtml(n.symbol || '')}">
      <div class="row between wrap" style="gap:6px">
        <b>${escHtml(n.title)}</b>
        <span class="badge ${cls}">${escHtml(n.status)}</span>
      </div>
      <div class="muted tiny" style="margin-top:4px;line-height:1.45">${escHtml(n.body)}</div>
      ${n.signalType === 'ENTRY_SIGNAL' ? '<div class="tiny faint">Sniper candidate when current and account-compatible · fresh analysis and all safety checks required; not an order.</div>' : ''}
      <div class="tiny faint">${escHtml(n.direction)} · Generated ${escHtml(stamp(n.generatedAtMs))} · Delivered ${escHtml(ts)} · Window ${escHtml(remaining)}</div>
      <div class="tiny faint">Entry ${escHtml(ref(n.entry))} · SL ${escHtml(ref(n.stopLoss))} · TP ${escHtml(ref(n.takeProfit))} · Confidence ${escHtml(ref(n.confidence))} · Strength ${escHtml(ref(n.strength))}</div>
      <div class="tiny faint">${escHtml(n.source || 'Source unknown')} · Expires ${escHtml(stamp(n.expiresAtMs))}${n.archivedAtMs ? ' · ARCHIVED' : ''}</div>
      <details class="tiny faint"><summary>Recorded lifecycle events</summary>${(Array.isArray(n.events) ? n.events : []).map(e => '<div>' + escHtml(stamp(e.atMs)) + ' · ' + escHtml(e.type) + ' · ' + escHtml(e.reason || '') + '</div>').join('')}</details>
      <div class="row between wrap tiny faint mono" style="margin-top:6px">
        <span>${escHtml([n.symbol, n.timeframe, n.strength != null ? n.strength + '/100' : '', n.broker !== 'ALL' ? n.broker : ''].filter(Boolean).join(' · ') || 'System')}</span>
        <span>${ts}</span>
      </div>
    </div>`;
  }).join('');
}

function initNotificationCentreUi() {
  const drawer = $('#notifDrawer');
  $('#notifBellBtn')?.addEventListener('click', () => {
    drawer?.classList.toggle('open');
    renderNotificationDrawer();
  });
  $('#notifCloseBtn')?.addEventListener('click', () => drawer?.classList.remove('open'));
  $('#notifMarkAllBtn')?.addEventListener('click', () => { markAllNotificationsRead(); renderNotificationDrawer(); });
  $('#notifClearBtn')?.addEventListener('click', () => { clearResolvedNotifications(); renderNotificationDrawer(); });
  $('#notifSearch')?.addEventListener('input', renderNotificationDrawer);
  const countdownTimer = setInterval(() => { if (drawer?.classList.contains('open')) renderNotificationDrawer(); }, 1000);
  window.addEventListener('pagehide', () => clearInterval(countdownTimer), {once:true});
  ['#notifFilterStatus', '#notifFilterBroker', '#notifUnreadOnlyChk', '#notifIncludeArchived'].forEach((sel) => {
    $(sel)?.addEventListener('change', renderNotificationDrawer);
  });
  /* Quick chime toggle: persisted preference honored by playSignalChime on every
     dispatch path; history recording is unaffected. */
  const chimeQuick = $('#notifSoundQuickChk');
  if (chimeQuick) {
    chimeQuick.checked = chimeQuickEnabled();
    chimeQuick.addEventListener('change', () => {
      try { localStorage.setItem(CHIME_QUICK_KEY, chimeQuick.checked ? '1' : '0'); } catch {}
    });
  }
  $('#notifDrawerList')?.addEventListener('click', (ev) => {
    const card = ev.target.closest('[data-ntf-id]');
    if (!card) return;
    markNotificationRead(card.dataset.ntfId);
    const sym = card.dataset.ntfSym;
    if (sym && bySym[sym]) {
      setChartSymbol(sym);
      drawer?.classList.remove('open');
      goto('trade');
    } else {
      renderNotificationDrawer();
    }
  });
  subscribeNotifications(() => renderNotificationDrawer());
  renderNotificationDrawer();
}

/* ---------- 3. TradingView Command Centre (Section 10): the Chart Desk (src/chartdesk) ----------
   Own canvas charting on the app's verified candle paths (the one history path, historyCandles, and the
   MT5 bridge's history). Read-only: no order path. The third-party widget stays available only as a
   display-only "reference" pane, and as the fallback below if the desk cannot start. */
const CHART_DESK_TV_INTERVAL={M1:'1',M3:'3',M5:'5',M15:'15',M30:'30',H1:'60',H2:'120',H3:'180',H4:'240',H6:'360',H8:'480',H12:'720',D1:'D',W1:'W',MN1:'M'};
function chartDeskMt5Ready(){ return !isCloudflareReadonlyMode()&&bridge.bridgeStatus().status==='CONNECTED'&&state.broker?.type==='mt5'&&!state.readOnlyIdentityPending; }
function chartDeskWatchlist(){
  if(!watchCentre)return null; /* the Watchlist service's own list, read when that module is running in this page */
  try{
    const snap=watchCentre.store().getSnapshot();
    return {name:String(snap.list.name||''),symbols:snap.list.symbols.slice(0,60),rows:snap.rows.map(r=>({display:r.display,last:r.last,change:r.change,market:String(r.market||''),quoteSource:r.quoteSource}))};
  }catch(_e){ return null; }
}
function chartDeskAlerts(){
  if(!sniperAlerts)return null;
  try{ return sniperAlerts.store().getSnapshot().alerts; }catch(_e){ return null; }
}
function chartDeskReference(el,sym,tf){
  const mapped=tv.tvSymbol(sym)?sym:null;
  if(!mapped){ el.textContent='No reference chart mapping for '+String(sym).slice(0,20)+'.'; return; }
  tv.mountCommandTvLayout(el,{symbol:mapped,interval:CHART_DESK_TV_INTERVAL[tf]||'60',layout:'single'});
}
function ensureChartDesk(){
  if(chartDesk)return chartDesk;
  const root=document.getElementById('chartDeskRoot');
  if(!root)return null;
  let storage=null; try{ storage=window.localStorage; }catch(_e){ storage=null; }
  try{
    chartDesk=mountChartDesk(root,{
      catalogue:INSTR,
      app:(sym,granularity,count)=>historyCandles(sym,granularity,count,{acrossClosures:true}),
      mt5:(symbol,tf,count)=>bridge.bridgeHistory(symbol,tf,count),
      mt5Ready:chartDeskMt5Ready,
      quote:sym=>{ const q=commandQuote(sym); return {price:q.price,at:q.at}; },
      feed:()=>({status:String(feed.feedStatus()||'idle'),lastTickAt:Number(feed.lastTickAt())||0}),
      watchlist:chartDeskWatchlist,
      alerts:chartDeskAlerts,
      calendar:()=>{ if(!state.calAt&&!calendarPending)void loadCalendar(false); return {entries:calendarEntries(),source:String(state.calSource||''),error:String(state.calError||'')}; },
      storage,
      visible:()=>state.view==='tv'&&!document.hidden,
      now:()=>Date.now(),
      setInterval:(fn,ms)=>setInterval(fn,ms), clearInterval:id=>clearInterval(id),
      setTimeout:(fn,ms)=>setTimeout(fn,ms), clearTimeout:id=>clearTimeout(id),
      nav:(target,symbol)=>{
        const sym=symbol&&bySym[symbol]?symbol:null;
        if(target==='trade'){ if(sym)setChartSymbol(sym); goto('trade'); return; }
        if(target==='signals'){ goto('signals'); if(sym)initSignalAnalyzer()?.select(sym); return; }
        if(target==='sniper'){ goto('sniper'); return; }
        if(target==='news'){ goto('news'); return; }
        if(target==='watch'){ goto('watch'); return; }
      },
      referenceMount:chartDeskReference
    });
    window.addEventListener('pagehide',()=>{chartDesk?.dispose();chartDesk=null;},{once:true});
  }catch(e){
    chartDesk=null;
    const note=document.createElement('div'); note.className='empty'; note.setAttribute('role','alert');
    note.innerHTML='<b>Chart Desk failed to start</b>'+escHtml(String(e&&e.message||e).slice(0,160))+' The display-only reference chart is shown instead.';
    root.appendChild(note);
    const fb=document.getElementById('tvCommandMount'); if(fb){ fb.hidden=false; tv.mountCommandTvLayout(fb,{symbol:'XAU/USD',interval:'15',layout:'single'}); }
  }
  return chartDesk;
}
/* Deep links from other modules ("chart" buttons): open the market on the Chart Desk. */
function openChartDesk(sym){
  const d=ensureChartDesk();
  if(!d||!sym||!d.setSymbol(sym))return false;
  goto('tv');
  return true;
}

/* ---------- 4. Pre-Order Direction Validation & AI Trade Supervisor Banner (Sections 7 & 19) ---------- */
function getOrStampEnvelopeForSymbol(sym) {
  const scan = state.mktScan?.[sym];
  if (!scan || scan.error) return null;
  const I = bySym[sym];
  const observed=Number(scan.generatedAtMs||scan.ts);
  if(!Number.isFinite(observed)||observed<=0)return null;
  const issuedAt=observed<1e11?observed*1000:observed;
  const scanIdentity=JSON.stringify([scan.signal,scan.entry,scan.stop_loss,scan.tp1,scan.source,issuedAt]);
  const prev = activeSignalEnvelopes[sym];
  if (prev && prev.scanIdentity===scanIdentity) {
    return prev;
  }
  if (prev && (prev.signal === 'BUY' || prev.signal === 'SELL') && scan.signal !== prev.signal) {
    updateNotificationStatusBySignal(sym, prev.signal, 'INVALIDATED', `Direction changed to ${scan.signal}`);
  }
  const env = stampSignalEnvelope({
    symbol: sym,
    scanIdentity,generatedAtMs:issuedAt,expiresAtMs:issuedAt+300000,source:scan.source,fallback:scan.fallback===true,
    strategyVersion:String(scan.model||"closed-mtf-v1"),
    signal: scan.signal,
    confidence: scan.confidence,
    entry: scan.entry,
    stop_loss: scan.stop_loss,
    tp1: scan.tp1,
    tp2: scan.tp2,
  }, {
    bid: I?.bid ?? I?.p ?? null,
    ask: I?.ask ?? I?.p ?? null,
    timeframe: '5m',
  });
  activeSignalEnvelopes[sym] = env;
  return env;
}

async function preValidateManualTicketDirection(sym, intendedSide) {
  // This validates analytical references only. The independent release guard
  // continues to deny every broker mutation for DEMO and REAL.
  const original=selectedSignalLease;
  const denied=reason=>({ok:false,reason});
  if(!original)return denied('No linked analytical signal. Refresh and select a complete reference.');
  const current=()=>selectedSignalLease===original&&!revokedSignalLeases.has(original.id)
    &&signalLeaseState(original,{symbol:sym,intendedSide}).valid;
  if(!current())return denied('Linked signal is expired, revoked or does not match the selected direction.');
  let freshList;
  try{freshList=await scanSignalsPreferred([sym]);}
  catch(_){revokedSignalLeases.add(original.id);return denied('Provider re-check failed; linked reference invalidated.');}
  if(!current())return denied('Linked reference changed while checking.');
  const fresh=Array.isArray(freshList)?freshList.find(r=>r?.symbol===sym):null;
  if(!fresh||fresh.error||fresh.signal!==original.direction){
    revokedSignalLeases.add(original.id);
    if(fresh)state.mktScan[sym]=fresh;
    return denied('Linked signal is unavailable, WAIT or direction-reversed. Select a new reference.');
  }
  // A re-check never renews the original lease or overwrites its confidence.
  const rawTime=fresh.generatedAtMs??fresh.ts??fresh.updatedAt;
  const numericTime=typeof rawTime==='number'?rawTime:typeof rawTime==='string'&&rawTime.trim()!==''
    ? (/^\d+(\.\d+)?$/.test(rawTime)?Number(rawTime):Date.parse(rawTime)):NaN;
  const observedAt=numericTime<1e11?numericTime*1000:numericTime;
  const checkedAt=Date.now();
  if(!Number.isFinite(observedAt)||observedAt<=0||observedAt>checkedAt||observedAt<original.generatedAtMs||checkedAt-observedAt>300000){
    revokedSignalLeases.add(original.id);return denied('Provider re-check has missing, stale, future or regressed time evidence.');
  }
  const values=[fresh.entry,fresh.stop_loss,fresh.tp1];
  const ordered=original.direction==='BUY'?fresh.stop_loss<fresh.entry&&fresh.entry<fresh.tp1:fresh.tp1<fresh.entry&&fresh.entry<fresh.stop_loss;
  const source=String(fresh.data_source||fresh.source||'');
  if(!values.every(v=>typeof v==='number'&&Number.isFinite(v)&&v>0)||!ordered||source!==original.source||fresh.model==='technical-daily'||['INCOMPLETE','CONTEXT_ONLY'].includes(fresh.analysis_status)){
    revokedSignalLeases.add(original.id);return denied('Signal plan or provenance changed.');
  }
  state.mktScan[sym]=fresh;
  getOrStampEnvelopeForSymbol(sym);
  return {ok:true,executionAuthorized:false,signalId:original.id};
}

const sniperPeakEquityByAccount = new Map();
function getActiveCalendarList() {
  const timed = typeof calendarEntries === 'function' ? calendarEntries() : null;
  if (Array.isArray(timed) && timed.length) return timed;
  if (Array.isArray(state.calWeek) && state.calWeek.length) return state.calWeek;
  if (Array.isArray(state.calEvents) && state.calEvents.length) return state.calEvents;
  if (Array.isArray(state.calendar) && state.calendar.length) return state.calendar;
  return [];
}
function estimateContractSize(rawSym) {
  const s = String(rawSym || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (s.startsWith('XAU')) return 100;
  if (s.startsWith('XAG')) return 5000;
  if (s.includes('OIL') || s.startsWith('WTI')) return 1000;
  if (s.startsWith('BTC') || s.startsWith('ETH') || /^(US30|NAS100|US500|GER40|UK100|JP225)/.test(s)) return 1;
  if (s.length === 6) return 100000;
  return 1;
}
function computeAccountDrawdownAndExposure(ident, sym, lotSize, usdSize, refPx) {
  const key = ident?.authKey || 'default';
  const curBal = Number(ident?.balance);
  const curEq = Number(ident?.equity ?? ident?.balance);
  let peak = sniperPeakEquityByAccount.get(key) || 0;
  if (Number.isFinite(curBal) && curBal > peak) peak = curBal;
  if (Number.isFinite(curEq) && curEq > peak) peak = curEq;
  if (peak > 0) sniperPeakEquityByAccount.set(key, peak);
  const currentDrawdownPct = peak > 0 && Number.isFinite(curEq)
    ? Math.max(0, ((peak - curEq) / peak) * 100)
    : 0;

  let totalOpenExposureUsd = 0;
  if (ident?.broker === 'mt5') {
    for (const p of state.mt5LivePositions || []) {
      const vol = Number(p.volume || 0);
      const px = Number(p.current_price || p.price || 0);
      const cSize = Number(p.contract_size) || estimateContractSize(p.symbol);
      totalOpenExposureUsd += vol > 0 && px > 0 ? vol * cSize * px : 0;
    }
  } else {
    for (const p of state.positions || []) {
      totalOpenExposureUsd += Math.max(0, Number(p.amt ?? p.buy_price ?? 0) || 0);
    }
  }

  let effectiveRequestedUsd = Math.max(0, Number(usdSize) || 0);
  if (ident?.broker === 'mt5' && Number.isFinite(lotSize) && lotSize > 0) {
    const px = Number(refPx) || Number(bySym[sym]?.p) || 0;
    if (px > 0) effectiveRequestedUsd = lotSize * estimateContractSize(sym) * px;
  }
  return { currentDrawdownPct, totalOpenExposureUsd, effectiveRequestedUsd };
}

function refreshTicketSupervisorBanner() {
  const banner = $('#ticketSupervisorBanner');
  const badge = $('#ticketSupVerdict');
  const txt = $('#ticketSupText');
  const cdEl = $('#ticketSignalCountdown');
  if (!banner || !badge || !txt) return;

  const sym = state.chart?.sym || 'XAU/USD';
  const I = bySym[sym];
  const ident = getActiveBrokerIdentity();
  const env = getOrStampEnvelopeForSymbol(sym);
  const mktOpen = I ? marketStatus(I).open : null;
  const reqUsd = parseFloat($('#orderAmount')?.value || '10') || 10;
  const reqLots = parseFloat($('#orderLots')?.value || '') || null;
  const strictMin = Boolean($('#strictMinLotChk')?.checked);
  const { currentDrawdownPct, totalOpenExposureUsd, effectiveRequestedUsd } =
    computeAccountDrawdownAndExposure(ident, sym, reqLots, reqUsd, I?.ask ?? I?.bid ?? I?.p);

  const newsWin = checkHighImpactNewsWindow(getActiveCalendarList(), sym, {
    beforeMin: sniperExecConfig.newsWindowBeforeMin,
    afterMin: sniperExecConfig.newsWindowAfterMin,
  });

  const sup = evaluateTradeSupervisor({
    intendedSide: state.side,
    symbol: sym,
    signalEnvelope: env,
    latestRecalculatedSignal: state.mktScan?.[sym]?.signal || null,
    brokerConnected: ident.connected,
    activeBroker: ident.broker,
    activeAccountId: ident.accountId,
    activeEnvironment: ident.environment,
    marketOpen: mktOpen,
    liveBid: I?.bid ?? I?.p ?? null,
    liveAsk: I?.ask ?? I?.p ?? null,
    quoteTsMs: I?.tickAt || null,
    freeMargin: ident.freeMargin,
    requestedLots: reqLots,
    requestedUsd: effectiveRequestedUsd,
    strictMinVolume: strictMin,
    openPositionsCount: ident.broker === 'mt5' ? (state.mt5LivePositions?.length ?? null) : (state.positions?.length ?? null),
    maxConcurrentPositions: 1,
    dailyRealizedPl: ident.dailyRealizedPl,
    maxDailyLossUsd: typeof lossGuardLimit === 'function' ? lossGuardLimit() : 0,
    currentDrawdownPct,
    totalOpenExposureUsd,
    newsEvidenceTrusted: false, // no authenticated, fresh calendar-clearance contract yet
    highImpactNewsActive: newsWin.active,
    highImpactEventTitle: newsWin.title,
    requireSignalValidation: false,
  });

  banner.className = 'supervisor-banner ' + (sup.verdict === 'APPROVED' ? 'approved' : sup.verdict === 'REJECTED' ? 'rejected' : 'wait');
  badge.className = 'badge ' + (sup.verdict === 'APPROVED' ? 'buy' : sup.verdict === 'REJECTED' ? 'sell' : 'wait');
  badge.textContent = sup.verdict;
  txt.textContent = sup.reasons[0] || '';

  if (cdEl) {
    if (env) {
      const v = getSignalValidityState(env, {
        liveBid: I?.bid ?? I?.p ?? null,
        liveAsk: I?.ask ?? I?.p ?? null,
        latestSignal: state.mktScan?.[sym]?.signal || env.signal,
      });
      cdEl.textContent = `Active signal (${env.signal} #v${env.versionId}): ${v.countdownText} — ${v.reason}`;
    } else {
      cdEl.textContent = `Signal validity: No active ${sym} scan cached yet (manual execution still checks live quote & limits).`;
    }
  }
}

function initManualTicketEnhancements() {
  $('#reviewMt5MinSizeBtn')?.addEventListener('click', reviewManualMt5Minimum);
  const typeSel = $('#orderTypeSelect');
  const pendField = $('#pendingEntryField');
  typeSel?.addEventListener('change', () => {
    const val = typeSel.value;
    const isPend = val !== 'MARKET';
    pendField?.classList.toggle('hidden', !isPend);
    renderSizePlan();
    if (isPend) {
      state.side=val.startsWith('BUY')?'BUY':'SELL';
      syncSide();renderSizePlan();
      const btn = $('#placeOrderBtn');
      if (btn) btn.textContent = `Place ${val.replace('_', ' ')} order`;
    } else {
      const btn = $('#placeOrderBtn');
      if (btn) btn.textContent = `Place ${state.side} order`;
    }
  });
  ['#orderAmount', '#orderLots', '#orderEntryPrice', '#orderSlippage', '#strictMinLotChk'].forEach((s) => {
    $(s)?.addEventListener('input', () => {refreshTicketSupervisorBanner();renderSizePlan();});
    $(s)?.addEventListener('change', () => {refreshTicketSupervisorBanner();renderSizePlan();});
  });
}

/* ---------- 5. 7-Timeframe Confluence Engine UI (`1m..1D`, Section 8) ---------- */
async function fetchMultiTimeframeCandles(sym) {
  const I = bySym[sym];
  if (!I) throw new Error(`Unknown instrument ${sym}`);
  if (state.broker?.type === 'mt5') {
    const mSym = sym.replace('/', '');
    const defs = [['M1', 60], ['M5', 300], ['M15', 900], ['M30', 1800], ['H1', 3600], ['H4', 14400], ['D1', 86400]];
    const settled = await Promise.allSettled(defs.map(async ([canonical, gran]) => {
      const reply = await bridge.bridgeHistory(mSym, canonical, 220);
      if (!reply || typeof reply !== 'object' || !String(reply.symbol || '').toUpperCase().startsWith(mSym.toUpperCase())) {
        throw new Error('MT5 history answered for a different instrument than ' + sym + '.');
      }
      return { ...reply, instrument: sym, granularity: gran,
        fetched_at: Number.isFinite(Number(reply.ts)) ? new Date(Number(reply.ts) * 1000).toISOString() : undefined };
    }));
    const histories = {}, errors = {};
    settled.forEach((res, i) => {
      if (res.status === 'fulfilled') histories[defs[i][0]] = res.value;
      else errors[defs[i][0]] = String(res.reason?.message || res.reason || 'MT5 history unavailable');
    });
    return { source: 'Exness MT5 local terminal', histories, errors };
  }
  const dCode = (INSTRUMENT_MAP[sym] || {}).deriv;
  if (!dCode) throw new Error(`No intraday candle feed mapped for ${sym}; connect Exness MT5 for index/commodity candles.`);
  const defs = [['M1', 60], ['M5', 300], ['M15', 900], ['M30', 1800], ['H1', 3600], ['H4', 14400], ['D1', 86400]];
  /* Seven direct provider requests, each failure retained by timeframe: no fallback to an empty
   * series, no resampling of a lower timeframe into a higher one. */
  const settled = await Promise.allSettled(defs.map(async ([canonical, gran]) => {
    try {
      if (candleHistory && typeof candleHistory.fetchCandlesByCode === 'function') {
        const res = await candleHistory.fetchCandlesByCode(dCode, gran, 220);
        if (Array.isArray(res) && res.length) return { source: 'Deriv public candles · analysed in this browser', instrument: sym, granularity: gran, candles: res };
        if (Array.isArray(res?.candles) && res.candles.length) return { ...res, instrument: sym, granularity: gran };
      }
    } catch {}
    /* Fallback: the server-validated history endpoint every other view uses (the former market-candles URL had no server route). */
    const j = await historyCandles(sym, gran, 220, { acrossClosures: true, browser: false });
    if (!Array.isArray(j?.candles) || !j.candles.length) throw new Error('No candles returned for ' + canonical);
    return { ...j, instrument: sym, granularity: gran };
  }));
  const histories = {}, errors = {};
  settled.forEach((res, i) => {
    if (res.status === 'fulfilled') histories[defs[i][0]] = res.value;
    else errors[defs[i][0]] = String(res.reason?.message || res.reason || 'Candle feed unavailable');
  });
  if (Object.keys(histories).length === 0) {
    throw new Error(`Live candle feed unreachable for ${sym}. Connect Exness MT5 or verify internet access to Deriv public WebSocket.`);
  }
  return { source: 'Deriv verified candle feed', histories, errors };
}

function initMtfConfluenceUi() {
  /* Instrument pickers of the Intelligence and Backtest views (the old 7-TF matrix was removed). */
  const intelSel = $('#intelSymSelect');
  const btSel = $('#btSymSelect');
  [intelSel, btSel].forEach((el) => {
    if (!el || el.options.length) return;
    INSTR.filter((i) => i.c !== 'indices' || state.broker?.type === 'mt5').forEach((i) => {
      const o = document.createElement('option');
      o.value = i.s;
      o.textContent = `${i.s} · ${i.n}`;
      el.appendChild(o);
    });
    if (bySym['XAU/USD']) el.value = 'XAU/USD';
  });
}

/* ---------- 6. Automated Sniper Execution & Dynamic Monetary Net-Profit Closure (Sections 5 & 6) ---------- */
function updateSniperSelectedMarketPicker() {
  const selected = $('#sniperMarketScope')?.value === 'SELECTED';
  $('#sniperSelectedMarketPicker')?.classList.toggle('hidden', !selected);
  const query = String($('#sniperMarketSearchInput')?.value || '').trim().toLowerCase();
  $$('#sniperMarketChoices [data-market-search]').forEach(row=>{
    row.classList.toggle('hidden', !row.dataset.marketSearch.includes(query));
  });
  const count = $$('#sniperMarketChoices input:checked').length;
  const status = $('#sniperMarketSelectionCount');
  if(status)status.textContent=count ? `${count} market(s) selected. Save Sniper Rules to apply.` : 'No markets selected: Selected markets only will scan nothing. Choose a market and save.';
}
function renderSniperSelectedMarketPicker() {
  const choices = $('#sniperMarketChoices');
  if(!choices)return;
  const selected = new Set(sniperExecConfig.selectedMarkets || []);
  choices.innerHTML = INSTR.map(i=>`<label class="row tiny" data-market-search="${escHtml((i.s+' '+i.n).toLowerCase())}" style="gap:8px;padding:6px">
    <input type="checkbox" value="${escHtml(i.s)}" ${selected.has(i.s)?'checked':''}>
    <span><b>${escHtml(i.s)}</b> · ${escHtml(i.n)}</span>
  </label>`).join('');
  updateSniperSelectedMarketPicker();
}

/* TradingView second opinion (Signal Analyzer): TradingView's own technical rating for the analyzer's
   market and timeframe. Display only: cross-origin, never read by the app, never an analysis input. */
function paintTvSecondOpinion(symbol,timeframe){
  if(symbol)tvSecondOpinion.symbol=symbol; if(timeframe)tvSecondOpinion.timeframe=timeframe;
  clearTimeout(tvSecondOpinion.timer);
  tvSecondOpinion.timer=setTimeout(()=>{
    try{
      if(state.view!=='signals'||!tvSecondOpinion.symbol)return; /* mount only while the page is shown */
      const host=document.getElementById('tvTechnicalAnalysis'); if(!host)return;
      tv.mountTechnicalAnalysis(host,tvSecondOpinion.symbol,tvSecondOpinion.timeframe);
      const link=document.getElementById('tvTechnicalsLink'), url=tv.technicalsUrl(tvSecondOpinion.symbol);
      if(link){ link.hidden=!url; if(url)link.href=url; }
    }catch(e){safeConsoleError('TradingView second opinion failed',e);}
  },250);
}
function initSignalAnalyzer() {
  ensureMarketDataPanels('signals');
  paintTvSecondOpinion();
  if (signalAnalyzerController) { if (state.view === 'signals') void signalAnalyzerController.start(); return signalAnalyzerController; }
  const root = $('#signalAnalyzer');
  if (!root) return null;
  try {
  signalAnalyzerController = mountSignalAnalyzer({
    root, instruments: INSTR,
    defaultSymbol: bySym[state.chart?.sym] ? state.chart.sym : 'EUR/USD',
    scan: symbols => Promise.resolve(scanSignalsPreferred(symbols)).then(rows => (Array.isArray(rows) ? rows : []).map(row => currentFallbackReading(row, Date.now()))),
    /* One provider per analysis: with the Exness MT5 bridge connected, the single-timeframe chart reads MT5 like the
       seven-timeframe engine and the Exness scan; if MT5 cannot answer, the whole single-timeframe analysis falls back
       to the app's public history (labelled by its source) — two providers' candles are never mixed in one analysis. */
    candles: async (symbol, granularity, count) => {
      const timeframe = Object.keys(SA_TIMEFRAMES).find(tf => SA_TIMEFRAMES[tf] === granularity);
      if (timeframe && !isCloudflareReadonlyMode() && state.broker?.type === 'mt5') {
        try { return await analyzerHistory(symbol, timeframe, granularity, count); }
        catch (_e) { /* MT5 could not answer for this market: the public history answers the whole analysis instead */ }
      }
      return historyCandles(symbol, granularity, count, {acrossClosures:true});
    },
    mtfCandles: (symbol, timeframe, granularity, count) => analyzerHistory(symbol, timeframe, granularity, count),
    analyze: analyzeTimeframe,
    request: (path, options = {}) => api(path, options),
    user: () => state.user || '',
    quoteState: sym => quotes.get(sym).freshness,
    scannerScore: sym => (state.scannerScores && state.scannerScores[sym]) || null,
    isHosted: () => isCloudflareHostedApp(),
    onSelection: (symbol, timeframe) => paintTvSecondOpinion(symbol, timeframe),
    /* Read-only account facts for the review panel's one-trade-at-a-time rule and 3-loss circuit breaker:
       open positions and the last two days of closed MT5 deals. No order path. Null when no MT5 account. */
    tradeContext: async () => {
      if (isCloudflareReadonlyMode() || state.broker?.type !== 'mt5') return null;
      const [positions, history] = await Promise.all([bridge.bridgePositions(), bridge.bridgeDealsHistory(2)]);
      if (positions?.type !== 'positions' || !Array.isArray(positions.list)) throw new Error('MT5 open positions are unavailable');
      if (!history || !Array.isArray(history.deals)) throw new Error('MT5 closed-deal history is unavailable');
      return { source: 'mt5', balance: Number.isFinite(state.balance) ? state.balance : null, openPositions: positions.list.length, deals: history.deals };
    }
  });
  } catch (e) {
    /* A mount failure is contained: the Signals page shows an explicit unavailable state and the
       rest of the app keeps working, instead of navigation dying with the exception. */
    safeConsoleError('Signal Analyzer failed to start', e);
    root.innerHTML = '<div class="empty"><b>Signal Analyzer is unavailable</b><br>' + escHtml(String(e && e.message || e).slice(0, 160)) + '<br>Other pages are unaffected — reopen Signals to try again.</div>';
    signalAnalyzerController = null;
    return null;
  }
  if (state.view === 'signals') void signalAnalyzerController.start();
  window.addEventListener('pagehide', () => { signalAnalyzerController?.dispose(); signalAnalyzerController = null; }, {once:true});
  return signalAnalyzerController;
}

/* Candle history for the Signal Analyzer: the Exness MT5 bridge (read-only `history` frame, bounded by the bridge's
   own 8 s frame deadline) when it is connected in the PC app, otherwise the app's public history path. The broker's
   symbol is checked against the requested instrument before anything is mapped. */
async function analyzerHistory(symbol, timeframe, granularity, count) {
  if (!isCloudflareReadonlyMode() && state.broker?.type === 'mt5') {
    const brokerSym = symbol.replace('/', '');
    const reply = await bridge.bridgeHistory(brokerSym, timeframe, count);
    if (reply && typeof reply === 'object' && reply.symbol && String(reply.symbol).toUpperCase().replace(/[^A-Z0-9]/g, '') !== brokerSym.toUpperCase().replace(/[^A-Z0-9]/g, '')
      && !String(reply.symbol).toUpperCase().startsWith(brokerSym.toUpperCase())) {
      throw new Error('MT5 history answered for a different instrument than ' + symbol + '.');
    }
    if (!reply || !Array.isArray(reply.candles)) throw new Error('MT5 returned no ' + timeframe + ' candles for ' + symbol + '.');
    /* Map the verified broker symbol to the canonical instrument only after checking identity;
       keep the broker symbol and provider timestamp for the analysis snapshot. */
    return { ...reply, instrument: symbol, brokerSymbol: reply?.symbol || brokerSym, granularity, source: 'Exness MT5 local candles',
      fetched_at: Number.isFinite(Number(reply?.ts)) ? new Date(Number(reply.ts) * 1000).toISOString() : undefined };
  }
  return historyCandles(symbol, granularity, count, {acrossClosures:true});
}
function paintSniperSizingHelp() {
  const mode = $('#sniperSizingMode')?.value || sniperExecConfig.sizingMode;
  const usd = $('#sniperFixedUsd'), lots = $('#sniperFixedLots');
  if(usd)usd.disabled=mode==='fixed_lots';
  if(lots)lots.disabled=mode!=='fixed_lots';
  const hint = $('#sniperSizingHelp');
  if(hint)hint.textContent=sniperSizingGuidance(mode, usd?.value || sniperExecConfig.fixedUsd, lots?.value || sniperExecConfig.fixedLots);
}



/* Canonical read-only Signal Analyzer: mounted once on first open; idempotent. */
function initializeRestoredDemoSniper() {
  // Compatibility lifecycle entry point, NOT the old DEMO execution adapter.
  // Mount the canonical read-only Sniper Entry dashboard; idempotent. It reads candles, the
  // existing scan, durable signal history and the read-only Exness status. No broker command.
  if(initializeRestoredDemoSniper.controller)return initializeRestoredDemoSniper.controller;
  /* The redesigned Command Centre owns the automation page (#sniperCommandRoot precedes
     #sniperDashboard). Never mount the legacy dashboard/strength matrix alongside or as a
     fallback to it: if the Command Centre cannot start, this page fails closed. */
  if(typeof sniperCommand!=='undefined'&&sniperCommand)return null;
  if(document.getElementById('sniperCommandRoot'))return null;
  const dashboardRoot = $('#sniperDashboard');
  if (dashboardRoot) {
    const controller = mountSniperDashboard({
      root: dashboardRoot, instruments: INSTR,
      scan: symbols => Promise.resolve(scanSignalsPreferred(symbols)).then(rows => (Array.isArray(rows) ? rows : []).map(row => currentFallbackReading(row, Date.now()))),
      candles: (symbol, granularity, count) => historyCandles(symbol, granularity, count, {acrossClosures:true}),
      analyze: analyzeTimeframe,
      request: (path, options = {}) => api(path, options),
      account: () => { const status = bridge.bridgeStatus(); return {presentation: accountPresentation(status), bridgeState: status.status}; },
      scannerScore: sym => (state.scannerScores && state.scannerScores[sym]) || null,
      isHosted: () => isCloudflareHostedApp(),
      mountShell: mountSniperShell,
      /* The one existing MT5 workstation (Trade page), opened there: Sniper Entry never mounts a second one. */
      openWorkstation: () => { goto('trade'); if (state.view === 'trade') { if (!mt5WorkstationOpen) toggleMt5Workstation(); document.getElementById('manualCentreRoot')?.scrollIntoView({block:'start'}); } },
      shellDeps: {scanner:()=>sniperScanner, storage:(()=>{try{return window.localStorage;}catch(_e){return null;}})(),
        stopAll:()=>triggerEmergencyStopAll('Sniper Desk Execution Panel'),
        notify:(title,body,opts)=>notify(title,body,opts),
        enableDesktopAlerts:()=>{void enableNotifications();},
        desktopPermission:()=>notifState()}
    });
    initializeRestoredDemoSniper.controller = controller;
    initializeRestoredDemoSniper.released = false;
    sniperDashboardController = controller;
    if (state.view === 'automation' && !sniperCommand) void controller.start();
    mountSniperStrengthMatrix(dashboardRoot);
    window.addEventListener('pagehide', () => {controller.dispose();initializeRestoredDemoSniper.controller=null;sniperDashboardController=null;initializeRestoredDemoSniper.released=true;strengthMatrixController?.dispose();strengthMatrixController=null;}, {once:true});
  }
  return initializeRestoredDemoSniper.controller || null;
}

function syncSniperUiControls() {
  const armed = isSniperExecutionArmedNow();
  const ident = getActiveBrokerIdentity();
  if ($('#sniperExecToggle')) $('#sniperExecToggle').checked = armed;
  if ($('#autoProfitCloseChk')) $('#autoProfitCloseChk').checked = Boolean(sniperExecConfig.autoProfitCloseEnabled);
  if ($('#sniperNetTargetPrimary')) $('#sniperNetTargetPrimary').checked = false;
  const ptStatus=$('#profitTargetStatus');
  if(ptStatus)ptStatus.textContent=sniperExecConfig.autoProfitCloseEnabled ? 'Auto-close ON · checks fresh MT5 net P&L about every 2s while this app stays running. SL/TP can close first; fills may differ from target.' : 'Auto-close OFF · setting a target alone does not authorize closing.';
  if ($('#netProfitTargetInput')) $('#netProfitTargetInput').value = Number(sniperExecConfig.netProfitTargetUsd).toFixed(2);
  $$('#profitPresetRow .profit-preset-btn').forEach((b) => {
    b.classList.toggle('active', Math.abs(Number(b.dataset.profitPreset) - Number(sniperExecConfig.netProfitTargetUsd)) < 1e-6);
  });
  if ($('#sniperMinScore')) $('#sniperMinScore').value = sniperExecConfig.minStrength;
  if ($('#sniperSizingMode')) $('#sniperSizingMode').value = sniperExecConfig.sizingMode;
  if ($('#sniperFixedUsd')) $('#sniperFixedUsd').value = sniperExecConfig.fixedUsd;
  if ($('#sniperFixedLots')) $('#sniperFixedLots').value = sniperExecConfig.fixedLots;
  paintSniperSizingHelp();
  if ($('#sniperMaxPos')) $('#sniperMaxPos').value = sniperExecConfig.maxConcurrentPositions;
  if ($('#sniperMaxDaily')) $('#sniperMaxDaily').value = sniperExecConfig.maxDailyTrades;
  if ($('#sniperDailyProfit')) $('#sniperDailyProfit').value = sniperExecConfig.dailyProfitTargetUsd;
  if ($('#sniperDailyLoss')) $('#sniperDailyLoss').value = sniperExecConfig.maxDailyLossUsd;
  if ($('#sniperMaxDd')) $('#sniperMaxDd').value = sniperExecConfig.maxDrawdownPct;
  if ($('#sniperMaxExp')) $('#sniperMaxExp').value = sniperExecConfig.maxExposureUsd;
  if ($('#sniperSessionFilter')) $('#sniperSessionFilter').value = sniperExecConfig.sessionFilter;
  if ($('#sniperMarketScope')) $('#sniperMarketScope').value = sniperExecConfig.marketScope;
  renderSniperSelectedMarketPicker();
  if ($('#sniperCooldownSec')) $('#sniperCooldownSec').value = sniperExecConfig.cooldownSec;
  if ($('#sniperNewsPauseChk')) $('#sniperNewsPauseChk').checked = Boolean(sniperExecConfig.pauseOnHighImpactNews);
  if ($('#sniperNewsPreMin')) $('#sniperNewsPreMin').value = sniperExecConfig.newsWindowBeforeMin;
  if ($('#sniperNewsPostMin')) $('#sniperNewsPostMin').value = sniperExecConfig.newsWindowAfterMin;

  const authBadge = $('#sniperAuthBadge');
  const supBanner = $('#sniperLiveVerdict');
  const supBadge = $('#sniperSupBadge');
  const supDetail = $('#sniperSupDetail');
  if (sniperExecConfig.emergencyHalted) {
    if (authBadge) { authBadge.className = 'badge sell'; authBadge.textContent = 'EMERGENCY HALTED'; }
    if (supBanner) supBanner.className = 'supervisor-banner rejected';
    if (supBadge) { supBadge.className = 'badge sell'; supBadge.textContent = 'HALTED'; }
    if (supDetail) supDetail.textContent = 'Emergency STOP ALL was triggered. No enable switch can clear the backend halt; owner review is required.';
  } else if (exnessDemoAuto?.snapshot().armed) {
    if (authBadge) {authBadge.className='badge buy';authBadge.textContent='AUTO ENTRIES ON · EXNESS DEMO ONLY';}
  } else if (armed && ident.connected) {
    if (authBadge) { authBadge.className = 'badge buy'; authBadge.textContent = `ARMED · ${ident.brokerLabel} ${ident.environment.toUpperCase()}`; }
    if (supBanner) supBanner.className = 'supervisor-banner approved';
    if (supBadge) { supBadge.className = 'badge buy'; supBadge.textContent = 'ARMED & SUPERVISED'; }
    if (supDetail) supDetail.textContent = `Authorized on ${ident.brokerLabel} (${ident.accountId} · ${ident.environment.toUpperCase()}). Min confluence ${sniperExecConfig.minStrength}/100 · Dynamic net profit close: ${sniperExecConfig.autoProfitCloseEnabled ? '+$' + sniperExecConfig.netProfitTargetUsd.toFixed(2) : 'OFF'}.`;
  } else {
    if (authBadge) { authBadge.className = 'badge gray'; authBadge.textContent = 'SNIPER EXECUTION OFF'; }
    if (supBanner) supBanner.className = 'supervisor-banner';
    if (supBadge) { supBadge.className = 'badge gray'; supBadge.textContent = 'DISARMED'; }
    if (supDetail) supDetail.textContent = ident.connected
      ? `Connected to ${ident.brokerLabel} (${ident.environment.toUpperCase()}). Toggle Arm Sniper Execution above to authorize automated setups on this account.`
      : 'No authenticated broker connected. Connect Deriv or Exness MT5 below first.';
  }
  if ($('#secSniperAuthSummary')) {
    $('#secSniperAuthSummary').textContent = armed
      ? `Armed by ${sniperExecConfig.authorizedBy || 'operator'} on ${ident.brokerLabel} (${ident.environment.toUpperCase()})`
      : 'Sniper Disarmed (manual trading only)';
  }
  updateAccountTopBar();
}

function applyBrowserEmergencyStop() {
  sniperExecConfig.execEnabled = false;
  sniperExecConfig.autoProfitCloseEnabled = false;
  sniperExecConfig.emergencyHalted = true;
  saveSniperExecConfig();
  sniperRuntime.emergencyReset(state.user || 'operator');
  if (typeof disableAutoTrade === 'function') disableAutoTrade('off', 'EMERGENCY STOP ALL triggered');
  syncSniperUiControls();
}

function triggerEmergencyStopAll(sourceLabel = 'UI Button') {
  applyBrowserEmergencyStop();
  recordPlatformAudit('EMERGENCY_STOP', 'STOP_ALL_AUTOMATION', { source: sourceLabel });
  toast('EMERGENCY STOP ALL', 'Local automation halted; checking durable STOP on this PC.', 'err');
  notify('EMERGENCY STOP ALL requested', 'Automated entries and auto-closures are halted locally; checking durable backend STOP.', { tag: 'emergency-stop', kind: 'err', status: 'INVALIDATED' });
  if(commandHosted())return Promise.resolve({ok:false,persisted:false,code:'HOSTED_READ_ONLY',detail:'Hosted copies are read-only; no broker STOP was sent.'});
  const node=api('/api/ctl/killswitch',{method:'POST',body:{on:true},timeoutMs:8000}).then(async r=>{const j=await r.json().catch(()=>null);return r.ok&&j?.ok===true&&j.enabled===true;}).catch(()=>false);
  const python=Promise.resolve().then(()=>bridge.emergencyStopBridge()).then(j=>j?.type==='emergency_stopped'&&j.persisted===true).catch(()=>false);
  return Promise.allSettled([node,python]).then(results=>{
    const nodePersisted=results[0].status==='fulfilled'&&results[0].value===true,bridgePersisted=results[1].status==='fulfilled'&&results[1].value===true;
    const confirmed=nodePersisted||bridgePersisted;
    const detail=confirmed?'Durable STOP confirmed; restart will not clear it.':'Backend STOP persistence unverified. Keep the PC services reachable and retry.';
    toast(confirmed?'Durable STOP confirmed':'STOP persistence unverified',detail,confirmed?'ok':'err');
    return {ok:confirmed,persisted:confirmed,nodePersisted,bridgePersisted,detail,...(confirmed?{}:{code:'STOP_PERSISTENCE_UNVERIFIED'})};
  });
}

async function executeSupervisedSniperEntry(candidate) {
  assertExecutionAvailable(); // Retained READ-ONLY boundary: no broker action during historical-code rollback.
  const ident = getActiveBrokerIdentity();
  if (AUTOMATION_REPAIR_LOCK) return {status:'halted',reason:'Automation disabled during platform repair.'};
  if (!ident.connected || !isSniperExecutionArmedNow()) return { status: 'halted' };
  if(ident.broker==='mt5'&&(state.broker?.account?.entry_quality_policy!=='protected-entry-v1'||state.broker?.account?.entry_fee_configured!==true))return {status:'halted',reason:'Updated protected MT5 bridge and verified fee configuration required. No order sent.'};
  if (!automationSnapshotCheck().ok) { atStatusUI('wait', 'Automation paused', automationSnapshotCheck().reason); return { status: 'halted' }; }
  const cdCheck = sniperRuntime.canStartAutoEntry(sniperExecConfig.cooldownSec);
  if (!cdCheck.ok) {
    atStatusUI('scan', '⏳ Sniper cooldown', cdCheck.reason);
    return { status: 'halted', reason: cdCheck.reason };
  }
  const sessCheck = isTradingSessionAllowed(sniperExecConfig.sessionFilter);
  if (!sessCheck.ok) {
    atStatusUI('scan', '⏸ Outside session window', `Waiting for ${sessCheck.session}`);
    return { status: 'halted', reason: 'Outside configured trading session.' };
  }

  const sym = candidate.symbol;
  const I = bySym[sym];
  if (!I) return { status: 'skipped', reason: 'Unknown instrument.' };
  if (!sniperMarketAllowed(I,sniperExecConfig.marketScope,sniperExecConfig.selectedMarkets)) return { status: 'skipped', reason: 'Market excluded by your Sniper analysis scope.' };
  const session = marketStatus(I);
  if (!session.open) {
    const reason = `${sym}: ${session.label} — ${session.detail}`;
    recordPlatformAudit('SNIPER_SUPERVISOR_GATE', 'MARKET_UNAVAILABLE', { symbol: sym, reason });
    return { status: 'skipped', reason };
  }

  sniperRuntime.beginAutoEntry();
  try {
    // CRITICAL PRE-ORDER RE-FETCH & DIRECTION VALIDATION (Section 7)
    const freshArr = await scanSignalsPreferred([sym]);
    const freshSig = freshArr && freshArr[0];
    if (!freshSig || freshSig.error) {
      atStatusUI('wait', 'No fresh signal', freshSig?.error || 'Signal refresh returned no result.');
      sniperRuntime.finishAutoEntry(false);
      return { status: 'skipped', reason: freshSig?.error || 'No fresh signal.' };
    }
    if(ident.broker==='mt5'&&(freshSig.source!=='Exness MT5 local candles'||freshSig.fallback)){
      sniperRuntime.finishAutoEntry(false);return {status:'skipped',reason:'MT5 execution requires connected Exness-candle analysis; fallback signals are analysis-only.'};
    }
    state.mktScan[sym] = freshSig;
    const envelope = getOrStampEnvelopeForSymbol(sym);

    if ((freshSig.confidence || 0) < sniperExecConfig.minStrength) {
      atStatusUI('wait', 'Waiting for confluence', `${sym}: ${freshSig.confidence || 0}/100; required ${sniperExecConfig.minStrength}/100.`);
      sniperRuntime.finishAutoEntry(false);
      return { status: 'skipped', reason: `Confluence ${freshSig.confidence || 0} below ${sniperExecConfig.minStrength}.` };
    }

    let brokerQuote = null;
    let liveBid = I.bid ?? I.p ?? null;
    let liveAsk = I.ask ?? I.p ?? null;
    let quoteTsMs = I.tickAt || Date.now();
    if (ident.broker === 'mt5') {
      const q = await bridge.quoteBridge([sym.replace('/', '')]).catch(() => null);
      const q0 = q?.quotes?.[0] || (Array.isArray(q) ? q[0] : null);
      if (!q0) {
        sniperRuntime.finishAutoEntry(false);
        return { status: 'skipped', reason: 'Live MT5 quote unavailable. No automated order sent.' };
      }
      if (q0) {
        brokerQuote = q0;
        liveBid = Number(q0.bid);
        liveAsk = Number(q0.ask);
        quoteTsMs = q0.time ? q0.time * 1000 : 0;
      }
    }

    const openList = ident.broker === 'mt5' ? (state.mt5LivePositions || []) : (state.positions || []);
    const openSymbols = new Set(openList.map((p) => (p.symbol || p.sym || '').replace('/', '')));
    const symClean = sym.replace('/', '');
    const newsWin = sniperExecConfig.pauseOnHighImpactNews
      ? checkHighImpactNewsWindow(getActiveCalendarList(), sym, {
          beforeMin: sniperExecConfig.newsWindowBeforeMin,
          afterMin: sniperExecConfig.newsWindowAfterMin,
        })
      : { active: false };

    const usdSize = sniperExecConfig.sizingMode === 'risk_pct' && Number.isFinite(ident.equity)
      ? Math.max(1, (ident.equity * sniperExecConfig.riskPct) / 100)
      : sniperExecConfig.fixedUsd;
    const lotSize = sniperExecConfig.sizingMode === 'fixed_lots' ? sniperExecConfig.fixedLots : null;
    const mt5Size = ident.broker === 'mt5' ? checkSniperMt5Size({ quote: brokerQuote, side: freshSig.signal, usdSize, lotSize }) : null;
    if (mt5Size && !mt5Size.ok) {
      sniperRuntime.finishAutoEntry(false);
      recordPlatformAudit('SNIPER_SIZING_SKIP', 'BROKER_SIZE_PREFLIGHT', { symbol: sym, reason: mt5Size.reason });
      atStatusUI('scan', `Sizing skipped · ${sym}`, mt5Size.reason);
      return { status: 'skipped', reason: mt5Size.reason };
    }
    const { currentDrawdownPct, totalOpenExposureUsd, effectiveRequestedUsd } =
      computeAccountDrawdownAndExposure(ident, sym, lotSize, usdSize, liveAsk || liveBid || I.p);

    const sup = evaluateTradeSupervisor({
      intendedSide: candidate.signal,
      symbol: symClean,
      signalEnvelope: envelope,
      latestRecalculatedSignal: freshSig.signal,
      brokerConnected: ident.connected,
      expectedBroker: ident.broker,
      activeBroker: ident.broker,
      expectedAccountId: ident.accountId,
      activeAccountId: ident.accountId,
      expectedEnvironment: ident.environment,
      activeEnvironment: ident.environment,
      marketOpen: marketStatus(I).open,
      liveBid,
      liveAsk,
      quoteTsMs,
      freeMargin: ident.freeMargin,
      requestedLots: lotSize,
      requestedUsd: mt5Size ? Math.max(mt5Size.notional, lotSize == null ? usdSize : 0) : effectiveRequestedUsd,
      brokerMinLots: mt5Size?.minLots ?? null,
      brokerMinNotionalUsd: mt5Size?.minNotional ?? null,
      strictMinVolume: sniperExecConfig.strictMinVolume,
      openPositionsCount: openList.length,
      maxConcurrentPositions: sniperExecConfig.maxConcurrentPositions,
      dailyTradesCount: atSession?.entries || 0,
      maxDailyTrades: sniperExecConfig.maxDailyTrades,
      dailyRealizedPl: ident.dailyRealizedPl,
      maxDailyLossUsd: sniperExecConfig.maxDailyLossUsd,
      dailyProfitTargetUsd: sniperExecConfig.dailyProfitTargetUsd,
      currentDrawdownPct,
      maxDrawdownPct: sniperExecConfig.maxDrawdownPct,
      totalOpenExposureUsd,
      maxExposureUsd: sniperExecConfig.maxExposureUsd,
      duplicateSignalIds: sniperRuntime.executedSignals,
      openSymbols,
      preventSameSymbolDuplicate: sniperExecConfig.preventDuplicateSymbol,
      newsEvidenceTrusted: false, // no authenticated, fresh calendar-clearance contract yet
    highImpactNewsActive: newsWin.active,
      highImpactEventTitle: newsWin.title,
      requireSignalValidation: true,
    });

    if (sup.verdict !== 'APPROVED') {
      recordPlatformAudit('SNIPER_SUPERVISOR_GATE', sup.verdict, { symbol: sym, intended: candidate.signal, reasons: sup.reasons });
      atStatusUI('scan', `🛡 Supervisor ${sup.verdict} · ${sym}`, sup.reasons[0] || '');
      sniperRuntime.finishAutoEntry(false);
      const globalStop = sup.checks.some(c => c.status === 'FAILED' && ['accountIdentity', 'dailyLimits', 'drawdownGuard', 'exposureLimits'].includes(c.name));
      return { status: globalStop ? 'halted' : 'skipped', reason: sup.reasons.join(' · ') };
    }

    if (!sniperMarketAllowed(I,sniperExecConfig.marketScope,sniperExecConfig.selectedMarkets)) {
      sniperRuntime.finishAutoEntry(false);
      return { status: 'skipped', reason: 'Sniper market scope changed during analysis; no order sent.' };
    }
    if (!isSniperExecutionArmedNow() || getActiveBrokerIdentity().authKey !== ident.authKey || !automationSnapshotCheck().ok) throw new Error('Account authorization or live snapshot changed during analysis. No order sent.');
    if (ident.broker === 'mt5') {
      const intentId = 'snp_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 14);
      const fill = await bridge.placeBridgeOrder({
        environment: ident.environment,
        symbol: symClean,
        side: freshSig.signal,
        volume: usdSize,
        lots: lotSize,
        strictMinVolume: sniperExecConfig.strictMinVolume,
        demoDailyLossOverride: demoDailyLossOverrideActive(ident),
        maxSlippagePoints: sniperExecConfig.maxSlippagePoints,
        sl: Number(freshSig.stop_loss) || 0,
        tp: Number(freshSig.tp1) || 0,
        signalContext: executionSignalContext(envelope),
        direct: true,
        intentId,
        manualConfirmed: true,
      });
      if (fill?.type !== 'filled') throw new Error(fill?.message || 'MT5 Sniper fill was not confirmed.');
      recordConfirmedExecution(fill,envelope);
      if (atSession) atSession.entries = (atSession.entries || 0) + 1;
      sniperRuntime.finishAutoEntry(true, envelope?.signalId);
      recordPlatformAudit('SNIPER_EXECUTION', 'MT5_FILLED', { symbol: sym, side: freshSig.signal, ticket: fill.ticket, lots: fill.lots, price: fill.price, environment: ident.environment });
      notify(`Sniper ${ident.environment.toUpperCase()} filled`, `${freshSig.signal} ${sym} · #${fill.ticket} · ${fill.lots} lots @ ${fill.price}`, { tag: 'sniper-fill', kind: 'ok', symbol: sym, direction: freshSig.signal, broker: 'MT5', accountMode: ident.environment.toUpperCase(), status: 'EXECUTED', sound: true });
      updateNotificationStatusBySignal(sym, freshSig.signal, 'EXECUTED', 'Broker confirmed Sniper entry.');
      atStatusUI('pos', `Sniper filled · ${sym}`, `Broker confirmed MT5 #${fill.ticket}. Waiting for the next cycle.`);
      await refreshMt5Snapshot(false);
      return { status: 'filled' };
    }

    if (ident.broker === 'deriv') {
      const prevSide = state.side;
      state.side = freshSig.signal;
      const dh = state.derivHealth;
      const mode = (dh && dh.authorized && dh.tradingEnabled) ? 'proxy' : (state.broker?.mode === 'pat_server' ? 'pat_server' : 'pat');
      let derivFilled = false;
      try {
        derivFilled = Boolean(await executeDerivDirect({
          mode,
          I,
          amt: Math.round(usdSize * 100) / 100,
          sl: Number(freshSig.stop_loss) || null,
          tp: Number(freshSig.tp1) || null,
          tp2: Number(freshSig.tp2) || null,
          px: liveAsk || liveBid || I.p,
          dur: derivDurationFor(I.s),
        }));
      } finally {
        state.side = prevSide;
      }
      if (!derivFilled) {
        throw new Error('Deriv Sniper execution failed or was rejected before confirmation.');
      }
      if (atSession) atSession.entries = (atSession.entries || 0) + 1;
      sniperRuntime.finishAutoEntry(true, envelope?.signalId);
      recordPlatformAudit('SNIPER_EXECUTION', 'DERIV_FILLED', { symbol: sym, side: freshSig.signal, stake: usdSize, environment: ident.environment });
      updateNotificationStatusBySignal(sym, freshSig.signal, 'EXECUTED', 'Broker confirmed Sniper entry.');
      atStatusUI('pos', `Sniper filled · ${sym}`, 'Broker confirmed Deriv execution. Waiting for the next cycle.');
      return { status: 'filled' };
    }
    sniperRuntime.finishAutoEntry(false);
    return { status: 'halted', reason: 'Unsupported broker.' };
  } catch (err) {
    sniperRuntime.finishAutoEntry(false);
    atStatusUI('err', 'Sniper order not placed', String(err.message || err));
    recordPlatformAudit('SNIPER_ERROR', 'ORDER_REJECTED', { symbol: sym, error: String(err.message || err) });
    notify('Sniper order rejected', String(err.message || err), { tag: 'sniper-err', kind: 'err', symbol: sym });
    // A submission may have reached the broker. Never try another order after an ambiguous error.
    return { status: 'halted', reason: String(err.message || err) };
  }
}

async function runDynamicProfitTargetWatcher() {
  if (AUTOMATION_REPAIR_LOCK) return;
  if (profitTargetWatcherBusy || !sniperExecConfig.autoProfitCloseEnabled || sniperExecConfig.emergencyHalted || isCloudflareReadonlyMode()) return;
  const ident = getActiveBrokerIdentity();
  if (!ident.connected || sniperExecConfig.authorizedKey !== ident.authKey) return;
  const authorized = () => sniperExecConfig.autoProfitCloseEnabled && !sniperExecConfig.emergencyHalted
    && !isCloudflareReadonlyMode() && getActiveBrokerIdentity().connected
    && getActiveBrokerIdentity().authKey === ident.authKey && sniperExecConfig.authorizedKey === ident.authKey;
  profitTargetWatcherBusy = true;
  try {
    if (ident.broker === 'mt5') {
      // Never close against the previous 15-second display snapshot. Poll one complete snapshot per cycle.
      if (!await refreshMt5Snapshot(false) || !authorized() || !automationSnapshotCheck().ok) return;
      if (state.broker?.account?.net_target_close_supported !== true) {
        const status = $('#profitTargetStatus');
        if (status) status.textContent = 'Auto-close paused: update/restart the local MT5 bridge for guarded net-target closes.';
        return;
      }
      const list = [...(state.mt5LivePositions || [])];
      for (const p of list) {
        if (!authorized() || !automationSnapshotCheck().ok) return;
        const posKey = `mt5:${p.ticket}`, attemptKey = `${ident.authKey}:${posKey}`;
        const check = evaluatePositionProfitTarget({ ...p, posKey }, sniperExecConfig);
        if (!check.eligible || profitTargetCloseAttempts.has(attemptKey) || mt5ClosingTickets.has(Number(p.ticket))) continue;
        if (!sniperRuntime.acquireCloseLock(posKey, 20_000)) continue;
        profitTargetCloseAttempts.add(attemptKey);
        mt5ClosingTickets.add(Number(p.ticket));
        try {
          const intentId = 'ptc_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 14);
          const closed = await bridge.closeBridgeOrder({ ticket: Number(p.ticket), environment: ident.environment,
            intentId, manualConfirmed: true, netTargetUsd: check.targetUsd });
          if (closed?.type === 'close_skipped' && Number(closed.ticket) === Number(p.ticket)
            && ['NET_TARGET_NOT_REACHED', 'NET_PROFIT_UNAVAILABLE'].includes(closed.reason)) {
            profitTargetCloseAttempts.delete(attemptKey); // Explicitly verified no-send: keep monitoring.
            continue;
          }
          if (closed?.type !== 'closed' || Number(closed.ticket) !== Number(p.ticket) || closed.environment !== ident.environment) {
            throw new Error('Target close was not confirmed for this position/account. Inspect MT5 before retrying.');
          }
          recordPlatformAudit('PROFIT_TARGET_CLOSE', 'MT5_NET_TARGET_HIT', {
            ticket: p.ticket, symbol: p.symbol, observedNetProfit: check.netProfit, targetUsd: check.targetUsd, exitPrice: closed.price,
          });
          state.history.unshift({
            id: 'mt5_pt_' + p.ticket + '_' + Date.now(), sym: p.symbol, side: p.side, amt: p.volume,
            entry: p.price, exit: closed.price, pl: null, triggerNetProfit: check.netProfit,
            closedAt: Date.now(), broker: 'mt5', ticket: p.ticket,
            reason: `Net Profit Target (+$${check.targetUsd.toFixed(2)}) — final P&L pending broker history`,
          });
          save();
          toast('Net-target close confirmed', `#${p.ticket} ${p.symbol} closed. Observed net +$${check.netProfit.toFixed(2)}; final realized P&L may differ.`, 'ok');
          notify('Dynamic Profit Target Closed', `${p.symbol} #${p.ticket} close confirmed. Final P&L comes from broker history; monitoring continues.`, {
            tag: 'profit-target-' + p.ticket, kind: 'ok', symbol: p.symbol, broker: 'MT5', accountMode: ident.environment.toUpperCase(), status: 'CLOSED', sound: true,
          });
          await refreshMt5Snapshot(false);
        } catch (e) {
          // A timeout/rejection/partial result never releases this ticket for an automatic retry.
          recordPlatformAudit('PROFIT_TARGET_ERROR', 'MT5_CLOSE_FAILED', { ticket: p.ticket, error: String(e.message || e) });
          toast('Auto-close needs review', `#${p.ticket}: ${String(e.message || e)} No automatic retry; inspect MT5.`, 'warn');
        } finally {
          mt5ClosingTickets.delete(Number(p.ticket));
          sniperRuntime.releaseCloseLock(posKey);
        }
      }
    } else if (ident.broker === 'deriv') {
      const list = Array.isArray(state.positions) ? [...state.positions] : [];
      for (const p of list) {
        if (!authorized() || !automationSnapshotCheck().ok) return;
        if (!p.contract_id) continue;
        const posKey = `deriv:${p.contract_id}`;
        const livePl = typeof posPnl === 'function' ? Number(posPnl(p) || 0) : 0;
        const check = evaluatePositionProfitTarget({ posKey, profit: livePl, net_profit: livePl }, sniperExecConfig);
        if (!check.eligible || !sniperRuntime.acquireCloseLock(posKey, 20_000)) continue;
        try {
          if (typeof closePosition === 'function') await closePosition(p.id, `Net Profit Target (+$${check.targetUsd.toFixed(2)})`);
        } catch {} finally { sniperRuntime.releaseCloseLock(posKey); }
      }
    }
  } finally { profitTargetWatcherBusy = false; }
}

function initSniperAndProfitTargetEngine() {
  ['#sniperSizingMode','#sniperFixedUsd','#sniperFixedLots'].forEach(id=>{
    $(id)?.addEventListener('change',paintSniperSizingHelp);
    $(id)?.addEventListener('input',paintSniperSizingHelp);
  });
  $('#sniperMarketScope')?.addEventListener('change', updateSniperSelectedMarketPicker);
  $('#sniperMarketSearchInput')?.addEventListener('input', updateSniperSelectedMarketPicker);
  $('#sniperMarketChoices')?.addEventListener('change', updateSniperSelectedMarketPicker);
  const readRulesFromInputs = () => {
    sniperExecConfig = normalizeSniperConfig({
      ...sniperExecConfig,
      minStrength: Number($('#sniperMinScore')?.value || 75),
      sizingMode: $('#sniperSizingMode')?.value || 'fixed_usd',
      fixedUsd: Number($('#sniperFixedUsd')?.value || 10),
      fixedLots: Number($('#sniperFixedLots')?.value || 0.01),
      maxConcurrentPositions: Number($('#sniperMaxPos')?.value || 3),
      maxDailyTrades: Number($('#sniperMaxDaily')?.value || 10),
      dailyProfitTargetUsd: Number($('#sniperDailyProfit')?.value || 50),
      maxDailyLossUsd: Number($('#sniperDailyLoss')?.value || 30),
      maxDrawdownPct: Number($('#sniperMaxDd')?.value || 10),
      maxExposureUsd: Number($('#sniperMaxExp')?.value || 5000),
      sessionFilter: $('#sniperSessionFilter')?.value || 'ALL',
      marketScope: $('#sniperMarketScope')?.value || 'ALL',
      selectedMarkets: $$('#sniperMarketChoices input:checked').map(input=>input.value),
      cooldownSec: Number($('#sniperCooldownSec')?.value || 60),
      pauseOnHighImpactNews: Boolean($('#sniperNewsPauseChk')?.checked),
      newsWindowBeforeMin: Number($('#sniperNewsPreMin')?.value || 15),
      newsWindowAfterMin: Number($('#sniperNewsPostMin')?.value || 15),
      netProfitTargetUsd: Number($('#netProfitTargetInput')?.value || 3),
      netTargetPrimary: Boolean($('#sniperNetTargetPrimary')?.checked),
    });
    saveSniperExecConfig();
    syncSniperUiControls();
  };

  $('#sniperExecToggle')?.addEventListener('change', (e) => {
    const wantOn = e.target.checked;
    if(wantOn && sniperExecConfig.emergencyHalted){e.target.checked=false;toast('Emergency STOP active','Owner recovery is required before arming.','err');return;}
    if(wantOn && AUTOMATION_REPAIR_LOCK){e.target.checked=false;sniperExecConfig.execEnabled=false;saveSniperExecConfig();toast('Repair safety lock','Automated entries are disabled pending owner acceptance.','warn');return;}
    const ident = getActiveBrokerIdentity();
    if (wantOn) {
      if (isCloudflareReadonlyMode()) {
        e.target.checked = false;
        toast('Read-only hosted mode', 'Automated Sniper execution is available only on the local trading app (http://127.0.0.1:8788/app).', 'warn');
        return;
      }
      if (!ident.connected || !ident.authKey) {
        e.target.checked = false;
        toast('Connect a broker first', 'Connect and verify Deriv or Exness MT5 (DEMO or REAL) before arming Sniper execution.', 'err');
        return;
      }
      const readiness = automationSnapshotCheck();
      if (!readiness.ok) { e.target.checked = false; toast('Cannot arm Sniper', readiness.reason, 'warn'); paintSniperRuntimeStatus(); return; }
      sniperExecConfig.authorizedKey = ident.authKey;
      sniperExecConfig.authorizedBy = state.user || 'local-operator';
      sniperExecConfig.authorizedAt = new Date().toISOString();
      sniperExecConfig.execEnabled = true;
      readRulesFromInputs();
      // Start the Sniper scan timer automatically if not running
      if (!atTimer && typeof enableAutoTrade === 'function' && !sniperExecConfig.emergencyHalted) enableAutoTrade();
      recordPlatformAudit('SNIPER_AUTH', 'ARMED_FOR_ACCOUNT', { broker: ident.brokerLabel, account: ident.accountId, environment: ident.environment });
      toast('Sniper armed for ' + ident.environment.toUpperCase(), `Authorized on ${ident.brokerLabel} (${ident.accountId}). AI Trade Supervisor active.`, 'ok');
    } else {
      sniperExecConfig.execEnabled = false;
      saveSniperExecConfig();
      recordPlatformAudit('SNIPER_AUTH', 'DISARMED_BY_USER', { account: ident.accountId });
      syncSniperUiControls();
      toast('Sniper disarmed', 'Automated entries are off; open positions remain untouched.', 'ok');
    }
  });

  $('#sniperNetTargetPrimary')?.addEventListener('change', (e) => {
    sniperExecConfig.netTargetPrimary=Boolean(e.target.checked);
    saveSniperExecConfig();
    recordPlatformAudit('PROFIT_TARGET_CONFIG','NEW_ENTRY_EXIT_MODE',{netTargetPrimary:sniperExecConfig.netTargetPrimary});
    toast('New Sniper entries','Broker SL and TP are always retained. Automatic closure is disabled during repair.','ok');
  });
  $('#autoProfitCloseChk')?.addEventListener('change', (e) => {
    if(e.target.checked && sniperExecConfig.emergencyHalted){e.target.checked=false;toast('Emergency STOP active','Owner recovery is required before enabling auto-close.','err');return;}
    if(e.target.checked && AUTOMATION_REPAIR_LOCK){e.target.checked=false;sniperExecConfig.autoProfitCloseEnabled=false;saveSniperExecConfig();toast('Repair safety lock','Automatic closures are disabled. Existing broker SL/TP and manual exits are unchanged.','warn');return;}
    if (e.target.checked) {
      const ident = getActiveBrokerIdentity();
      const readiness = automationSnapshotCheck();
      if (isCloudflareReadonlyMode() || !readiness.ok || !ident.authKey) {
        e.target.checked = false;
        toast('Cannot enable auto-close', readiness.reason || 'A verified local trading account is required.', 'warn');
        return;
      }
      sniperExecConfig.authorizedKey = ident.authKey;
    }
    sniperExecConfig.autoProfitCloseEnabled = Boolean(e.target.checked);
    sniperExecConfig.netProfitTargetUsd = Math.max(0.25, Number($('#netProfitTargetInput')?.value || 3));
    saveSniperExecConfig();
    if(e.target.checked)void runDynamicProfitTargetWatcher().catch(()=>{});
    recordPlatformAudit('PROFIT_TARGET_CONFIG', e.target.checked ? 'ENABLED' : 'DISABLED', { targetUsd: sniperExecConfig.netProfitTargetUsd });
    syncSniperUiControls();
    toast('Dynamic net-profit target', e.target.checked ? `Active: open trades auto-close at +$${sniperExecConfig.netProfitTargetUsd.toFixed(2)} net profit.` : 'Dynamic profit-target auto-close turned off.', 'ok');
  });

  $('#profitPresetRow')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-profit-preset]');
    if (!btn) return;
    const v = Number(btn.dataset.profitPreset);
    if (!Number.isFinite(v) || v <= 0) return;
    sniperExecConfig.netProfitTargetUsd = v;
    if ($('#netProfitTargetInput')) $('#netProfitTargetInput').value = v.toFixed(2);
    saveSniperExecConfig();
    recordPlatformAudit('PROFIT_TARGET_CONFIG', 'SET_PRESET', { targetUsd: v });
    void runDynamicProfitTargetWatcher().catch(()=>{});
    syncSniperUiControls();
  });

  $('#netProfitTargetInput')?.addEventListener('change', (e) => {
    const v = Math.max(0.25, Number(e.target.value) || 3);
    sniperExecConfig.netProfitTargetUsd = v;
    e.target.value = v.toFixed(2);
    saveSniperExecConfig();
    recordPlatformAudit('PROFIT_TARGET_CONFIG', 'SET_CUSTOM', { targetUsd: v });
    void runDynamicProfitTargetWatcher().catch(()=>{});
    syncSniperUiControls();
  });

  $('#sniperSaveRulesBtn')?.addEventListener('click', () => {
    readRulesFromInputs();
    recordPlatformAudit('SNIPER_CONFIG', 'UPDATED_RULES', { minStrength: sniperExecConfig.minStrength, maxDailyLossUsd: sniperExecConfig.maxDailyLossUsd, marketScope: sniperExecConfig.marketScope });
    sniperScanCursor = 0;
    if(atTimer)void autoTradeCycle();
    toast('Sniper rules saved', 'Analysis scope: '+(sniperExecConfig.marketScope==='SELECTED'?(sniperExecConfig.selectedMarkets.join(', ')||'no markets selected'):sniperExecConfig.marketScope)+'. Applies to the next scan and new entries; existing positions remain managed.', 'ok');
  });

  ['#sniperStopAllBtn', '#topBarEmergencyStop', '#secStopAllBtn'].forEach((id) => {
    $(id)?.addEventListener('click', () => triggerEmergencyStopAll(id));
  });

  syncSniperUiControls();
}

/* ---------- 7. Specialist Views: Open Positions, Pending Orders, History, AI Intel, Backtest, Security ---------- */
function renderUnifiedOpenPositions() {
  const tbody = $('#unifiedOpenPosBody');
  if (!tbody) return;
  const ident = getActiveBrokerIdentity();
  const rows = [];

  if (ident.broker === 'mt5' && Array.isArray(state.mt5LivePositions)) {
    for (const p of state.mt5LivePositions) {
      const posKey = `mt5:${p.ticket}`;
      const gross = Number(p.profit || 0);
      const costs = Number(p.commission || 0) + Number(p.swap || 0) + Number(p.fee || 0);
      const net = Number(p.net_profit ?? (gross + costs));
      const costsKnown=p.costs_verified!==false;
      const targetVal = sniperExecConfig.perPositionTargets?.[posKey] ?? sniperExecConfig.netProfitTargetUsd;
      rows.push(`<tr>
        <td class="mono">MT5 #${escHtml(String(p.ticket))} <span class="badge ${ident.environment === 'real' ? 'sell' : 'buy'}">${ident.environment.toUpperCase()}</span></td>
        <td><b>${escHtml(p.symbol)}</b></td>
        <td><span class="badge ${p.side === 'BUY' ? 'buy' : 'sell'}">${escHtml(p.side)}</span></td>
        <td class="num mono">${Number(p.volume).toFixed(2)} lots</td>
        <td class="num mono">${escHtml(String(p.price))}</td>
        <td class="num mono">${escHtml(String(p.current_price ?? '—'))}</td>
        <td class="num mono ${gross >= 0 ? 'up' : 'down'}">${fmtMoney(gross, true)}</td>
        <td class="num mono">${costsKnown ? fmtMoney(costs, true) : '—'}</td>
        <td class="num mono ${costsKnown && net >= 0 ? 'up' : 'down'}"><b>${costsKnown ? fmtMoney(net, true) : 'Unverified'}</b></td>
        <td><input class="input sm mono" type="number" step="0.25" min="0.25" value="${Number(targetVal).toFixed(2)}" data-pos-target="${escHtml(posKey)}" style="width:84px"></td>
        <td class="right"><button class="btn danger sm" type="button" data-close-mt5-ticket="${escHtml(String(p.ticket))}">Close</button></td>
      </tr>`);
    }
  }
  for (const p of state.positions || []) {
    const posKey = `deriv:${p.contract_id || p.id}`;
    const pl = typeof posPnl === 'function' ? Number(posPnl(p) || 0) : 0;
    const targetVal = sniperExecConfig.perPositionTargets?.[posKey] ?? sniperExecConfig.netProfitTargetUsd;
    rows.push(`<tr>
      <td class="mono">DERIV #${escHtml(String(p.contract_id || p.id))}</td>
      <td><b>${escHtml(p.sym)}</b></td>
      <td><span class="badge ${p.side === 'BUY' ? 'buy' : 'sell'}">${escHtml(p.side)}</span></td>
      <td class="num mono">${fmtMoney(p.amt)}</td>
      <td class="num mono">${escHtml(String(p.entry ?? '—'))}</td>
      <td class="num mono">${escHtml(String(bySym[p.sym]?.p ?? '—'))}</td>
      <td class="num mono ${pl >= 0 ? 'up' : 'down'}">${fmtMoney(pl, true)}</td>
      <td class="num mono">$0.00</td>
      <td class="num mono ${pl >= 0 ? 'up' : 'down'}"><b>${fmtMoney(pl, true)}</b></td>
      <td><input class="input sm mono" type="number" step="0.25" min="0.25" value="${Number(targetVal).toFixed(2)}" data-pos-target="${escHtml(posKey)}" style="width:84px"></td>
      <td class="right"><button class="btn danger sm" type="button" data-close-app-pos="${escHtml(String(p.id))}">Close</button></td>
    </tr>`);
  }
  if(tbody.contains(document.activeElement) && document.activeElement?.matches('[data-pos-target]'))return;
  tbody.innerHTML = rows.length ? rows.join('') : '<tr><td colspan="11" class="faint center">No open positions on the active broker account.</td></tr>';
}

async function refreshAndRenderPendingOrders() {
  if (state.broker?.type === 'mt5') {
    const res = await bridge.bridgePendingOrders().catch(() => null);
    if (res && Array.isArray(res.list)) mt5PendingOrdersCache = res.list;
  } else {
    mt5PendingOrdersCache = [];
  }
  updateAccountTopBar();
  const tbody = $('#pendingOrdersBody');
  if (!tbody) return;
  if (!mt5PendingOrdersCache.length) {
    tbody.innerHTML = '<tr><td colspan="9" class="faint center">No active pending limit or stop orders.</td></tr>';
    return;
  }
  const env = state.broker?.account?.environment || 'demo';
  tbody.innerHTML = mt5PendingOrdersCache.map((o) => {
    const ts = o.time_setup ? new Date(o.time_setup * 1000).toISOString().replace('T', ' ').slice(0, 19) : '—';
    return `<tr>
      <td class="mono">#${escHtml(o.ticket)}</td>
      <td><b>${escHtml(o.symbol)}</b></td>
      <td><span class="badge ${o.side === 'BUY' ? 'buy' : 'sell'}">${escHtml(o.order_type)}</span></td>
      <td class="num mono">${Number(o.volume).toFixed(2)}</td>
      <td class="num mono">${escHtml(o.price_open)}</td>
      <td class="num mono">${escHtml(o.sl || '—')}</td>
      <td class="num mono">${escHtml(o.tp || '—')}</td>
      <td class="mono tiny">${ts}</td>
      <td class="right"><button class="btn danger sm" type="button" data-cancel-pending="${escHtml(o.ticket)}" data-pend-env="${escHtml(env)}">Cancel</button></td>
    </tr>`;
  }).join('');
}

async function renderUnifiedTradeHistory(syncBroker = false) {
  if(!syncBroker)renderExecutionJournal();
  if (syncBroker && state.broker?.type === 'mt5') {
    const historyIdentity=getActiveBrokerIdentity().authKey;
    const res = await bridge.bridgeDealsHistory(30).catch(() => null);
    if(getActiveBrokerIdentity().authKey!==historyIdentity)return;
    if (res && Array.isArray(res.deals)) {
      renderExecutionJournal(res);
      const entryCostsByPos = new Map();
      for (const d of res.deals) {
        if (d.entry_kind === 'IN' && Number(d.position_id) > 0) {
          const prev = entryCostsByPos.get(d.position_id) || 0;
          entryCostsByPos.set(d.position_id, prev + Number(d.commission || 0) + Number(d.swap || 0) + Number(d.fee || 0));
        }
      }
      mt5DealsHistoryCache = res.deals
        .filter((d) => d.entry_kind !== 'IN')
        .map((d) => {
          const extra = !d.entry_costs_included && Number(d.position_id) > 0 ? (entryCostsByPos.get(d.position_id) || 0) : 0;
          const gross = Number(d.profit || 0);
          const costs = Number(d.commission || 0) + Number(d.swap || 0) + Number(d.fee || 0) + extra;
          return { ...d, _aggCosts: costs, _aggNet: Number((gross + costs).toFixed(2)) };
        });
    }
  }
  const combined = [];
  for (const d of mt5DealsHistoryCache) {
    const gross = Number(d.profit || 0);
    const costs = d._aggCosts != null ? d._aggCosts : (Number(d.commission || 0) + Number(d.swap || 0) + Number(d.fee || 0));
    combined.push({
      tsMs: (d.time || 0) * 1000,
      source: `MT5 Deal #${d.deal}`,
      symbol: d.symbol,
      side: d.side,
      size: `${Number(d.volume).toFixed(2)} lots`,
      price: d.price,
      gross,
      costs,
      net: d._aggNet != null ? d._aggNet : Number(d.net_profit ?? (gross + costs)),
    });
  }
  for (const h of state.history || []) {
    const gross = Number(h.grossPl ?? h.pl ?? 0);
    /* App / Deriv rows without recorded costs show N/A, never an invented $0.00 commission. */
    const costs = h.costs == null || !Number.isFinite(Number(h.costs)) ? null : Number(h.costs);
    const net = Number(h.pl ?? (gross + (costs || 0)));
    combined.push({
      tsMs: h.closedAt || h.t || Date.now(),
      source: h.reason || 'Workspace',
      symbol: h.sym || h.symbol || '—',
      side: h.side || '—',
      size: typeof h.amt === 'number' ? fmtMoney(h.amt) : String(h.amt || '—'),
      price: h.exit ?? h.entry ?? '—',
      gross,
      costs,
      net,
    });
  }
  combined.sort((a, b) => b.tsMs - a.tsMs);

  const wins = combined.filter((x) => x.net > 0);
  const losses = combined.filter((x) => x.net < 0);
  const grossWinSum = wins.reduce((s, x) => s + x.net, 0);
  const grossLossSum = Math.abs(losses.reduce((s, x) => s + x.net, 0));
  const netSum = combined.reduce((s, x) => s + x.net, 0);

  if ($('#thCount')) $('#thCount').textContent = String(combined.length);
  if ($('#thWinRate')) $('#thWinRate').textContent = combined.length ? `${((wins.length / combined.length) * 100).toFixed(1)}%` : '—';
  if ($('#thProfitFactor')) $('#thProfitFactor').textContent = grossLossSum > 0 ? (grossWinSum / grossLossSum).toFixed(2) : (wins.length ? '∞' : '—');
  if ($('#thNetPl')) {
    $('#thNetPl').textContent = fmtMoney(netSum, true);
    $('#thNetPl').className = 'value ' + (netSum > 0 ? 'up' : netSum < 0 ? 'down' : '');
  }

  const tbody = $('#unifiedHistBody');
  if (!tbody) return;
  if (!combined.length) {
    tbody.innerHTML = '<tr><td colspan="9" class="faint center">No closed trade executions recorded yet.</td></tr>';
    return;
  }
  tbody.innerHTML = combined.slice(0, 150).map((r) => {
    const ts = new Date(r.tsMs).toISOString().replace('T', ' ').slice(0, 19);
    return `<tr>
      <td class="mono tiny">${ts}</td>
      <td class="tiny">${escHtml(r.source)}</td>
      <td><b>${escHtml(r.symbol)}</b></td>
      <td><span class="badge ${r.side === 'BUY' ? 'buy' : r.side === 'SELL' ? 'sell' : 'gray'}">${escHtml(r.side)}</span></td>
      <td class="num mono">${escHtml(r.size)}</td>
      <td class="num mono">${escHtml(String(r.price))}</td>
      <td class="num mono ${r.gross >= 0 ? 'up' : 'down'}">${fmtMoney(r.gross, true)}</td>
      <td class="num mono">${r.costs == null ? 'N/A' : fmtMoney(r.costs, true)}</td>
      <td class="num mono ${r.net >= 0 ? 'up' : 'down'}"><b>${fmtMoney(r.net, true)}</b></td>
    </tr>`;
  }).join('');
}

async function refreshMarketIntelligenceView() {
  const sym = $('#intelSymSelect')?.value || 'XAU/USD';
  const I = bySym[sym];
  if ($('#intelInterpretation')) $('#intelInterpretation').textContent = `Synthesizing multi-timeframe facts & scenarios for ${sym}…`;
  try {
    let cached = lastMtfConfluenceBySym[sym];
    if (!cached || Date.now() - cached.atMs > 60_000) {
      const { source, histories, errors } = await fetchMultiTimeframeCandles(sym);
      /* One validated seven-timeframe contract shared with the Signal Analyzer: no silent
         resampling from lower timeframes and no empty series substituted for a failed feed. */
      cached = { mtf: buildMultiTimeframeAnalysis({ symbol: sym, histories, errors, nowMs: Date.now() }), source, atMs: Date.now() };
      lastMtfConfluenceBySym[sym] = cached;
    }
    const brief = buildMarketIntelligenceBrief({
      symbol: sym,
      quote: I && I.p != null ? { mid: I.p, bid: I.bid ?? I.p, ask: I.ask ?? I.p, tsMs: I.tickAt || Date.now() } : null,
      mtf: cached.mtf,
      calendarEvents: getActiveCalendarList(),
      headlines: state.newsItems || [],
      dataSource: cached.source,
    });
    if ($('#intelFreshBadge')) {
      $('#intelFreshBadge').textContent = brief.freshness;
      $('#intelFreshBadge').className = 'badge ' + (brief.freshness.startsWith('LIVE') ? 'buy' : 'wait');
    }
    if ($('#intelVerdictBadge')) {
      $('#intelVerdictBadge').textContent = `${brief.verdict} (${brief.qualityScore}/100)`;
      $('#intelVerdictBadge').className = 'badge ' + (brief.verdict === 'BUY' ? 'buy' : brief.verdict === 'SELL' ? 'sell' : 'gold');
    }
    if ($('#intelFactsList')) {
      $('#intelFactsList').innerHTML = brief.observedFacts.map((f) => `<li>${escHtml(f)}</li>`).join('');
    }
    if ($('#intelInterpretation')) $('#intelInterpretation').textContent = brief.interpretation;
    if ($('#intelLimitations')) $('#intelLimitations').textContent = `Source: ${brief.dataSource} · ${brief.limitations}`;
    if ($('#intelBullish')) $('#intelBullish').textContent = brief.bullishScenario;
    if ($('#intelBearish')) $('#intelBearish').textContent = brief.bearishScenario;
  } catch (e) {
    if ($('#intelInterpretation')) $('#intelInterpretation').textContent = `Intelligence synthesis unavailable: ${e.message || e}`;
  }
}

async function runHistoricalStrategyBacktest() {
  const sym = $('#btSymSelect')?.value || 'XAU/USD';
  const gran = Number($('#btTfSelect')?.value || 300);
  const minScore = Number($('#btMinScore')?.value || 65);
  const riskUsd = Math.max(1, Number($('#btRiskUsd')?.value || 10));
  const costUsd = Math.max(0, Number($('#btCostUsd')?.value || 0.25));
  const dCode = (INSTRUMENT_MAP[sym] || {}).deriv;
  if ($('#btDisclaimer')) $('#btDisclaimer').textContent = `Fetching real historical candles for ${sym}…`;
  try {
    let candles = [];
    if (state.broker?.type === 'mt5') {
      const tfName = gran === 900 ? 'M15' : gran === 3600 ? 'H1' : 'M5';
      const r = await bridge.bridgeHistory(sym.replace('/', ''), tfName, 300).catch(() => null);
      candles = r?.candles || [];
    }
    if (candles.length < 80 && dCode) {
      if (candleHistory && typeof candleHistory.fetchCandlesByCode === 'function') {
        const res = await candleHistory.fetchCandlesByCode(dCode, gran, 300).catch(() => null);
        candles = Array.isArray(res) ? res : (res?.candles || []);
      }
      if (candles.length < 80) {
        /* Fallback: the server-validated history endpoint (the former market-candles URL had no server route). */
        const j = await historyCandles(sym, gran, 300, { acrossClosures: true, browser: false }).catch(() => null);
        if (Array.isArray(j?.candles)) candles = j.candles;
      }
    }
    if (candles.length < 80) throw new Error(`Fewer than 80 historical candles returned for ${sym}.`);

    let equity = 0, peak = 0, maxDd = 0, wins = 0, losses = 0, grossWin = 0, grossLoss = 0;
    const eqSeries = [0];
    for (let i = 55; i < candles.length - 4; i++) {
      const slice = candles.slice(i - 55, i + 1);
      const res = evaluateSingleTimeframe(slice, 'BT');
      if (!res.available || (res.direction !== 'BUY' && res.direction !== 'SELL') || res.score < minScore) continue;
      const atr = res.indicators?.atr || 0;
      if (!(atr > 0)) continue;
      const entry = candles[i + 1].open;
      const dir = res.direction === 'BUY' ? 1 : -1;
      const slDist = atr * 1.2;
      const tpDist = atr * 1.8; // 1.5 R:R
      let outcomeR = 0;
      let resolved = false;
      for (let j = i + 1; j < Math.min(candles.length, i + 12); j++) {
        const bar = candles[j];
        const hitSl = dir === 1 ? bar.low <= entry - slDist : bar.high >= entry + slDist;
        const hitTp = dir === 1 ? bar.high >= entry + tpDist : bar.low <= entry - tpDist;
        if (hitSl && hitTp) { outcomeR = -1; resolved = true; break; } // conservative bar-intrabar assumption
        if (hitSl) { outcomeR = -1; resolved = true; break; }
        if (hitTp) { outcomeR = 1.5; resolved = true; break; }
      }
      if (!resolved) {
        const exitPx = candles[Math.min(candles.length - 1, i + 11)].close;
        outcomeR = ((exitPx - entry) * dir) / slDist;
      }
      const netPl = outcomeR * riskUsd - costUsd;
      equity += netPl;
      if (equity > peak) peak = equity;
      if (peak - equity > maxDd) maxDd = peak - equity;
      if (netPl > 0) { wins++; grossWin += netPl; } else { losses++; grossLoss += Math.abs(netPl); }
      eqSeries.push(equity);
      i += 3; // non-overlapping cooldown
    }

    const total = wins + losses;
    if ($('#btTrades')) $('#btTrades').textContent = String(total);
    if ($('#btBarsMeta')) $('#btBarsMeta').textContent = `${candles.length} real bars replayed`;
    if ($('#btWinRate')) $('#btWinRate').textContent = total ? `${((wins / total) * 100).toFixed(1)}%` : '0%';
    if ($('#btPf')) $('#btPf').textContent = grossLoss > 0 ? (grossWin / grossLoss).toFixed(2) : (wins ? '∞' : '0.00');
    if ($('#btExpectancy')) $('#btExpectancy').textContent = `Expectancy: ${total ? fmtMoney(equity / total, true) : '—'}/trade`;
    if ($('#btMaxDd')) $('#btMaxDd').textContent = fmtMoney(-maxDd);
    if ($('#btNetPl')) $('#btNetPl').textContent = `Net P&L: ${fmtMoney(equity, true)}`;
    if ($('#btDisclaimer')) $('#btDisclaimer').textContent = `Walk-forward replay on ${candles.length} verified ${sym} candles with $${costUsd.toFixed(2)}/trade cost deducted. Historical simulation — not a guarantee of live results.`;

    const cvs = $('#btEquityCanvas');
    if (cvs && cvs.getContext) {
      const ctx = cvs.getContext('2d');
      const w = (cvs.width = cvs.clientWidth || 640);
      const h = (cvs.height = 200);
      ctx.clearRect(0, 0, w, h);
      const minV = Math.min(...eqSeries, 0);
      const maxV = Math.max(...eqSeries, 1);
      const span = maxV - minV || 1;
      ctx.strokeStyle = equity >= 0 ? '#2ecc8f' : '#f0616d';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      eqSeries.forEach((v, idx) => {
        const x = (idx / Math.max(1, eqSeries.length - 1)) * (w - 24) + 12;
        const y = h - 16 - ((v - minV) / span) * (h - 32);
        if (idx === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      });
      ctx.stroke();
    }
  } catch (e) {
    if ($('#btDisclaimer')) $('#btDisclaimer').textContent = `Backtest error: ${e.message || e}`;
  }
}

function renderSecurityAuditView() {
  const tbody = $('#securityAuditBody');
  if (!tbody) return;
  const events = sniperRuntime.auditEvents;
  if (!events.length) {
    tbody.innerHTML = '<tr><td colspan="5" class="faint center">No security or execution events recorded in this session yet.</td></tr>';
    return;
  }
  tbody.innerHTML = events.slice(0, 120).map((ev) => {
    const ts = ev.tsIso.replace('T', ' ').slice(0, 19);
    const det = JSON.stringify(ev.detail || {});
    return `<tr>
      <td class="mono tiny">${escHtml(ts)}</td>
      <td class="tiny">${escHtml(ev.actor)}</td>
      <td><span class="badge ${ev.category.includes('STOP') || ev.category.includes('ERROR') ? 'sell' : ev.category.includes('EXECUTION') || ev.category.includes('CLOSE') ? 'buy' : 'gold'}">${escHtml(ev.category)}</span></td>
      <td><b>${escHtml(ev.action)}</b></td>
      <td class="tiny mono faint" style="max-width:440px;overflow:hidden;text-overflow:ellipsis">${escHtml(det)}</td>
    </tr>`;
  }).join('');
}

function initSpecialistViewsAndSettingsNav() {
  $('#openPosRefreshBtn')?.addEventListener('click', async () => {
    if (state.broker?.type === 'mt5') await refreshMt5Snapshot(false);
    renderUnifiedOpenPositions();
  });
  $('#unifiedOpenPosBody')?.addEventListener('change', (e) => {
    const inp = e.target.closest('[data-pos-target]');
    if (!inp) return;
    const key = inp.dataset.posTarget;
    const val = Math.max(0.25, Number(inp.value) || sniperExecConfig.netProfitTargetUsd);
    inp.value = val.toFixed(2);
    sniperExecConfig.perPositionTargets[key] = val;
    saveSniperExecConfig();
    recordPlatformAudit('POSITION_PROFIT_TARGET', 'OVERRIDE_NET_TARGET', { position: key, targetUsd: val });
    void runDynamicProfitTargetWatcher().catch(()=>{});
    toast('Position net target updated', `${key} will auto-close at +$${val.toFixed(2)} net profit when Auto-Close is enabled.`, 'ok');
  });
  $('#unifiedOpenPosBody')?.addEventListener('click', async (e) => {
    const mt5Btn = e.target.closest('[data-close-mt5-ticket]');
    if (mt5Btn && typeof closeMt5BrokerPosition === 'function') {
      const tk = Number(mt5Btn.dataset.closeMt5Ticket);
      const posObj = (state.mt5LivePositions || []).find((x) => Number(x.ticket) === tk) || { ticket: tk };
      await closeMt5BrokerPosition(posObj, false);
      renderUnifiedOpenPositions();
      return;
    }
    const appBtn = e.target.closest('[data-close-app-pos]');
    if (appBtn && typeof closePosition === 'function') {
      await closePosition(appBtn.dataset.closeAppPos, 'manual');
      renderUnifiedOpenPositions();
    }
  });

  $('#pendingRefreshBtn')?.addEventListener('click', () => refreshAndRenderPendingOrders());
  $('#pendingOrdersBody')?.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-cancel-pending]');
    if (!btn) return;
    const ticket = Number(btn.dataset.cancelPending);
    const environment = btn.dataset.pendEnv || 'demo';
    btn.disabled = true;
    try {
      const res = await bridge.cancelBridgePendingOrder({ ticket, environment, manualConfirmed: true });
      if (res?.type !== 'pending_cancelled') throw new Error(res?.message || 'Cancel rejected');
      recordPlatformAudit('PENDING_CANCEL', 'MT5_CANCELLED', { ticket, environment });
      toast('Pending order cancelled', `MT5 order #${ticket} removed.`, 'ok');
      await refreshAndRenderPendingOrders();
    } catch (err) {
      toast('Cancel failed', String(err.message || err), 'err');
      btn.disabled = false;
    }
  });

  $('#histSyncBrokerBtn')?.addEventListener('click', () => renderUnifiedTradeHistory(true));
  $('#histExportCsvBtn')?.addEventListener('click', () => {
    const rows = [['Time_UTC', 'Source', 'Symbol', 'Side', 'Net_PL_USD']];
    (state.history || []).forEach((h) => rows.push([new Date(h.closedAt || Date.now()).toISOString(), h.reason || 'Workspace', h.sym || '', h.side || '', String(h.pl || 0)]));
    const blob = new Blob([rows.map((r) => r.join(',')).join('\n')], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `shelricktech-trade-history-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
  });

  $('#intelRefreshBtn')?.addEventListener('click', () => refreshMarketIntelligenceView());
  $('#intelSymSelect')?.addEventListener('change', () => refreshMarketIntelligenceView());
  $('#btRunBtn')?.addEventListener('click', () => runHistoricalStrategyBacktest());

  $('#secExportAuditBtn')?.addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(sniperRuntime.auditEvents, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `shelricktech-audit-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
  });

  const settingsPanels = initSettingsPanels(document);
  $('#settingsSubnav')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-set-jump]');
    if (!btn) return;
    settingsPanels?.select(btn.dataset.setJump);
    if(btn.dataset.setJump==='settingsSystemUpdates')ensureSystemUpdates()?.open();
    $$('#settingsSubnav .chip').forEach((c) => c.classList.toggle('active', c === btn));
    const el = document.getElementById(btn.dataset.setJump);
    if (el && el.scrollIntoView) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
}

try {
  initNotificationCentreUi();
  initManualTicketEnhancements();
  $$('[data-demo-loss-override]').forEach(input=>input.addEventListener('change',changeDemoDailyLossOverride));
  initMtfConfluenceUi();
  initSniperAndProfitTargetEngine();
  initSpecialistViewsAndSettingsNav();
  updateAccountTopBar();
  setInterval(() => {
    try {
      updateAccountTopBar();
      if (state.view === 'trade') refreshTicketSupervisorBanner();
      if (state.view === 'positions') renderUnifiedOpenPositions();
      paintSniperRuntimeStatus();
      runDynamicProfitTargetWatcher().catch(() => {});
    } catch {}
  }, 2000);
} catch (initErr) {
  safeConsoleError('Institutional controller init error:', initErr);
}



/* Authentication controls: mode changes never reuse a password/session. */
function clearMt5AuthView(){
  document.querySelectorAll('[data-mt5-session-consent]').forEach(node=>node.checked=false);
  mt5DealsHistoryCache=[];executionJournalRows=[];
  mt5SnapshotEpoch++;
  if(state.broker?.type==='mt5'){state.broker=null;state.balance=null;}
  state.connections.mt5=false;state.mt5LivePositions=null;state.mt5LastSnapshotAt=null;state.mt5SnapshotFailed=true;
  sniperExecConfig.execEnabled=false;sniperExecConfig.autoProfitCloseEnabled=false;saveSniperExecConfig();
  if(typeof disableAutoTrade==='function')disableAutoTrade('off','MT5 account disconnected or mode changed');
  updateAccountTopBar();updateSessionInfo();updateKpis();
}
document.querySelectorAll('[data-mt5-password-toggle]').forEach(button=>{button.onclick=()=>{
  const field=document.getElementById(button.dataset.mt5PasswordToggle);if(!field)return;
  field.type=field.type==='password'?'text':'password';button.textContent=field.type==='password'?'Show password':'Hide password';
};});
document.querySelectorAll('[data-mt5-account-mode]').forEach(select=>{select.onchange=()=>{
  document.querySelectorAll('[data-mt5-account-mode]').forEach(other=>{other.value=select.value;});
  bridge.disconnectBridge('account mode changed');clearMt5Session();clearMt5AuthView();
  ['exnessPass','mt5Pass','exnessLogin','mt5Login','exnessServer','mt5Server'].forEach(id=>{const field=document.getElementById(id);if(field)field.value='';});
  clearMt5AuthBridgeToken();
};});
const mt5AuthDisconnect=document.getElementById('mt5AuthDisconnect');
if(mt5AuthDisconnect)mt5AuthDisconnect.onclick=()=>{bridge.disconnectBridge('owner disconnected');clearMt5Session();clearMt5AuthView();
  ['exnessPass','mt5Pass'].forEach(id=>{const field=document.getElementById(id);if(field)field.value='';});
  clearMt5AuthBridgeToken();
  const result=document.getElementById('mt5AuthResult');if(result)result.textContent='Disconnected. Trading disarmed.';
};

bridge.onBridgeStatus((status)=>{
  if((status==='not_running'||status==='error')&&state.broker?.type==='mt5')clearMt5AuthView();
  connUI();
});

function renderExecutionJournal(history=null){
  const box=$('#executionJournalSummary');if(!box)return;
  let saved=[];try{saved=JSON.parse(localStorage.getItem(JOURNAL_KEY)||'[]');}catch(_){}
  const account=state.broker?.type==='mt5'?state.broker.account:null;
  if(!account?.journal_account_key){box.textContent='Connect an updated local MT5 bridge and sync broker history. No profitability claim is made.';executionJournalRows=[];return;}
  executionJournalRows=reconcileEntries(Array.isArray(saved)?saved:[],{deals:history?.deals||[],
    truncated:history?.truncated===true,openPositions:history?state.mt5LivePositions:null,
    accountKey:history?.journal_account_key||account.journal_account_key,environment:account.environment});
  if(history&&history.journal_account_key!==account.journal_account_key){box.textContent='Account changed during history sync; sync again.';executionJournalRows=[];return;}
  const groups=new Map();
  for(const row of executionJournalRows){const key=[row.symbol,row.side,row.strategyVersion||'manual',row.timeframe||'manual',row.currency].join(' | ');if(!groups.has(key))groups.set(key,[]);groups.get(key).push(row);}
  const display=rows=>{const st=journalStats(rows);return `${st.count} complete closed positions · ${st.unverified} open/partial/unverified · observed win rate ${st.winRate===null?'unknown':(st.winRate*100).toFixed(1)+'%'} · average win/loss ${st.averageWin===null?'unknown':st.averageWin.toFixed(2)} / ${st.averageLoss===null?'unknown':st.averageLoss.toFixed(2)} · profit factor ${st.profitFactor===null?'not estimable':st.profitFactor.toFixed(2)} · net expectancy ${st.expectancy===null?'unknown':st.expectancy.toFixed(2)} per position · mean R ${st.meanR===null?'unknown':st.meanR.toFixed(2)} · max closed-sample drawdown ${st.maxDrawdown.toFixed(2)} · longest loss streak ${st.maxLossStreak}. ${st.evidence}`;};
  // Never aggregate different currencies, markets, directions or strategy versions.
  box.textContent=groups.size?[...groups].map(([key,rows])=>key+'\n'+display(rows)).join('\n\n'):'No linked confirmed app entries yet. Manual entries are marked unattributed; missing costs/history are never scored as zero.';
}
const executionJournalExport=$('#executionJournalExport');
if(executionJournalExport)executionJournalExport.onclick=()=>{
  const blob=new Blob([journalCsv(executionJournalRows)],{type:'text/csv;charset=utf-8'});
  const url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download='execution-quality-journal.csv';link.click();URL.revokeObjectURL(url);
};

function mountLocalPaperReplay() {
  if ($('#localSyntheticPaperReplay')) return;
  let replayPanel = null;
  if (isPrivateBridgePage() && !isCloudflareReadonlyMode()) {
    const host = document.createElement('section'); host.className = 'card'; host.id = 'localSyntheticPaperReplay';
    host.setAttribute('aria-label', 'PAPER TRADE synthetic replay — not live market paper trading');
    $('#settingsToolPanels')?.append(host);
    replayPanel = mountPaperReplayPanel({root:host,request:(path,options={}) => api(path,options)});
    window.addEventListener('pagehide', () => replayPanel?.dispose(), {once:true});
  }
}

// Public-market SIMULATION is independent of broker/account and synthetic replay controls.
if ((isPrivateBridgePage() || ['localhost','127.0.0.1','[::1]'].includes(location.hostname)) && !isCloudflareReadonlyMode()) {
  const simulationParent=document.getElementById('settingsToolPanels');
  if(simulationParent){
    const host=document.createElement('section');host.className='card';host.id='sniperPublicSimulation';
    simulationParent.append(host);
    const simulationPanel=mountSniperSimulationPanel({root:host,request:(path,options={})=>api(path,options)});
    window.addEventListener('pagehide',()=>simulationPanel.dispose(),{once:true});
  }
}

/* Startup marker for the guard script in index.html: reaching this line means
   the whole module evaluated without throwing. Keep it the LAST statement. */
// Mount analysis independently from the unavailable execution deck. No broker mutation API.
initializeRestoredDemoSniper(); // Legacy lifecycle name; read-only analysis ONLY.
const exnessAccountPanel=mountExnessAccountStatus({root:document.getElementById('exnessAccountStatus'),status:bridge.bridgeStatus});
window.addEventListener('pagehide',()=>exnessAccountPanel?.dispose(),{once:true});
// Independent local Exness DEMO consent. Does not arm legacy automation or open
// generic execution/closure gates. Never restore this controller from storage.
/* Exness DEMO auto-entry is intentionally not mounted in this release. */

mountLocalPaperReplay();
initHybridMonitor();
// Exness-only account-verification presentation. Backend and transports enforce this independently.
if(!BROKER_SCOPE.derivConnectivity){
for(const selector of ['#authTabDeriv','#derivLoginBtn','.conn-btn[data-conn="deriv"]'])for(const node of document.querySelectorAll(selector)){node.disabled=true;node.setAttribute('aria-disabled','true');node.title='Deriv connectivity: DISABLED';}
for(const selector of ['#authPaneDeriv','#dmt5Card']){const node=document.querySelector(selector);if(node){node.hidden=true;node.setAttribute('inert','');}}
if(['localhost','127.0.0.1','[::1]'].includes(location.hostname))document.getElementById('authTabMt5')?.click();
}
{const node=document.querySelector('#exnessDemoAutoEntry');if(node){node.hidden=true;node.setAttribute('inert','');}}

platformWorkspace=initPlatformWorkspace(); // Read-only platform diagnostics across all application domains.

/* Actual sign-in recovery UI: isolated token auth + diagnostics only. The broker
   password and account form are never inspector inputs; no login/rebind/retry path. */
mountMt5IdentityInspector({
  root:document.getElementById('mt5IdentityInspector'),
  inspect:bridge.inspectBridgeIdentity,
  getConnectEvidence:bridge.lastConnectEvidence,
  pageBuildId:document.querySelector('meta[name="aurum-build"]')?.content||'',
  getUrl:()=>(($('#mt5Url')||{}).value||bridge.localBridgeWs()),
  getToken:async()=>{
    /* On the PC loopback page, wait for the existing same-origin bootstrap.
       Manual entry remains a fallback; hosted pages never start that bootstrap. */
    await localBridgeHydration;
    return enteredMt5BridgeToken();
  },
  isHosted:isCloudflareHostedApp,
  fields:[document.getElementById('mt5AuthBridgeToken'),document.getElementById('mt5Token'),document.getElementById('mt5Url'),document.getElementById('exnessAccountMode')],
  timeoutMs:6000
});

/* ================================================================
   COMMAND CENTRE HEADER (redesign): EAT clock, Refresh All, and the
   overview strip's derived counters. Appended at end-of-file so the
   rollback manifest's frozen woven adaptations stay byte-identical;
   the strip wrapper only appends to the text the base painter wrote.
   ================================================================ */
function eatClockText(nowMs = Date.now()) {
  try {
    const d = new Date(nowMs);
    const time = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Nairobi', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).format(d);
    const date = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Nairobi', weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' }).format(d);
    return time + ' EAT \u00b7 ' + date;
  } catch { return 'EAT \u2014'; }
}
let eatClockTimer=null;
function paintEatClock(){try{const el=document.getElementById('eatClock');if(el)el.textContent=eatClockText(Date.now());}catch(_e){}}
let mccRefreshing=false; /* Refresh All in-flight guard: one refresh cycle at a time */
async function refreshAllSurfaces(){
  if(mccRefreshing)return; mccRefreshing=true;
  const btn=document.getElementById('mccRefreshAll'); if(btn){btn.disabled=true;btn.textContent='Refreshing\u2026';}
  const done=[];
  try{
    const sc=ensureSniperCommand(); if(sc&&sc.refresh){sc.refresh();done.push('Sniper scanner');}
    try{await mktScanRefresh(true);done.push('Market scan');}catch(_e){/* the scan state reports its own failure */}
    refreshCommandCentre(); renderConnectionSummary(); paintSniperCommandStrip();
    toast('Refresh All',done.length?('Refreshed: '+done.join(', ')+'.'):'Nothing could be refreshed yet.',done.length?'ok':'err');
  }catch(e){toast('Refresh All failed',String(e&&e.message||e).slice(0,160),'err');}
  finally{mccRefreshing=false;const b2=document.getElementById('mccRefreshAll');if(b2){b2.disabled=false;b2.textContent='Refresh All';}}
}
try{
  const basePaintStrip=paintSniperCommandStrip;
  paintSniperCommandStrip=function(){
    basePaintStrip();
    try{
      const countsEl=document.getElementById('sccStripCounts');
      if(!countsEl||!sniperCommand||countsEl.textContent.includes('Valid analysis'))return;
      const sc=sniperCommand.store.getSnapshot().scanner,now=Date.now();
      const t={BUY:0,SELL:0,WAIT:0,DELAYED:0};
      for(const r of sc.rows){try{const st=sniperRowStatus(r,now);if(st in t)t[st]++;}catch(_e){}}
      countsEl.textContent+=' \u00b7 Valid analysis '+(t.BUY+t.SELL+t.WAIT)+' \u00b7 Active opportunities '+(t.BUY+t.SELL)+' \u00b7 Delayed '+t.DELAYED;
    }catch(_e){}
  };
}catch(_e){}
try{paintEatClock();eatClockTimer=setInterval(paintEatClock,1000);const rb=document.getElementById('mccRefreshAll');if(rb)rb.addEventListener('click',()=>{void refreshAllSurfaces();});}catch(_e){}

/* Startup marker for the guard script in index.html: reaching this line means
   the whole module evaluated without throwing. Keep it the LAST statement. */
window.__aurumAppStarted=true;
