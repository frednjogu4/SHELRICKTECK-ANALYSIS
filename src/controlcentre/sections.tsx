/*
 * Settings & Control Centre — data, analysis and system-information sections.
 * Analysis and education only. BUY / SELL / WAIT are research classifications,
 * never instructions; every risk figure here is a labelled SIMULATION.
 */
import { useMemo, useState } from 'react';
import { PaperSection } from '../settingscentre/SettingsCentre.tsx';
import type { ScNav } from '../settingscentre/SettingsCentre.tsx';
import { SIGNAL_TFS, type SignalTf } from '../paper/config.ts';
import { TFS } from '../strategy/types.ts';
import { TECH_GROUPS } from '../intel/technical.ts';
import { LOOKAHEAD_H, REFRESH_CHOICES, RETENTION_DAYS, RETENTION_MAX } from '../intel/settings.ts';
import { CHART_TYPE_LABEL, CHART_TYPES, GRID_LABEL, GRID_PANES, GRIDS, TF_IDS } from '../chartdesk/types.ts';
import { LOG_MAX, SIGNAL_LIST_TFS } from './config.ts';
import { ago, Empty, feedState, fmt, isoMs, NumberRow, PaperNum, setIn, Unavailable, type SectionProps } from './common.tsx';
import { Card, KV, LegacySlot, Pill, Row, Select, Switch, toneOf, type Tone } from './ui.tsx';

function Head({ title, sub }: { title: string; sub: string }) {
  return <div className="cc-section-head"><h2>{title}</h2><p>{sub}</p></div>;
}
type NavProps = SectionProps & { nav: ScNav };

/* ================================================================ market data */
export function MarketDataSection({ snap, store, nav }: NavProps) {
  const p = snap.paper;
  const f = store.deps.feed(), feed = feedState(snap, store);
  const symbols = p ? [...new Set([...p.cfg.scanner.instruments, ...p.cfg.general.defaultInstruments])] : [];
  return (
    <>
      <Head title="Market Data Connections" sub="Where prices come from and how fresh they are. A quote is LIVE only within 15 s of its observation; older quotes are DELAYED or STALE, and missing ones UNAVAILABLE." />
      <Card title="Price feed" icon="plug">
        <KV rows={[
          ['Feed status', <Pill key="f" tone={feed.tone}>{feed.text}</Pill>], ['Provider', 'App price stream (Deriv public feed) · MT5 bridge when connected'],
          ['Last update', f.lastTickAt ? `${fmt(snap, f.lastTickAt, true)} (${ago(f.lastTickAt, snap.now)})` : 'No tick in this visit'],
          ['MT5 bridge', store.deps.mt5Ready() ? 'Connected (read-only candles)' : 'Not connected'],
          ['Feed symbols (server)', snap.runtime.facts.symbols === null ? 'N/A' : String(snap.runtime.facts.symbols)],
          ['History budget', p?.status.budget ?? 'N/A']
        ]} />
      </Card>
      <Card title="Instrument freshness" icon="plug" sub="Observed quotes only. A delayed or cached quote is never labelled live.">
        {symbols.length ? (
          <div className="cc-table-wrap">
            <table className="cc-table">
              <thead><tr><th>Instrument</th><th>State</th><th>Price</th><th>Observed</th><th>Provider</th></tr></thead>
              <tbody>{symbols.map(s => { const q = store.deps.quote(s); return (
                <tr key={s}><td><b>{s}</b></td><td><Pill tone={toneOf(q?.state ?? 'UNAVAILABLE')}>{q?.state ?? 'UNAVAILABLE'}</Pill></td><td className="mono">{q && q.price !== null ? String(q.price) : 'N/A'}</td><td>{q && q.at ? ago(q.at, snap.now) : '—'}</td><td>{q?.provider || '—'}</td></tr>
              ); })}</tbody>
            </table>
          </div>
        ) : <Empty>The paper engine is not available, so instrument freshness cannot be read.</Empty>}
      </Card>
      {p && store.deps.paper && <div className="cc-embed"><PaperSection snap={{ ...p, section: 'marketData' }} store={store.deps.paper} nav={nav} /></div>}
      <Card title="Provider diagnostics" icon="activity" collapsible>
        <LegacySlot ids={['settingsConnections']} host={store.deps.host} park={store.deps.park} title="Provider diagnostics" />
      </Card>
    </>
  );
}

