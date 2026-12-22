/* ================================================================
 * ORB Intelligence — the browser panel for the opening-range / Smart-Money
 * research module (server/lib/orb, server/lib/smc, server/lib/orbsmc).
 *
 * What it is. A read-only view of one instrument's session-resolved opening
 * range, the breakout ladder that followed it, the independent SMC sequence,
 * and the classification the two engines produce together — plus the
 * universal signal card those engines emit. It renders whatever the API
 * returned and nothing else.
 *
 * What it is not. It is not an order panel. There is no button that sends
 * anything to a broker, no "buy"/"sell" control, no lot-size field and no
 * auto-trade switch: this module reaches only the read-only /api/orb/*
 * routes, which are analysis-only by construction (they refuse to mount
 * under any release policy other than ANALYSIS_ONLY). The classification
 * words BUY and SELL appear here as engine labels of past evidence, never as
 * instructions, and the card's confidence is the share of a mandatory
 * sequence that is evidenced — not a probability of profit.
 *
 * Nothing is invented. A field the engine did not compute renders as
 * "not available" and is additionally named in the card's "missing" list.
 * A failed request renders the reason and clears the previous reading rather
 * than leaving it on screen looking current.
 *
 * The panel is mounted inside the existing Strategy Backtesting Lab view
 * (`#orbIntelHost` in index.html, synced by syncOrbIntelligence in
 * src/main.js). It is not a top-level view and adds no navigation entry, so
 * the eight-section navigation model is unchanged. The Market state page is
 * deliberately not used: its tests pin that page to a single control.
 * ================================================================ */

export const ORB_UI_VERSION = 'orb-intelligence-ui-v1';

/** Every section the panel can draw, in render order. */
export const ORB_PANEL_SECTIONS = Object.freeze([
  'status', 'classification', 'sessions', 'range', 'breakouts', 'bias', 'smc', 'card', 'evidence', 'validation'
]);

/** The standing wording. Kept in one place so a test can require all of it. */
export const ORB_UI_DISCLAIMERS = Object.freeze([
  'Analysis only: this panel classifies closed candles and places no order.',
  'Classifications are engine evidence labels, not trade instructions or predictions.',
  'Confidence is the share of the mandatory sequence that is evidenced, not a probability of profit.'
]);

const NOT_AVAILABLE = 'not available';
const ORB_ENDPOINTS = Object.freeze(['/api/orb/config', '/api/orb/sessions', '/api/orb/combined', '/api/orb/backtest']);

/* Price labels keep the digits that matter: five for a FX-scale quote, three
   below a thousand, two above. The engine's own number is never rounded in the
   view model — only in the printed string — and `decimals` cannot be read from
   the payload, so the magnitude decides. */
const decimalsFor = (n) => (Math.abs(n) < 10 ? 5 : Math.abs(n) < 1000 ? 3 : 2);
const nf = (n, max = 6) => (Number.isFinite(n) ? Number(n).toFixed(Math.min(max, decimalsFor(Number(n)))) : NOT_AVAILABLE);
const pct = (n) => (Number.isFinite(n) ? nf(n, 2) + '%' : NOT_AVAILABLE);
const hhmm = (iso) => (typeof iso === 'string' && /^\d{4}-\d{2}-\d{2}T(\d{2}:\d{2})/.test(iso) ? iso.slice(11, 16) : NOT_AVAILABLE);
const clock = (sec) => (Number.isFinite(sec) ? new Date(sec * 1000).toISOString().slice(11, 16) + 'Z' : NOT_AVAILABLE);
const escDefault = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/* words that must never appear in an analysis-only panel */
const ORDER_LANGUAGE = /[A-Za-z ]*(place (an? )?order|buy now|sell now|execute|open (a|the) (position|trade)|auto[- ]?trad|one[- ]click)[A-Za-z ]*/i;

/**
 * Turn a /api/orb/combined (+ optional /sessions, /backtest) payload into the
 * plain view model the template consumes. Pure: no DOM, no fetch, no clock
 * beyond the timestamps the payload carries.
 */