/* ================================================================ scanner */
export function ScannerSection({ snap, store, nav }: NavProps) {
  const p = snap.paper;
  return (
    <>
      <Head title="Market Scanner" sub="Automatic scanning, watchlist, categories, timeframes and alert preferences of the scanner engine. Changes are validated and staged until Save." />
      <Card title="Timeframes" icon="radar" sub="The scanner engine computes D1, H4, H2, M15, M5 and M1 from real candles.">
        <div className="cc-chips">
          {(['D1', 'H4', 'H2', 'H1', 'M15', 'M5', 'M1'] as const).map(t => {
            const supported = (SIGNAL_TFS as readonly string[]).includes(t);
            const on = supported && p ? p.cfg.timeframes[t as SignalTf].enabled : false;
            return <Pill key={t} tone={!supported ? 'bad' : on ? 'good' : ''} title={supported ? '' : '1H is not computed by the scanner engine; 1H charts are available in the Chart Desk.'}>{t === 'H1' ? '1H' : t}: {supported ? (on ? 'ON' : 'OFF') : 'NOT AVAILABLE'}</Pill>;
          })}
        </div>
        <p className="cc-note">1H is not offered by the scanner (it is not substituted with another timeframe). Enable or disable timeframes and set their thresholds under Signal &amp; Alert.</p>
      </Card>
      {p && store.deps.paper ? <div className="cc-embed"><PaperSection snap={{ ...p, section: 'scanner' }} store={store.deps.paper} nav={nav} /></div> : <Unavailable what="Scanner" why="The paper engine could not start in this browser." />}
    </>
  );
}

/* ================================================================ AI */
export function AiSection({ snap, store }: SectionProps) {
  const s = snap.intel;
  if (!s) return <><Head title="AI Market Intelligence" sub="" /><Unavailable what="AI settings" why="The AI Market Intelligence settings could not be read." /></>;
  const toggleList = <T extends string>(list: readonly T[], v: T): T[] => (list.includes(v) ? list.filter(x => x !== v) : [...list, v]);
  const log = store.deps.intel?.log() ?? [];
  return (
    <>
      <Head title="AI Market Intelligence" sub="Which evidence the AI Market Intelligence centre analyses and how it explains it. Conclusions stay traceable to data; BUY / SELL / WAIT are informational research classifications, not instructions." />
      <Card title="Analysis components" icon="spark">
        <Row label="Timeframes analysed" hint="Multi-timeframe analysis uses real candles of each timeframe (H3 is a real 3-hour series).">
          <div className="cc-chips">{TFS.map(t => <button key={t} type="button" className={`cc-chip${s.tfs.includes(t) ? ' on' : ''}`} aria-pressed={s.tfs.includes(t)} onClick={() => store.editIntel({ tfs: toggleList(s.tfs, t) })}>{t}</button>)}</div>
        </Row>
        <Row label="Indicator groups" hint="Trend, momentum, volatility, market structure and smart-money evidence.">
          <div className="cc-chips">{TECH_GROUPS.map(g => <button key={g} type="button" className={`cc-chip${s.groups.includes(g) ? ' on' : ''}`} aria-pressed={s.groups.includes(g)} onClick={() => store.editIntel({ groups: toggleList(s.groups, g) })}>{g}</button>)}</div>
        </Row>
        <Row label="News & events: impact levels"><div className="cc-chips">{['High', 'Medium', 'Low'].map(i => <button key={i} type="button" className={`cc-chip${s.impacts.includes(i) ? ' on' : ''}`} aria-pressed={s.impacts.includes(i)} onClick={() => store.editIntel({ impacts: toggleList(s.impacts, i) })}>{i}</button>)}</div></Row>
        <Row label="Event look-ahead"><Select label="Event look-ahead" value={s.lookaheadH} options={LOOKAHEAD_H.map(h => [h, `${h} hours`] as const)} onChange={v => store.editIntel({ lookaheadH: v })} /></Row>
        <Row label="Sentiment: market breadth"><Switch label="Market breadth" checked={s.sentBreadth} onChange={v => store.editIntel({ sentBreadth: v })} /></Row>
        <Row label="Sentiment: currency strength"><Switch label="Currency strength" checked={s.sentCurrency} onChange={v => store.editIntel({ sentCurrency: v })} /></Row>
        <Row label="Sentiment: volatility"><Switch label="Volatility" checked={s.sentVolatility} onChange={v => store.editIntel({ sentVolatility: v })} /></Row>
      </Card>
      <Card title="Explanations, refresh & history" icon="spark">
        <Row label="Explanation level"><Select label="Explanation level" value={s.reportDetail ? 'detailed' : 'summary'} options={[['detailed', 'Detailed (every contributing reading)'], ['summary', 'Summary']] as const} onChange={v => store.editIntel({ reportDetail: v === 'detailed' })} /></Row>
        <Row label="Automatic refresh" hint="Off = analysis runs only when you ask for it."><Select label="Automatic refresh" value={s.refreshSec} options={REFRESH_CHOICES.map(r => [r, r ? `Every ${r / 60} min` : 'Off (manual)'] as const)} onChange={v => store.editIntel({ refreshSec: v })} /></Row>
        <Row label="Notify when a classification changes"><Switch label="Notify on classification change" checked={s.notifyClassChange} onChange={v => store.editIntel({ notifyClassChange: v })} /></Row>
        <Row label="History kept (days)"><Select label="History days" value={s.retentionDays} options={RETENTION_DAYS.map(d => [d, `${d} days`] as const)} onChange={v => store.editIntel({ retentionDays: v })} /></Row>
        <Row label="History kept (entries)"><Select label="History entries" value={s.retentionMax} options={RETENTION_MAX.map(d => [d, `${d} entries`] as const)} onChange={v => store.editIntel({ retentionMax: v })} /></Row>
        <p className="cc-note">Confidence / strength scoring and timeframe weights belong to the Strategy Builder (one source of truth) and are shown read-only by the AI centre. Past analyses are never rewritten when settings or the engine change.</p>
        <div className="cc-row-actions"><button type="button" className="cc-btn ghost" onClick={() => store.deps.go('intelligence')}>Open AI Market Intelligence</button><button type="button" className="cc-btn ghost" onClick={() => store.deps.go('gold')}>Open Strategy Builder</button></div>
      </Card>
      <Card title="AI engines & keys" icon="link" collapsible defaultOpen={false}>
        <LegacySlot ids={['cc:ai']} host={store.deps.host} park={store.deps.park} title="AI engines" />
      </Card>
      <Card title="AI settings change log" icon="list" collapsible defaultOpen={false}>
        {log.length ? <ul className="cc-events">{[...log].reverse().slice(0, 20).map((e, i) => <li key={i}><span className="mono">{fmt(snap, e.at)}</span> {e.key}: {e.from} → {e.to} <span className="cc-faint">(engine {e.engineVersion})</span></li>)}</ul> : <Empty>No AI settings changes recorded.</Empty>}
      </Card>
    </>
  );
}