export function orbViewModel({ combined, sessions, validation, status = 'ready', message = null } = {}) {
  const vm = {
    version: ORB_UI_VERSION,
    state: status,
    message,
    symbol: (combined && combined.symbol) || (combined && combined.combined && combined.combined.symbol) || null,
    timeframe: (combined && combined.combined && combined.combined.timeframe)
      || (combined && combined.card && combined.card.timeframe)
      || (combined && combined.timeframe) || null,
    /* the payload must SAY it is analysis-only; absence is not treated as consent */
    analysisOnly: !!(combined && (combined.analysisOnly === true || (combined.combined && combined.combined.analysisOnly === true)))
      && !(combined && combined.executionImplied === true),
    sections: ORB_PANEL_SECTIONS.map((id) => ({ id, present: false })),
    badges: [],
    sessions: null,
    range: null,
    breakouts: null,
    bias: null,
    smc: null,
    classification: null,
    card: null,
    evidence: [],
    validation: null,
    endpointsUsed: ORB_ENDPOINTS.slice(0, combined ? 3 : 1)
  };
  const mark = (id, present = true) => { const s = vm.sections.find((x) => x.id === id); if (s) s.present = present; };
  if (status === 'ready' && combined) {
    const c = combined.combined || null;
    const card = combined.card || null;
    const orb = c && c.orb ? c.orb : null;
    const primary = orb && Array.isArray(orb.ranges) && orb.ranges.length ? orb.ranges[0] : null;

    vm.classification = c ? {
      code: c.classification,
      direction: c.direction || null,
      agreement: c.agreement,
      confirmed: !!c.confirmed,
      setupId: c.setupId || null,
      asOf: c.asOfIso || null,
      reasons: Array.isArray(c.reasons) ? c.reasons.slice(0, 12) : []
    } : null;
    mark('classification', !!c);

    vm.badges.push({ key: 'mode', label: 'Analysis only', tone: 'info', value: 'execution disabled' });
    if (c) {
      vm.badges.push({ key: 'classification', label: 'Classification', tone: c.classification === 'NO_CONFIRMED_SETUP' ? 'muted' : 'strong', value: c.classification });
      vm.badges.push({ key: 'agreement', label: 'Engines', tone: c.agreement === 'CONTRADICTORY' ? 'warn' : 'info', value: c.agreement });
      vm.badges.push({ key: 'confirmed', label: 'Evidence complete', tone: c.confirmed ? 'strong' : 'muted', value: c.confirmed ? 'yes' : 'no' });
    }

    /* ---- sessions ---- */
    if (sessions && Array.isArray(sessions.windows)) {
      /* the /sessions route answers `current` as an object ({ label, session,
         overlaps }); a bare string is accepted too, but never guessed at */
      const currentLabel = typeof sessions.current === 'string' ? sessions.current
        : (sessions.current && typeof sessions.current.label === 'string' ? sessions.current.label : NOT_AVAILABLE);
      vm.sessions = {
        current: currentLabel,
        overlaps: sessions.current && Array.isArray(sessions.current.overlaps) ? sessions.current.overlaps.slice() : [],
        ok: sessions.ok !== false,
        reason: sessions.reason || null,
        date: sessions.date || null,
        note: sessions.ok === false ? 'No session window applies to this instrument; it trades continuously, so an opening range is not defined for it.' : null,
        windows: sessions.windows.map((w) => ({
          label: w.label, id: w.id, tz: w.tz,
          openLocal: w.localOpen || hhmm(w.openIso), closeLocal: w.localClose || hhmm(w.closeIso),
          openUtc: clock(w.openSec), closeUtc: clock(w.closeSec),
          durationMinutes: w.durationMinutes,
          active: currentLabel !== NOT_AVAILABLE && w.label === currentLabel,
          governing: w.governing !== false,
          dst: w.dstActive === true,
          transition: w.dstTransitionAtOpen === true
        }))
      };
      mark('sessions');
    }

    /* ---- range ---- */
    if (primary && primary.range) {
      const r = primary.range;
      vm.range = {
        durationMinutes: primary.durationMinutes,
        sessionLabel: primary.sessionLabel || (primary.sessionId || ''),
        valid: r.valid !== false,
        status: r.status || (r.valid === false ? 'INVALID' : 'OK'),
        high: Number.isFinite(r.high) ? r.high : null,
        low: Number.isFinite(r.low) ? r.low : null,
        midpoint: Number.isFinite(r.midpoint) ? r.midpoint : null,
        width: Number.isFinite(r.width) ? r.width : null,
        widthPct: Number.isFinite(r.widthPct) ? r.widthPct : null,
        widthAtr: Number.isFinite(r.widthAtr) ? r.widthAtr : null,
        bars: r.bars,
        sessionOpen: r.sessionOpenIso || null,
        end: r.endIso || null,
        quality: primary.quality ? {
          classification: primary.quality.classification,
          volatilityState: primary.quality.volatilityState,
          reliable: primary.quality.reliable === true,
          reason: primary.quality.reason || null,
          historySufficient: primary.quality.historySufficient !== false,
          samples: primary.quality.rangeWidthSamples
        } : null
      };
      mark('range');
    }

    /* ---- breakout ladder ---- */
    if (primary && primary.breakouts) {
      const b = primary.breakouts;
      vm.breakouts = {
        attempts: Array.isArray(b.breakouts) ? b.breakouts.length : 0,
        confirmed: b.counts ? b.counts.confirmed : 0,
        wickOnly: b.counts ? b.counts.wickOnly : 0,
        failed: b.counts ? b.counts.failed : 0,
        reversals: b.counts ? b.counts.reversals : 0,
        currentBias: b.currentBias || null,
        ladder: (Array.isArray(b.breakouts) ? b.breakouts : []).map((x) => ({
          time: clock(x.time), direction: x.direction, kind: x.confirmMethod || x.type || 'CLOSE',
          level: Number.isFinite(x.level) ? x.level : null,
          reached: Number.isFinite(x.extreme) ? x.extreme : null,
          status: x.confirmed ? 'CONFIRMED' : 'WICK ONLY',
          evidence: x.evidence || null
        })),
        retests: (Array.isArray(b.retests) ? b.retests : []).map((t) => ({ outcome: t.outcome, evidence: t.evidence || null })),
        falseBreakouts: (Array.isArray(b.falseBreakouts) ? b.falseBreakouts : []).map((f) => f.evidence || f.outcome || 'failed breakout'),
        wickBreaches: (Array.isArray(b.wickBreaches) ? b.wickBreaches : []).length,
        rejection: (Array.isArray(b.retests) ? b.retests : []).some((t) => t.outcome === 'RETEST_REJECTED' || t.rejection)
      };
      mark('breakouts');
    }

    /* ---- daily bias ---- */
    if (orb && orb.bias) {
      const bi = orb.bias;
      vm.bias = {
        status: bi.status || 'OK',
        bias: bi.bias || 'NEUTRAL',
        coverage: Number.isFinite(bi.coverage) ? bi.coverage : null,
        netScore: Number.isFinite(bi.netScore) ? bi.netScore : null,
        enoughEvidence: bi.enoughEvidence !== false,
        insufficientReason: bi.insufficientReason || null,
        factors: (Array.isArray(bi.factors) ? bi.factors : []).map((f) => ({
          key: f.key || f.name || 'factor', group: f.group || 'context',
          value: Number.isFinite(f.value) ? f.value : null,
          weight: Number.isFinite(f.weight) ? f.weight : null,
          read: f.read || f.reason || null,
          vote: f.vote || f.score || 0
        })),
        conflicting: Array.isArray(bi.contradictoryEvidence) ? bi.contradictoryEvidence : []
      };
      mark('bias');
    }

    /* ---- SMC funnel ---- */
    if (c && c.smc) {
      const s = c.smc;
      const best = Array.isArray(s.setups) && s.setups.length
        ? s.setups.slice().sort((a, b) => ((b.sequence && b.sequence.progress) || 0) - ((a.sequence && a.sequence.progress) || 0))[0] : null;
      vm.smc = {
        available: s.available !== false,
        reason: s.reason || s.detail || null,
        setups: Array.isArray(s.setups) ? s.setups.length : 0,
        sweeps: Array.isArray(s.sweeps) ? s.sweeps.length : 0,
        best: best ? {
          direction: best.direction, status: best.status,
          stagesCompleted: best.sequence ? best.sequence.stagesCompleted : 0,
          stagesTotal: best.sequence ? best.sequence.stagesTotal : 6,
          next: best.sequence && best.sequence.blockedAt ? best.sequence.blockedAt : null,
          confirmed: !!best.confirmed,
          setupId: best.setupId || null
        } : null,
        funnel: (best && best.sequence && Array.isArray(best.sequence.stages) ? best.sequence.stages : []).map((st) => ({
          key: st.key, label: st.label || st.key, satisfied: !!st.satisfied, evidence: st.evidence || null
        })),
        plan: best && best.plan && !best.plan.rejected ? {
          entry: Number.isFinite(best.plan.entry) ? best.plan.entry : null,
          stop: Number.isFinite(best.plan.stop) ? best.plan.stop : null,
          stopBasis: best.plan.stopBasis || null,
          targets: Array.isArray(best.plan.targets) ? best.plan.targets.map((t) => ({ name: t.name || 'TP', price: Number.isFinite(t.price) ? t.price : null, r: Number.isFinite(t.r) ? t.r : null })) : [],
          rewardToRisk: best.plan.rewardToRisk || null,
          validity: best.plan.validity || null
        } : null,
        rejectedPlan: best && best.plan && best.plan.rejected ? { code: best.plan.code || 'PLAN_REJECTED', reason: best.plan.detail || best.plan.reason || 'The plan failed a mandatory placement rule.' } : null
      };
      mark('smc');
    }

    /* ---- universal signal card ---- */
    if (card) {
      const fieldOrder = [
        ['instrument', 'Instrument'], ['direction', 'Direction (evidence label)'], ['timeframe', 'Timeframe'],
        ['liquidityTypeSwept', 'Liquidity swept'], ['sweepPrice', 'Sweep price'],
        ['displacementConfirmed', 'Displacement confirmed'], ['bosLevel', 'BOS level'],
        ['fvgUpper', 'FVG upper'], ['fvgLower', 'FVG lower'], ['fvgMidpointEntry', 'FVG midpoint entry'],
        ['stopLoss', 'Stop (engine level)'], ['tp1', 'TP1 (engine level)'], ['tp2', 'TP2 (engine level)'], ['tp3', 'TP3 (engine level)'],
        ['rewardToRisk', 'Reward:risk at TP1'], ['plannedRiskPct', 'Planned risk (catalogue cap)'],
        ['currentSession', 'Session'], ['volatility', 'Range volatility'],
        ['validityStatus', 'Validity'], ['createdAt', 'Created']
      ];
      vm.card = {
        version: card.cardVersion || null,
        fields: fieldOrder.map(([k, label]) => ({
          key: k, label,
          value: formatCardValue(k, card[k]),
          missing: card[k] === null || card[k] === undefined
        })),
        confidence: Number.isFinite(card.confidence) ? card.confidence : null,
        stages: [card.stagesCompleted, card.stagesTotal],
        missing: Array.isArray(card.missing) ? card.missing : [],
        disclaimers: Array.isArray(card.disclaimers) ? card.disclaimers : [],
        countdown: card.entryCountdown && Number.isFinite(card.entryCountdown.seconds) ? card.entryCountdown.seconds : null,
        blockedAt: card.blockedAt || null,
        invalidationReason: card.invalidationReason || null,
        sourceModule: card.sourceModule || null,
        sequenceStatus: card.sequenceStatus || null
      };
      mark('card');
      if (Array.isArray(card.evidence) && card.evidence.length) { vm.evidence = card.evidence.slice(0, 40); mark('evidence'); }
    }
  }

  /* ---- walk-forward validation (optional second call) ---- */
  if (validation && Array.isArray(validation.configurations)) {
    vm.validation = {
      status: validation.status || 'OK',
      bars: validation.bars,
      resolutionRule: validation.resolutionRule || null,
      guards: validation.guards || null,
      note: validation.note || null,
      rows: validation.configurations.map((cf) => {
        const m = cf.metricsOos || {};
        return {
          strategy: cf.configuration ? cf.configuration.strategy : '?',
          duration: cf.configuration ? cf.configuration.durationMinutes : null,
          method: cf.configuration ? cf.configuration.confirmMethod : null,
          trades: Number.isFinite(m.trades) ? m.trades : 0,
          winRate: Number.isFinite(m.winRatePct) ? m.winRatePct : null,
          expectancyR: Number.isFinite(m.expectancyR) ? m.expectancyR : null,
          maxDrawdownR: Number.isFinite(m.maxDrawdownR) ? m.maxDrawdownR : null,
          warning: cf.warning || null
        };
      })
    };
    mark('validation');
  }
  return vm;
}