/* ================================================================ strategy */
export function StrategySection({ snap, store, nav }: NavProps) {
  const p = snap.paper;
  const pend = snap.pending.filter(x => x.area === 'Scanner & strategy');
  return (
    <>
      <Head title="Strategy Configuration" sub="Indicators, strategy mode, trend confirmation, timeframe alignment and confidence of the signal engine. Every edit is validated (for example MACD fast < slow, RSI oversold < overbought) and previewed before Save — nothing changes silently." />
      {pend.length > 0 && <div className="cc-note warn" role="status">{pend.length} staged strategy change(s) — see the preview above; press Save to apply or Cancel to discard.</div>}
      {p && store.deps.paper ? (
        <div className="cc-embed">
          <PaperSection snap={{ ...p, section: 'strategy' }} store={store.deps.paper} nav={nav} />
          <PaperSection snap={{ ...p, section: 'indicators' }} store={store.deps.paper} nav={nav} />
          <PaperSection snap={{ ...p, section: 'confidence' }} store={store.deps.paper} nav={nav} />
        </div>
      ) : <Unavailable what="Strategy configuration" why="The paper engine could not start in this browser." />}
      <Card title="Strategy Builder" icon="layers" sub="Strength scoring weights for the Gold Strategy Builder and the AI centre are configured in the Strategy Builder itself.">
        <button type="button" className="cc-btn ghost" onClick={() => store.deps.go('gold')}>Open Strategy Builder</button>
      </Card>
    </>
  );
}

/* ================================================================ signals */
export function SignalsSection({ snap, store, nav }: NavProps) {
  const p = snap.paper, sig = snap.control.signals, paper = store.deps.paper;
  const rows = useMemo(() => {
    if (!p) return [];
    const out: { sym: string; tf: string; dir: string; conf: number | null; at: number | null; why: string }[] = [];
    for (const r of p.rows) for (const [tf, s] of Object.entries(r.tfs)) {
      if (!s || !sig.listTfs.includes(tf)) continue;
      if (s.confidence !== null && s.confidence < sig.listMinConfidence) continue;
      out.push({ sym: r.symbol, tf, dir: s.signal, conf: s.confidence, at: r.lastScan, why: s.reasons.slice(0, 2).join(' · ') || s.qualityNote });
    }
    return out.sort((a, b) => (b.conf ?? -1) - (a.conf ?? -1)).slice(0, 40);
  }, [p?.version, sig.listMinConfidence, sig.listTfs.join(',')]);
  return (
    <>
      <Head title="Signal & Alert" sub="Signal detection, thresholds, duplicate filtering and expiry. Each signal shows its direction classification, timeframe, confidence, time and explanation. Confidence is an evidence measure, not a probability of profit." />
      <Card title="Current signals (from the scanner)" icon="bell-ring">
        <Row label="Show timeframes"><div className="cc-chips">{SIGNAL_LIST_TFS.map(t => <button key={t} type="button" className={`cc-chip${sig.listTfs.includes(t) ? ' on' : ''}`} aria-pressed={sig.listTfs.includes(t)} onClick={() => store.editControl(c => setIn(c, ['signals', 'listTfs'], c.signals.listTfs.includes(t) ? c.signals.listTfs.filter(x => x !== t) : SIGNAL_LIST_TFS.filter(x => x === t || c.signals.listTfs.includes(x))), 'Signal list timeframes')}>{t}</button>)}</div></Row>
        <NumberRow label="Minimum confidence shown" unit="%" value={sig.listMinConfidence} onCommit={n => store.editControl(c => setIn(c, ['signals', 'listMinConfidence'], n), 'Minimum confidence shown')} />
        {rows.length ? (
          <div className="cc-table-wrap">
            <table className="cc-table">
              <thead><tr><th>Instrument</th><th>Classification</th><th>TF</th><th>Confidence</th><th>Scanned</th><th>Explanation</th></tr></thead>
              <tbody>{rows.map((r, i) => <tr key={i}><td><b>{r.sym}</b></td><td><Pill tone={r.dir === 'BUY' ? 'good' : r.dir === 'SELL' ? 'bad' : ''}>{r.dir}</Pill></td><td>{r.tf}</td><td className="mono">{r.conf === null ? 'N/A' : `${r.conf}%`}</td><td title={fmt(snap, r.at)}>{ago(r.at, snap.now)}</td><td>{r.why}</td></tr>)}</tbody>
            </table>
          </div>
        ) : <Empty>No scanned signal matches. Enable the scanner (Market Scanner) to read signals; nothing is inferred without candles.</Empty>}
        <p className="cc-note">BUY / SELL / WAIT are research classifications for analysis and education only.</p>
      </Card>
      {p && paper && (
        <Card title="Detection, duplicates & expiry" icon="bell-ring">
          <PaperNum paper={paper} cfg={p.cfg} path={['scanner', 'minConfidence']} label="Detection threshold" unit="%" hint="Signals below it are shown as informational only." />
          <PaperNum paper={paper} cfg={p.cfg} path={['automation', 'cooldownMin']} label="Duplicate filter (cool-down)" unit="min" hint="The same instrument and direction is not repeated within this time." />
          <PaperNum paper={paper} cfg={p.cfg} path={['automation', 'expiryHours']} label="Signal expiry display" unit="hours" />
        </Card>
      )}
      {p && paper && <div className="cc-embed"><PaperSection snap={{ ...p, section: 'mtf' }} store={paper} nav={nav} /></div>}
      <Card title="Sniper alert rules (analysis only)" icon="bell-ring" collapsible defaultOpen={false}>
        <LegacySlot ids={['autoTradeCard']} host={store.deps.host} park={store.deps.park} title="Sniper alert rules" />
      </Card>
    </>
  );
}

/* ================================================================ risk */
export function RiskSection({ snap, store, nav }: NavProps) {
  const r = snap.control.risk, p = snap.paper;
  const [stopPips, setStopPips] = useState(20);
  const [pipValue, setPipValue] = useState(10);
  const riskAmt = r.accountSize * r.riskPct / 100, reward = riskAmt * r.rewardRisk;
  const win = r.winRatePct / 100, loss = 1 - win;
  const breakEven = 100 / (1 + r.rewardRisk);
  const expR = win * r.rewardRisk - loss;
  const lots = stopPips > 0 && pipValue > 0 ? riskAmt / (stopPips * pipValue) : null;
  const streak = loss > 0 && loss < 1 ? Math.max(1, Math.round(Math.log(r.trades) / -Math.log(loss))) : null;
  const streakDd = streak === null ? null : (1 - Math.pow(1 - r.riskPct / 100, streak)) * 100;
  const edit = (k: keyof typeof r, label: string) => (n: number) => store.editControl(c => setIn(c, ['risk', k], n), label);
  return (
    <>
      <Head title="Risk Analysis & Simulation" sub="Hypothetical stop-loss / take-profit methods and illustrative calculators. SIMULATION ONLY — nothing here sends, sizes or places an order." />
      <Card title="Simulation calculators" icon="shield-half" right={<Pill tone="warn">SIMULATION</Pill>}>
        <NumberRow label="Hypothetical account size" unit="USD" value={r.accountSize} onCommit={edit('accountSize', 'Account size')} />
        <NumberRow label="Risk per idea" unit="%" value={r.riskPct} onCommit={edit('riskPct', 'Risk per idea')} />
        <NumberRow label="Reward : risk" unit="R" value={r.rewardRisk} onCommit={edit('rewardRisk', 'Reward : risk')} />
        <NumberRow label="Assumed win rate" unit="%" value={r.winRatePct} onCommit={edit('winRatePct', 'Win rate')} />
        <NumberRow label="Sample size" unit="ideas" value={r.trades} onCommit={edit('trades', 'Sample size')} />
        <Row label="Stop distance (illustration)" hint="Not saved."><input className="cc-input mono" aria-label="Stop distance in pips" style={{ width: 90 }} type="number" min={1} value={stopPips} onChange={e => setStopPips(Math.max(0, Number(e.target.value) || 0))} /></Row>
        <Row label="Value per pip per lot (illustration)" hint="Depends on the instrument and account currency; not saved."><input className="cc-input mono" aria-label="Pip value per lot" style={{ width: 90 }} type="number" min={0.01} step={0.01} value={pipValue} onChange={e => setPipValue(Math.max(0, Number(e.target.value) || 0))} /></Row>
        <KV rows={[
          ['Amount at risk per idea', `USD ${riskAmt.toFixed(2)}`], ['Hypothetical reward at target', `USD ${reward.toFixed(2)}`],
          ['Break-even win rate', `${breakEven.toFixed(1)} %`], ['Expectancy per idea', `${expR >= 0 ? '+' : ''}${expR.toFixed(2)} R (USD ${(expR * riskAmt).toFixed(2)})`],
          ['Position-size illustration', lots === null ? 'N/A' : `${lots.toFixed(2)} lots for a ${stopPips}-pip stop`],
          ['Typical longest losing streak', streak === null ? 'N/A' : `≈ ${streak} in ${r.trades} ideas`],
          ['Drawdown of that streak', streakDd === null ? 'N/A' : `≈ ${streakDd.toFixed(1)} % (compounded)`]
        ]} />
        <p className="cc-note">Formulas: risk = account × risk %; expectancy = win × R − loss; streak ≈ ln(N) / −ln(loss rate). These are arithmetic illustrations of your inputs, not forecasts.</p>
        <button type="button" className="cc-btn ghost" onClick={() => store.deps.go('backtest')}>Historical testing: open the Backtesting Lab</button>
      </Card>
      {p && store.deps.paper && (
        <div className="cc-embed">
          <PaperSection snap={{ ...p, section: 'sltp' }} store={store.deps.paper} nav={nav} />
          <PaperSection snap={{ ...p, section: 'targets' }} store={store.deps.paper} nav={nav} />
        </div>
      )}
      <Card title="Broker risk limits (you set them)" icon="shield-half" sub="Risk per trade and daily loss limit for manual orders, REAL automation and Sniper AUTO. Enforced by the PC bridge.">
        <LegacySlot ids={['ownerRiskLimitsCard']} host={store.deps.host} park={store.deps.park} title="Risk limits" />
      </Card>
      <Card title="Legacy ticket defaults & safeguards" icon="shield-half" collapsible defaultOpen={false} sub="Kept unchanged. Live execution is disabled by the release policy.">
        <LegacySlot ids={['settingsTradingCard']} host={store.deps.host} park={store.deps.park} title="Order defaults and safeguards" />
      </Card>
    </>
  );
}