function formatCardValue(key, v) {
  if (v === null || v === undefined) return NOT_AVAILABLE;
  if (typeof v === 'boolean') return v ? 'yes' : 'no';
  if (typeof v === 'number') return key === 'rewardToRisk' || key === 'plannedRiskPct' ? nf(v, 2) : nf(v);
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v)) return v.replace('T', ' ').slice(0, 19) + 'Z';
  return String(v);
}

/** HTML for the panel body. `esc` is injectable so the escaping is testable. */
export function orbPanelHtml(vm, esc = escDefault) {
  const pill = (b) => '<span class="oi-pill oi-' + esc(b.tone) + '"><b>' + esc(b.label) + '</b> ' + esc(b.value) + '</span>';
  const kv = (label, value, missing) => '<div class="oi-kv' + (missing ? ' oi-missing' : '') + '"><span>' + esc(label) + '</span><b class="mono">' + esc(value) + '</b></div>';
  if (vm.state === 'error') {
    return '<div class="oi-error" role="alert"><b>The reading failed.</b> ' + esc(vm.message || 'No answer from the analysis service.')
      + ' Nothing is shown in place of it: no level, no classification and no fallback estimate.</div>';
  }
  const out = [];
  /* the status line: what is on screen and when it was taken */
  out.push('<div class="oi-sec oi-status" id="oi-status" data-oi-section="status"><b class="oi-h">'
    + esc(vm.symbol || 'No instrument selected') + (vm.timeframe ? ' \u00b7 ' + esc(vm.timeframe) : '') + '</b>'
    + (vm.state === 'idle' || !vm.classification
      ? '<div class="oi-note" role="status">No reading yet. Choose an instrument and press Read again; nothing is displayed until the engines answer.</div>'
      : '<div class="oi-note" role="status">Read as of ' + esc(vm.classification.asOf || NOT_AVAILABLE)
        + (vm.card && vm.card.sourceModule ? ' by ' + esc(vm.card.sourceModule) : '') + '.</div>')
    + '</div>');

  /* the classification block: the merged label, the two engine labels beside it,
     and the reasons the engines gave — never a bare verdict */
  out.push('<div class="oi-sec" id="oi-classification" data-oi-section="classification"><b class="oi-h">Classification</b>'
    + '<div class="oi-pills">' + vm.badges.map(pill).join('') + '</div>'
    + (vm.classification && vm.classification.setupId ? '<div class="oi-note">Setup <span class="mono">' + esc(vm.classification.setupId) + '</span>'
      + (vm.classification.direction ? ' \u00b7 evidence points ' + esc(vm.classification.direction) : ' \u00b7 no direction is evidenced') + '.</div>' : '')
    + (vm.classification && vm.classification.reasons.length ? '<ul class="oi-list">' + vm.classification.reasons.map((r) => '<li>' + esc(r) + '</li>').join('') + '</ul>' : '')
    + (vm.message ? '<div class="oi-note" role="status">' + esc(vm.message) + '</div>' : '')
    + '</div>');

  if (vm.sessions) {
    out.push('<div class="oi-sec" id="oi-sessions" data-oi-section="sessions"><b class="oi-h">Sessions (' + esc(vm.sessions.current) + ')</b>'
      + (vm.sessions.note ? '<div class="oi-note">' + esc(vm.sessions.note) + '</div>' : '')
      + (vm.sessions.overlaps.length ? '<div class="oi-note">Sessions overlap here: ' + vm.sessions.overlaps.map(esc).join(', ') + '. The range is anchored to the governing session selected above, not to an average of them.</div>' : '')
      + '<table class="oi-tbl"><thead><tr><th>Session</th><th>Local open</th><th>Local close</th><th>Open UTC</th><th>Close UTC</th><th>Min</th><th>DST</th></tr></thead><tbody>'
      + vm.sessions.windows.map((w) => '<tr' + (w.active ? ' class="oi-active"' : '') + '><td>' + esc(w.label) + (w.governing ? '' : ' <span class="oi-sub">(context)</span>') + '</td><td class="mono">' + esc(w.openLocal) + '</td><td class="mono">' + esc(w.closeLocal)
        + '</td><td class="mono">' + esc(w.openUtc) + '</td><td class="mono">' + esc(w.closeUtc) + '</td><td class="mono">' + esc(w.durationMinutes) + '</td><td>'
        + esc(w.transition ? 'transition day' : (w.dst ? 'active' : 'standard')) + '</td></tr>').join('')
      + '</tbody></table></div>');
  }

  if (vm.range) {
    const r = vm.range;
    out.push('<div class="oi-sec" id="oi-range" data-oi-section="range"><b class="oi-h">Opening range · ' + esc(String(r.durationMinutes)) + ' min · ' + esc(r.sessionLabel) + '</b>'
      + '<div class="oi-grid">'
      + kv('Range high', r.high === null ? NOT_AVAILABLE : nf(r.high), r.high === null)
      + kv('Range low', r.low === null ? NOT_AVAILABLE : nf(r.low), r.low === null)
      + kv('Midpoint', r.midpoint === null ? NOT_AVAILABLE : nf(r.midpoint), r.midpoint === null)
      + kv('Width', r.width === null ? NOT_AVAILABLE : nf(r.width) + ' (' + pct(r.widthPct) + ', ' + nf(r.widthAtr, 2) + ' ATR)', r.width === null)
      + kv('Candles', r.bars == null ? NOT_AVAILABLE : String(r.bars), r.bars == null)
      + kv('Built from', r.sessionOpen ? r.sessionOpen.slice(0, 16).replace('T', ' ') + 'Z' : NOT_AVAILABLE, !r.sessionOpen)
      + kv('Range ends', r.end ? r.end.slice(0, 16).replace('T', ' ') + 'Z' : NOT_AVAILABLE, !r.end)
      + '</div>'
      + (r.quality ? '<div class="oi-note">Quality <b>' + esc(r.quality.classification) + '</b> · volatility state <b>' + esc(r.quality.volatilityState)
        + '</b> · ' + (r.quality.reliable ? 'reliable' : 'NOT reliable — ' + esc(r.quality.reason || 'insufficient history')) + ' · '
        + esc(String(r.quality.samples == null ? NOT_AVAILABLE : r.quality.samples)) + ' historical ranges' + (r.quality.historySufficient ? '' : ' (too few for a wide/narrow comparison)') + '.</div>' : '')
      + '</div>');
  }

  if (vm.breakouts) {
    const b = vm.breakouts;
    out.push('<div class="oi-sec" id="oi-breakouts" data-oi-section="breakouts"><b class="oi-h">Breakout ladder · ' + esc(String(b.attempts)) + ' attempt(s), '
      + esc(String(b.confirmed)) + ' confirmed, ' + esc(String(b.wickOnly)) + ' wick-only (not counted), ' + esc(String(b.failed)) + ' failed</b>'
      + (b.attempts === 0 ? '<div class="oi-note">No candle closed beyond the range in either direction. That is a result, not a gap: nothing is inferred.</div>' : '')
      + '<ol class="oi-list">' + b.ladder.map((x) => '<li><span class="mono">' + esc(x.time) + '</span> <b>' + esc(x.direction) + '</b> ' + esc(x.kind)
        + ' · level ' + esc(x.level === null ? NOT_AVAILABLE : nf(x.level)) + ' · extreme ' + esc(x.reached === null ? NOT_AVAILABLE : nf(x.reached)) + ' · ' + esc(x.status)
        + (x.evidence ? '<div class="oi-sub">' + esc(x.evidence) + '</div>' : '') + '</li>').join('') + '</ol>'
      + (b.retests.length ? '<ul class="oi-list">' + b.retests.map((t) => '<li>' + esc(t.outcome) + (t.evidence ? ' — ' + esc(t.evidence) : '') + '</li>').join('') + '</ul>' : '')
      + (b.falseBreakouts.length ? '<div class="oi-note oi-warn">' + b.falseBreakouts.length + ' false breakout(s): ' + b.falseBreakouts.map(esc).join(' ') + '</div>' : '')
      + (b.wickBreaches ? '<div class="oi-note">' + esc(String(b.wickBreaches)) + ' wick-only breach(es) recorded but not counted as breakouts.</div>' : '')
      + '</div>');
  }

  if (vm.bias) {
    const bi = vm.bias;
    out.push('<div class="oi-sec" id="oi-bias" data-oi-section="bias"><b class="oi-h">Daily bias · ' + esc(bi.bias) + '</b>'
      + (bi.status !== 'OK' ? '<div class="oi-note">Withheld: ' + esc(bi.status) + (bi.insufficientReason ? ' — ' + esc(bi.insufficientReason) : '') + '.</div>'
        : '<div class="oi-note">Net score ' + esc(String(bi.netScore)) + ' · evidence coverage ' + pct(bi.coverage) + ' · '
          + (bi.enoughEvidence ? 'enough independent evidence to state a direction' : 'not enough independent evidence: ' + esc(bi.insufficientReason || 'see factors')) + '.</div>')
      + '<table class="oi-tbl"><thead><tr><th>Factor</th><th>Group</th><th>Value</th><th>Weight</th><th>Vote</th><th>Read</th></tr></thead><tbody>'
      + bi.factors.map((f) => '<tr><td>' + esc(f.key) + '</td><td>' + esc(f.group) + '</td><td class="mono">' + esc(f.value === null ? NOT_AVAILABLE : nf(f.value, 4))
        + '</td><td class="mono">' + esc(f.weight === null ? NOT_AVAILABLE : nf(f.weight, 2)) + '</td><td class="mono">' + esc(String(f.vote)) + '</td><td>' + esc(f.read || '') + '</td></tr>').join('')
      + '</tbody></table>'
      + (bi.conflicting.length ? '<div class="oi-note oi-warn">Conflict: ' + bi.conflicting.map(esc).join(' ') + '</div>' : '')
      + '</div>');
  }

  if (vm.smc) {
    const s = vm.smc;
    out.push('<div class="oi-sec" id="oi-smc" data-oi-section="smc"><b class="oi-h">Smart-money sequence · ' + esc(String(s.sweeps)) + ' sweep(s), '
      + esc(String(s.setups)) + ' setup(s)</b>'
      + (!s.available ? '<div class="oi-note">SMC engine unavailable: ' + esc(s.reason || 'insufficient candles') + '.</div>' : '')
      + (s.funnel.length ? '<ol class="oi-stages">' + s.funnel.map((st) => '<li class="' + (st.satisfied ? 'oi-pass" data-pass="true' : 'oi-pend" data-pass="false') + '">'
        + esc(st.label) + '<span>' + (st.satisfied ? 'evidenced' : 'not yet evidenced') + '</span>' + (st.evidence ? '<div class="oi-sub">' + esc(st.evidence) + '</div>' : '') + '</li>').join('') + '</ol>' : '')
      + (s.best ? '<div class="oi-note">Sequence status <b>' + esc(s.best.status) + '</b> · ' + esc(String(s.best.stagesCompleted)) + ' of ' + esc(String(s.best.stagesTotal)) + ' stages'
        + (s.best.next ? ' · waiting on <b>' + esc(s.best.next.label || s.best.next.key) + '</b>' + (s.best.next.evidence ? ' — ' + esc(s.best.next.evidence) : '') : (s.best.status === 'BUY_CONFIRMED' || s.best.status === 'SELL_CONFIRMED' ? ' · all mandatory conditions evidenced' : ' · nothing further to wait for')) + '.</div>' : '')
      + (s.rejectedPlan ? '<div class="oi-note oi-warn">Plan rejected (' + esc(s.rejectedPlan.code) + '): ' + esc(s.rejectedPlan.reason) + ' No level is displayed in its place.</div>' : '')
      + (s.plan ? '<div class="oi-grid">' + kv('Entry zone', s.plan.entry === null ? NOT_AVAILABLE : nf(s.plan.entry), s.plan.entry === null)
        + kv('Stop', s.plan.stop === null ? NOT_AVAILABLE : nf(s.plan.stop), s.plan.stop === null)
        + (s.plan.targets || []).slice(0, 3).map((t, i) => kv('TP' + (i + 1) + (t.r != null ? ' (' + nf(t.r, 2) + 'R)' : ''), t.price === null ? NOT_AVAILABLE : nf(t.price), t.price === null)).join('')
        + kv('Reward:risk TP1', s.plan.rewardToRisk && s.plan.rewardToRisk.tp1 != null ? nf(s.plan.rewardToRisk.tp1, 2) : NOT_AVAILABLE, !(s.plan.rewardToRisk && s.plan.rewardToRisk.tp1 != null))
        + '</div>' + (s.plan.stopBasis ? '<div class="oi-note">Stop basis: ' + esc(s.plan.stopBasis) + '.</div>' : '') : '')
      + '</div>');
  }

  if (vm.card) {
    const c = vm.card;
    out.push('<div class="oi-sec" id="oi-card" data-oi-section="card"><b class="oi-h">Signal card (' + esc(c.version || 'signal-card-v1') + ') · ' + esc(c.sourceModule || 'ORB Intelligence') + '</b>'
      + '<div class="oi-grid">' + c.fields.map((f) => kv(f.label, f.value, f.missing)).join('') + '</div>'
      + '<div class="oi-note">Sequence stages ' + esc(String(c.stages[0])) + ' of ' + esc(String(c.stages[1])) + ' · validity <b>' + esc(c.sequenceStatus || c.blockedAt || NOT_AVAILABLE) + '</b>'
      + (c.countdown !== null ? ' · validity window ' + esc(String(c.countdown)) + 's remaining' : '') + '.</div>'
      + '<div class="oi-conf" id="oi-confidence"><span>Evidence coverage</span><b class="mono">' + esc(c.confidence === null ? NOT_AVAILABLE : nf(c.confidence, 1) + '%') + '</b>'
      + '<i>not a probability of profit</i></div>'
      + (c.missing.length ? '<div class="oi-note oi-warn" id="oi-missing">Not computed by the engine, so left blank rather than guessed: ' + c.missing.map(esc).join(', ') + '.</div>' : '')
      + (c.invalidationReason ? '<div class="oi-note oi-warn">Invalidated: ' + esc(c.invalidationReason) + '</div>' : '')
      + '<ul class="oi-list">' + c.disclaimers.map((d) => '<li>' + esc(d) + '</li>').join('') + '</ul>'
      + '</div>');
  }

  if (vm.evidence.length) {
    out.push('<div class="oi-sec" id="oi-evidence" data-oi-section="evidence"><b class="oi-h">Evidence trail (' + esc(String(vm.evidence.length)) + ')</b><ul class="oi-list oi-small">'
      + vm.evidence.map((e) => '<li>' + esc(e) + '</li>').join('') + '</ul></div>');
  }

  if (vm.validation) {
    const v = vm.validation;
    out.push('<div class="oi-sec" id="oi-validation" data-oi-section="validation"><b class="oi-h">Walk-forward validation (out-of-sample only)</b>'
      + (v.guards ? '<div class="oi-note">' + esc(v.guards.lookAhead) + ' ' + esc(v.guards.leakage) + ' ' + esc(v.guards.survivorship) + '</div>' : '')
      + (v.rows.length ? '' : '<div class="oi-note">No configuration produced out-of-sample trades'
        + (v.status && v.status !== 'OK' ? ' (' + esc(v.status) + ')' : '') + '. Nothing is reported as a result.</div>')
      + (v.rows.length ? '<table class="oi-tbl"><thead><tr><th>Strategy</th><th>Range</th><th>Confirm</th><th>Trades</th><th>Win %</th><th>Expectancy R</th><th>Max DD R</th></tr></thead><tbody>' : '')
      + v.rows.map((r) => '<tr><td>' + esc(r.strategy) + '</td><td class="mono">' + esc(r.duration === null ? NOT_AVAILABLE : String(r.duration) + 'm') + '</td><td>' + esc(r.method || '')
        + '</td><td class="mono">' + esc(String(r.trades)) + '</td><td class="mono">' + esc(r.winRate === null ? NOT_AVAILABLE : nf(r.winRate, 1) + '%') + '</td>'
        + '<td class="mono">' + esc(r.expectancyR === null ? NOT_AVAILABLE : nf(r.expectancyR, 2)) + '</td><td class="mono">' + esc(r.maxDrawdownR === null ? NOT_AVAILABLE : nf(r.maxDrawdownR, 2)) + '</td></tr>').join('')
      + (v.rows.length ? '</tbody></table>' : '')
      + v.rows.filter((r) => r.warning).map((r) => '<div class="oi-note oi-warn">' + esc(r.strategy) + ' ' + esc(String(r.duration)) + 'm: ' + esc(r.warning) + '</div>').join('')
      + (v.resolutionRule ? '<div class="oi-note">Resolution rule: ' + esc(v.resolutionRule) + '</div>' : '')
      + '<div class="oi-note">These are hypothetical engine outcomes on past candles with the cost model shown by the API. They do not predict anything and are not a statement of achievable profit.</div>'
      + '</div>');
  }

  out.push('<div class="oi-legal">' + ORB_UI_DISCLAIMERS.map((d) => '<span>' + esc(d) + '</span>').join('') + '</div>');
  return out.join('');
}

/**
 * Mount the panel. `root` is a container already inside an existing view.
 *
 * @param {Element} root
 * @param {object} opts
 *   symbols   () => [{s, n}]        instrument choices (injected: no catalogue import here)
 *   post      (path, body) => Promise<any>   transport, injectable for tests
 *   onRead    (vm) => void          observer for the host page
 */
export function mountOrbPanel(root, opts = {}) {
  if (!root) return null;
  const esc = opts.esc || escDefault;
  const post = opts.post || defaultPost;
  const timeframes = (opts.timeframes && opts.timeframes.length ? opts.timeframes : ['5M', '15M', '1H']).map(String);
  const durations = (opts.durations && opts.durations.length ? opts.durations : [15, 30, 60]).map(Number);
  const state = { symbol: opts.symbol || null, timeframe: timeframes[0], duration: durations[0], vm: orbViewModel({ status: 'idle' }), busy: false };
  let lastPayload = null, lastSessions = null;

  root.classList.add('oi-root');
  root.innerHTML = '<div class="oi-bar">'
    + '<label class="field"><span>Instrument</span><select class="input mono" id="oiSym">'
    + ((typeof opts.symbols === 'function' ? opts.symbols() : []) || []).map((I) => '<option value="' + esc(I.s) + '">' + esc(I.s + (I.n ? ' \u2014 ' + I.n : '')) + '</option>').join('')
    + '</select></label>'
    + '<label class="field"><span>Chart</span><select class="input mono" id="oiTf">' + timeframes.map((t) => '<option>' + esc(t) + '</option>').join('') + '</select></label>'
    + '<label class="field"><span>Range</span><select class="input mono" id="oiDur">' + durations.map((d) => '<option value="' + d + '">' + d + ' min</option>').join('') + '</select></label>'
    + '<button class="btn sm primary" id="oiBtn" type="button">Read again</button>'
    + '<button class="btn sm" id="oiValidate" type="button">Validate out-of-sample</button>'
    + '<span class="pill" id="oiFeed">Not read yet</span>'
    + '</div><div id="oiBody"></div>';
  const q = (sel) => root.querySelector(sel);
  const paint = () => {
    q('#oiBody').innerHTML = orbPanelHtml(state.vm, esc);
    if (typeof opts.onRead === 'function') { try { opts.onRead(state.vm); } catch (_e) { /* a host-page observer must never break the panel */ } }
  };
  const feed = (text) => { const el = q('#oiFeed'); if (el) el.textContent = text; };
  const pick = () => ({
    symbol: (q('#oiSym') || {}).value || state.symbol,
    timeframe: (q('#oiTf') || {}).value || state.timeframe,
    duration: Number((q('#oiDur') || {}).value) || state.duration
  });

  async function read() {
    if (state.busy) return;
    const p = pick();
    if (!p.symbol) { feed('No instrument selected'); return; }
    Object.assign(state, p);
    state.busy = true; feed('Reading ' + p.symbol + '\u2026');
    try {
      const body = { symbol: p.symbol, timeframe: p.timeframe, durations: [p.duration], bars: 700 };
      const [combined, sessions] = await Promise.all([
        post('/api/orb/combined', body),
        post('/api/orb/sessions', { symbol: p.symbol }).catch(() => null)
      ]);
      lastPayload = combined; lastSessions = sessions;
      state.vm = orbViewModel({ combined, sessions, validation: null, status: 'ready' });
      paint(); feed(p.symbol + ' \u00b7 ' + (state.vm.classification ? state.vm.classification.code : 'read'));
    } catch (e) {
      /* a failed read never leaves a stale reading looking current */
      lastPayload = null; lastSessions = null;
      state.vm = orbViewModel({ status: 'error', message: safeReason(String((e && e.message) || e || 'no answer')) });
      paint(); feed('Reading failed');
    } finally { state.busy = false; }
  }

  async function validate() {
    if (state.busy) return;
    if (!lastPayload) { feed('Read the instrument first'); return; }
    const p = pick();
    state.busy = true; feed('Validating ' + p.symbol + '\u2026');
    try {
      const validation = await post('/api/orb/backtest', {
        symbol: p.symbol, timeframe: p.timeframe, durations: [p.duration],
        strategies: ['ORB', 'SMC', 'COMBINED'], folds: 3, bars: 1200
      });
      state.vm = orbViewModel({ combined: lastPayload, sessions: lastSessions, validation, status: 'ready' });
      paint(); feed('Validated out-of-sample');
    } catch (e) {
      feed('Validation failed: ' + safeReason(String((e && e.message) || e || 'no answer')));
    } finally { state.busy = false; }
  }

  const onChange = () => { read(); };
  q('#oiBtn').addEventListener('click', read);
  q('#oiValidate').addEventListener('click', validate);
  q('#oiSym').addEventListener('change', onChange);
  q('#oiTf').addEventListener('change', onChange);
  q('#oiDur').addEventListener('change', onChange);
  paint();
  return { state, read, validate, vm: () => state.vm, dispose() { root.innerHTML = ''; root.classList.remove('oi-root'); } };
}