/* ================================================================ chart */
export function ChartSection({ snap, store }: SectionProps) {
  const c = snap.chart, p = snap.paper, paper = store.deps.paper;
  if (!c) return <><Head title="Chart & Indicator" sub="" /><Unavailable what="Chart Desk preferences" why="The Chart Desk workspace could not be read." /></>;
  const ed = store.editChart.bind(store);
  const panes = GRID_PANES[c.grid];
  return (
    <>
      <Head title="Chart & Indicator" sub={`Preferences of the active Chart Desk layout “${c.layoutName}”. ${c.live ? 'Applied to the open Chart Desk on Save.' : 'Saved to the layout; the Chart Desk loads it when opened.'}`} />
      <Card title="Layout & display" icon="candles">
        <Row label="Multi-chart layout"><Select label="Layout" value={c.grid} options={GRIDS.map(g => [g, GRID_LABEL[g]] as const)} onChange={v => ed(x => ({ ...x, grid: v }))} /></Row>
        <div className={`cc-grid-preview g${c.grid}`} aria-label={`Preview: ${GRID_LABEL[c.grid]}`}>{Array.from({ length: panes }, (_, i) => <span key={i}>{i + 1}</span>)}</div>
        <Row label="Candle style"><Select label="Chart type" value={c.chartType} options={CHART_TYPES.map(t => [t, CHART_TYPE_LABEL[t]] as const)} onChange={v => ed(x => ({ ...x, chartType: v }))} /></Row>
        <Row label="Default timeframe" hint="Real candles of the chosen timeframe only."><Select label="Timeframe" value={c.tf} options={TF_IDS.map(t => [t, t] as const)} onChange={v => ed(x => ({ ...x, tf: v }))} /></Row>
        <Row label="Volume pane" hint="Shown only when the provider sends real volume."><Switch label="Volume" checked={c.showVolume} onChange={v => ed(x => ({ ...x, showVolume: v }))} /></Row>
        {(['left', 'right', 'bottom', 'watch'] as const).map(k => <Row key={k} label={`${k === 'watch' ? 'Watchlist' : k[0]?.toUpperCase() + k.slice(1)} panel`}><Switch label={`${k} panel`} checked={c.ui[k]} onChange={v => ed(x => ({ ...x, ui: { ...x.ui, [k]: v } }))} /></Row>)}
        {(['symbol', 'tf', 'crosshair', 'time', 'drawings'] as const).map(k => <Row key={k} label={`Sync ${k} across charts`}><Switch label={`Sync ${k}`} checked={c.sync[k]} onChange={v => ed(x => ({ ...x, sync: { ...x.sync, [k]: v } }))} /></Row>)}
      </Card>
      <Card title="Indicators on the active chart" icon="candles" sub="Visibility only; parameters, colours and new indicators are edited in the Chart Desk.">
        {c.indicators.length ? c.indicators.map(i => <Row key={i.id} label={i.kind} hint={Object.entries(i.params).map(([k, v]) => `${k} ${v}`).join(' · ')}><Switch label={`${i.kind} visible`} checked={i.visible} onChange={v => ed(x => ({ ...x, indicators: x.indicators.map(y => (y.id === i.id ? { ...y, visible: v } : y)) }))} /></Row>) : <Empty>No indicators on the active chart.</Empty>}
        <KV rows={[['Drawings', c.drawings === null ? 'Known once the Chart Desk has been opened in this visit' : String(c.drawings)]]} />
        <button type="button" className="cc-btn ghost" onClick={() => store.deps.go('tv')}>Open Chart Desk</button>
      </Card>
      {p && paper && <Card title="History range" icon="candles"><PaperNum paper={paper} cfg={p.cfg} path={['marketData', 'historyBars']} label="Candles loaded per timeframe (scanner)" unit="bars" /></Card>}
    </>
  );
}

/* ================================================================ API */
export function ApiSection({ snap, store }: SectionProps) {
  const h = snap.runtime.lastHealth, facts = snap.runtime.facts;
  const pr = (id: string) => h?.results.find(r => r.id === id) ?? null;
  const svc = (name: string, id: string | null, availability: string, tone: Tone) => {
    const r = id ? pr(id) : null;
    return { name, availability, tone, health: r ? (!r.applicable ? 'N/A' : r.ok ? 'OK' : 'FAIL') : id ? 'NOT CHECKED' : 'N/A', last: r?.at ?? null, error: r && r.applicable && !r.ok ? r.detail : '' };
  };
  const eng = facts.engines;
  const rows = [
    svc('Application API', 'api', pr('api')?.ok ? 'Available' : pr('api') ? 'Failing' : 'Not checked', pr('api')?.ok ? 'good' : pr('api') ? 'bad' : 'warn'),
    svc('News intelligence', 'news', pr('news')?.ok ? 'Available' : pr('news') ? 'Failing' : 'Not checked', pr('news')?.ok ? 'good' : pr('news') ? 'bad' : 'warn'),
    svc('System updates (GitHub releases)', 'updates', store.deps.hosted() ? 'Not applicable (hosted)' : facts.updates?.available ? 'Available' : facts.updates ? 'Unavailable' : 'Not checked', facts.updates?.available ? 'good' : 'warn'),
    svc('WhatsApp', 'whatsapp', facts.whatsapp ? (facts.whatsapp.configured ? 'Configured' : 'Not configured') : 'Not checked', facts.whatsapp?.configured ? 'good' : 'warn'),
    svc('AI engines', null, eng ? Object.entries(eng).map(([k, v]) => `${k}: ${v ? 'configured' : 'not configured'}`).join(' · ') : 'Not checked', eng && Object.values(eng).some(Boolean) ? 'good' : 'warn'),
    svc('Cloud sync (Supabase)', null, store.deps.cloudStatus() || 'N/A', toneOf(store.deps.cloudStatus().replace(/^cloud · /i, ''))),
    svc('MT5 bridge (local)', null, store.deps.mt5Ready() ? 'Connected (read-only)' : 'Not connected', store.deps.mt5Ready() ? 'good' : 'warn'),
    svc('Deriv account API', null, 'Disabled by policy', '')
  ];
  return (
    <>
      <Head title="API & Integrations" sub="Every external service, its availability and its last checked result. Keys and tokens are never shown; credential fields stay masked and are validated by their own forms before saving." />
      <Card title="Services" icon="link" right={<button type="button" className="cc-btn ghost" disabled={snap.checking} onClick={() => void store.runCheck()}>{snap.checking ? 'Checking…' : 'Check now'}</button>}>
        <div className="cc-table-wrap">
          <table className="cc-table">
            <thead><tr><th>Service</th><th>Availability</th><th>Health</th><th>Last request</th><th>Error</th></tr></thead>
            <tbody>{rows.map(r => <tr key={r.name}><td><b>{r.name}</b></td><td><Pill tone={r.tone}>{r.availability}</Pill></td><td>{r.health}</td><td>{r.last ? ago(r.last, snap.now) : '—'}</td><td className={r.error ? 'bad' : ''}>{r.error || '—'}</td></tr>)}</tbody>
          </table>
        </div>
      </Card>
      <Card title="Broker connections, bridge & bot library" icon="plug" collapsible defaultOpen={false}>
        <LegacySlot ids={['settingsConnectionsTools']} host={store.deps.host} park={store.deps.park} title="Connections and tools" />
      </Card>
      <Card title="Cloud sync" icon="link" collapsible defaultOpen={false}>
        <LegacySlot ids={['cloudCard']} host={store.deps.host} park={store.deps.park} title="Cloud sync" />
      </Card>
    </>
  );
}