/** Never echo a raw provider error to the screen: it can carry account text. */
export function safeReason(text) {
  const s = String(text == null ? '' : text).slice(0, 160);
  if (/rate.?limit|too many requests|\b429\b/i.test(s)) return 'too many analysis requests in the last minute; try again shortly';
  if (/insufficient_history|not enough closed candles/i.test(s)) return 'not enough closed candles were available for a range';
  if (/orb_disabled/i.test(s)) return 'the opening-range module is switched off on this deployment';
  if (/invalid_symbol/i.test(s)) return 'the instrument is not recognised by the analysis module';
  if (/invalid_granularity/i.test(s)) return 'that chart is not offered for opening ranges';
  if (/orb_policy_mismatch/i.test(s)) return 'the module is only served on an analysis-only deployment';
  /* a bare snake_case code is one of ours, so it can be shown; free-form error
     text can carry account numbers or provider wording this panel has no
     business repeating, and is replaced by the network sentence below */
  if (/^[A-Za-z][A-Za-z0-9_.-]{1,63}$/.test(s) && !/[ ?/]/.test(s)) return 'the analysis service reported: ' + s.replace(/[_.-]+/g, ' ');
  if (/fetch|network|timeout|abort|econn/i.test(s)) return 'the analysis service could not be reached';
  return 'the analysis service refused the request. No result is shown in its place.';
}

async function defaultPost(path, body) {
  if (ORB_ENDPOINTS.indexOf(path) < 0) throw new Error('orb endpoint not allowed by the panel');
  const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new Error((j && j.error) || ('analysis service returned ' + r.status));
  return j;
}