/* ================================================================ performance */
interface PerfMem { usedJSHeapSize: number; jsHeapSizeLimit: number }
export function PerformanceSection({ snap, store }: SectionProps) {
  const nav = typeof performance !== 'undefined' && typeof performance.getEntriesByType === 'function' ? performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined : undefined;
  const mem = typeof performance !== 'undefined' ? (performance as unknown as { memory?: PerfMem }).memory : undefined;
  const h = snap.runtime.lastHealth, runs = snap.runtime.healthRuns;
  const applicable = h ? h.results.filter(r => r.applicable) : [];
  const lat = applicable.filter(r => r.ms !== null).map(r => r.ms as number);
  const report = () => store.deps.download(`shelricktech-diagnostics-${new Date(snap.now).toISOString().slice(0, 19).replace(/:/g, '')}.json`, JSON.stringify({ kind: 'shelricktech-diagnostics', at: new Date(snap.now).toISOString(), lastHealth: h, healthRuns: runs, clientErrors: snap.errors, scanner: snap.paper?.status ?? null, release: snap.runtime.facts.release }, null, 2), 'application/json');
  return (
    <>
      <Head title="Performance & Diagnostics" sub="Measured in this browser and from the last system check. Safe, read-only tools only." />
      <Card title="Application health" icon="activity" right={<button type="button" className="cc-btn ghost" disabled={snap.checking} onClick={() => void store.runCheck()}>{snap.checking ? 'Running…' : 'Run diagnostics'}</button>}>
        <KV rows={[
          ['Page load', nav ? `${Math.round(nav.loadEventEnd || nav.domContentLoadedEventEnd)} ms (DOM ready ${Math.round(nav.domContentLoadedEventEnd)} ms)` : 'N/A'],
          ['JS memory', mem ? `${(mem.usedJSHeapSize / 1048576).toFixed(1)} MB of ${(mem.jsHeapSizeLimit / 1048576).toFixed(0)} MB` : 'Not supported by this browser'],
          ['Backend latency (last check)', lat.length ? `median ${lat.sort((a, b) => a - b)[Math.floor(lat.length / 2)]} ms · max ${Math.max(...lat)} ms` : 'N/A'],
          ['API availability (last check)', applicable.length ? `${applicable.filter(r => r.ok).length}/${applicable.length} responding` : 'N/A'],
          ['Server & database', (() => { const a = h?.results.find(r => r.id === 'api'); return a ? (a.ok ? `Responding (${a.ms} ms)` : `Failing: ${a.detail}`) : 'N/A'; })()],
          ['Scanner', snap.paper ? `${snap.paper.status.scanner} · last scan ${ago(snap.paper.status.lastScan, snap.now)} · ${snap.paper.status.budget}` : 'N/A'],
          ['Client errors since load', String(snap.errors.length)]
        ]} />
        <div className="cc-row-actions"><button type="button" className="cc-btn ghost" onClick={report}>Download diagnostics report</button><button type="button" className="cc-btn ghost" disabled={!snap.errors.length} onClick={() => store.deps.runtime.clearErrors()}>Clear error counter</button></div>
      </Card>
      <Card title="Recent diagnostics" icon="list">
        {runs.length ? <table className="cc-table"><thead><tr><th>When</th><th>Trigger</th><th>Responding</th><th>Failing</th></tr></thead><tbody>{[...runs].reverse().slice(0, 10).map((r, i) => <tr key={i}><td>{fmt(snap, r.at)}</td><td>{r.trigger}</td><td>{r.ok}</td><td className={r.fail ? 'bad' : ''}>{r.fail}</td></tr>)}</tbody></table> : <Empty>No diagnostics yet.</Empty>}
      </Card>
      <Card title="Client errors" icon="activity" collapsible defaultOpen={snap.errors.length > 0}>
        {snap.errors.length ? <ul className="cc-events">{[...snap.errors].reverse().slice(0, 20).map((e, i) => <li key={i}><span className="mono">{fmt(snap, e.at, true)}</span> {e.message}</li>)}</ul> : <Empty>No client errors since the page loaded.</Empty>}
      </Card>
    </>
  );
}

/* ================================================================ logs */
type LogRow = { at: number; type: string; result: string; title: string; detail: string };
export function LogsSection({ snap, store }: SectionProps) {
  const [q, setQ] = useState('');
  const [type, setType] = useState('all');
  const all = useMemo<LogRow[]>(() => {
    const out: LogRow[] = snap.audit.map(e => ({ at: e.at, type: e.type, result: e.result, title: e.title, detail: e.detail }));
    const trail = store.deps.paper?.hub.settings.auditTrail() ?? [];
    for (const e of trail) out.push({ at: e.at, type: e.type === 'AUTOMATION_EVENT' ? 'scanner' : 'settings', result: 'ok', title: e.type === 'AUTOMATION_EVENT' ? `Automation: ${String((e.payload as Record<string, unknown>).event ?? e.key ?? 'event')}` : `Scanner/strategy settings ${e.type === 'SETTINGS_RESTORED' ? 'restored' : 'changed'}`, detail: JSON.stringify(e.payload).slice(0, 240) });
    for (const e of snap.runtime.facts.updates?.history ?? []) { const t = isoMs(e.at); if (t) out.push({ at: t, type: 'update', result: /fail|error|rolled/i.test(e.status) ? 'fail' : 'ok', title: `Update: ${e.event}`, detail: `${e.status}${e.detail ? ` · ${e.detail}` : ''}` }); }
    for (const e of store.deps.sessionLog()) out.push({ at: e.t, type: 'auth', result: 'ok', title: e.text, detail: e.kind });
    for (const e of snap.errors) out.push({ at: e.at, type: 'error', result: 'fail', title: 'Client error', detail: e.message });
    for (const e of store.deps.intel?.log() ?? []) out.push({ at: e.at, type: 'settings', result: 'ok', title: `AI setting ${e.key}`, detail: `${e.from} → ${e.to}` });
    return out.sort((a, b) => b.at - a.at);
  }, [snap.v]);
  const t = q.trim().toLowerCase();
  const rows = all.filter(r => (type === 'all' || r.type === type) && (!t || `${r.title} ${r.detail} ${r.type}`.toLowerCase().includes(t)));
  const types = ['all', ...new Set(all.map(r => r.type))];
  return (
    <>
      <Head title="Logs & Audit Trail" sub="Settings changes, updates, backups, errors, scanner events, authentication and integration failures — each with time, type, result and details. Credentials are redacted before anything is written." />
      <Card title="Events" icon="list" right={<button type="button" className="cc-btn ghost" onClick={() => store.deps.download(`shelricktech-audit-${new Date(snap.now).toISOString().slice(0, 10)}.json`, JSON.stringify(rows, null, 2), 'application/json')}>Export shown</button>}>
        <div className="cc-row-actions">
          <input type="search" className="cc-input" style={{ flex: 1, minWidth: 160 }} placeholder="Search logs…" aria-label="Search logs" value={q} onChange={e => setQ(e.target.value)} />
          <Select label="Event type" value={type} options={types.map(x => [x, x === 'all' ? 'All types' : x] as const)} onChange={setType} />
          <Select label="Log entries kept" value={snap.control.logs.max} options={LOG_MAX.map(m => [m, `Keep ${m}`] as const)} onChange={v => store.editControl(c => setIn(c, ['logs', 'max'], v), 'Log entries kept')} />
        </div>
        <p className="cc-faint">{rows.length} of {all.length} event(s){snap.auditVerified ? ' · Control Centre trail verified (hash chain)' : ' · the earlier trail did not verify and was set aside'}.</p>
        {rows.length ? (
          <div className="cc-table-wrap cc-logs">
            <table className="cc-table">
              <thead><tr><th>Time</th><th>Type</th><th>Result</th><th>Event</th><th>Details</th></tr></thead>
              <tbody>{rows.slice(0, 200).map((r, i) => <tr key={i}><td className="mono">{fmt(snap, r.at, true)}</td><td className="cc-nowrap">{r.type}</td><td><Pill tone={r.result === 'ok' ? 'good' : r.result === 'warn' ? 'warn' : 'bad'}>{r.result.toUpperCase()}</Pill></td><td>{r.title}</td><td className="cc-detail">{r.detail}</td></tr>)}</tbody>
            </table>
          </div>
        ) : <Empty>No events match.</Empty>}
      </Card>
    </>
  );
}

/* ================================================================ about */
export function AboutSection({ snap, store }: SectionProps) {
  const f = snap.runtime.facts;
  return (
    <>
      <Head title="About & System Information" sub="What is running, from which release, under which policy." />
      <Card title="System information" icon="info">
        <KV rows={[
          ['Application', 'SHELRICKTECK Analysis'], ['Version', f.release?.version ?? 'N/A'], ['Commit', f.release?.sha ?? 'N/A'], ['Build', f.release?.buildId ?? 'N/A'],
          ['Built', f.release?.builtAt ? fmt(snap, isoMs(f.release.builtAt)) : 'N/A'], ['Deployment', store.deps.hosted() ? 'Hosted (read-only cloud)' : 'Local installation'],
          ['Release policy', f.releaseCode ?? 'N/A'], ['Trading', 'Analysis and education only — no live orders'],
          ['Browser', typeof navigator !== 'undefined' ? navigator.userAgent.slice(0, 120) : 'N/A']
        ]} />
      </Card>
      <Card title="Build & delivery" icon="info" collapsible>
        <LegacySlot ids={['cc:about', 'buildDiagnostics']} host={store.deps.host} park={store.deps.park} title="About and build diagnostics" />
      </Card>
    </>
  );
}
