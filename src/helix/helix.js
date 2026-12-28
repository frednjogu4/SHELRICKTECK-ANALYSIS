/* HELIX is an independent, sample-data view. It never contacts a broker or data provider. */

export const HELIX_INSTRUMENTS = Object.freeze({
  NQ: { score: '8.2', entry: '26,825', t1: '19,500', t2: '27,500', stop: '26,600', rr: '1:1.44', components: ['7.8', '7.1', '7.0', '8.8', '7.2'], thesis: 'Trending CPR + positive GEX + <strong>ORB breakout 71% WR.</strong> AMD manip phase active — continuation expected.' },
  ES: { score: '7.6', entry: '7,160', t1: '7,130', t2: '7,190', stop: '7,145', rr: '1:2.00', components: ['7.2', '6.9', '7.1', '8.1', '6.7'], thesis: 'Trending CPR + positive GEX + <strong>ORB breakout 68% WR.</strong> AMD manip phase active — continuation expected.' },
  MNQ: { score: '8.2', entry: '26,825', t1: '19,500', t2: '27,500', stop: '26,600', rr: '1:1.44', components: ['7.8', '7.1', '7.0', '8.8', '7.2'], thesis: 'Trending CPR + positive GEX + <strong>ORB breakout 71% WR.</strong> AMD manip phase active — continuation expected.' },
  MES: { score: '7.6', entry: '7,160', t1: '7,130', t2: '7,190', stop: '7,145', rr: '1:2.00', components: ['7.2', '6.9', '7.1', '8.1', '6.7'], thesis: 'Trending CPR + positive GEX + <strong>ORB breakout 68% WR.</strong> AMD manip phase active — continuation expected.' }
});

export const HELIX_SIGNALS = Object.freeze([
  { id: 'fed-1', time: '11:37', category: 'MACRO', tags: ['MACRO'], title: 'Fed Speak', description: 'Powell: "data dependent, no rush to cut" — neutral interpretation. Market pricing 2 cuts in 2026.' },
  { id: 'gamma', time: '11:40', category: 'GEX', tags: ['GEX', 'EDGE'], title: 'Gamma Flip Distance', description: 'Current price 61pts above Gamma Flip 26,600. <span class="hx-green">Positive regime holding</span> — mean reversion dampened.' },
  { id: 'wall', time: '11:42', category: 'GEX', tags: ['GEX', 'EDGE'], title: 'Call Wall Magnetic', description: 'Price approaching Call Wall 27,500 — <strong>strong resistance zone.</strong> GEX absorption likely near this level.' },
  { id: 's2', time: '11:46', category: 'SIGNAL', tags: ['SIGNAL', 'FLOW', 'EDGE'], title: 'S2 IB Extension', description: 'IB High tested and held — <strong>58% probability of extension.</strong> FrankenFlow conviction 8.4.' },
  { id: 'event', time: '11:49', category: 'ALERT', tags: ['ALERT'], title: 'Macro Event Alert', description: '<span class="hx-red">CPI data in 12 minutes</span> — consider reducing size or going flat. Pre-event blackout recommended.' },
  { id: 'fed-2', time: '11:51', category: 'MACRO', tags: ['MACRO'], title: 'Fed Speak', description: 'Powell: "data dependent, no rush to cut" — neutral interpretation. Market pricing 2 cuts in 2026.' }
]);

const FILTERS = ['ALL', 'SIGNAL', 'GEX', 'FLOW', 'MACRO', 'EDGE', 'ALERT'];
const PANELS = {
  'pre-market': { title: 'Pre-Market', text: 'A sample pre-market briefing for the reference session. No live calendar or market feed is connected.', items: [['Session', 'Lunch · 65 minutes remaining'], ['Macro', 'CPI data in 12 minutes'], ['Bias', 'Positive GEX + narrow CPR']] },
  markets: { title: 'Markets', text: 'Choose an instrument from the top bar to switch the sample trade parameters. Values are illustrative, not executable quotes.', items: [['Equity index', 'NQ / MNQ · Nasdaq-100'], ['Equity index', 'ES / MES · S&P 500'], ['Cross-market', 'VIX, DXY, 10Y, GLD, BTC and NVDA']] },
  playbook: { title: 'Playbook', text: 'The reference setup is an ORB long with a high-conviction component stack. This is a visual example, not trading advice.', items: [['Setup', 'ORB LONG · trend + positive GEX'], ['Confirmation', 'GEX · EDGE · FLOW · TF aligned'], ['Invalidation', 'Close below the displayed stop']] },
  flow: { title: 'Flow', text: 'Sample order-flow and component readings from the reference dashboard.', items: [['AlphaFlow', '7.0 / 10'], ['FrankenFlow', '8.8 / 10'], ['Order Flow', '7.2 / 10']] },
  gamma: { title: 'Gamma', text: 'Sample gamma exposure context. Dealer hedging is described for illustration only.', items: [['Regime', 'Positive GEX'], ['Gamma flip', '26,600'], ['Call wall', '27,500']] },
  edge: { title: 'Edge', text: 'The reference edge combines component agreement with the confidence stack.', items: [['SteelyEdge', '7.1 / 10'], ['Alignment', '★★★★★ · strong align'], ['Master conviction', '8.2 / 10']] },
  scanner: { title: 'Scanner', text: 'Use the instrument buttons to inspect the available sample markets. There is no background scanning or broker connection.', items: [['NQ', 'Nasdaq-100 futures'], ['ES', 'S&P 500 futures'], ['MNQ / MES', 'Micro contracts']] },
  history: { title: 'Review', text: 'This view is a static reference snapshot; it does not store trades or connect to account history.', items: [['Today', '0 trades'], ['P&L', '+0.0R'], ['Status', 'NORMAL']] },
  help: { title: 'About HELIX', text: 'HELIX is a separate sample dashboard inspired by the supplied reference. All prices, signals, times and trade parameters are illustrative.', items: [['Data', 'Sample only · no live feed'], ['Execution', 'No broker connection or order placement'], ['Workspace', 'The original Shelricktech dashboard remains available']] },
  sim: { title: 'Simulation mode', text: 'All HELIX market data is sample data. The SIM indicators are not a broker connection and cannot place orders.', items: [['Mode', 'SIM / sample data'], ['Broker', 'Not connected'], ['Orders', 'Unavailable in this view']] },
  account: { title: 'Workspace', text: 'HELIX is independent from your Shelricktech workspace. Switching views does not place an order or change a broker connection.', items: [['Current view', 'HELIX · sample dashboard'], ['Original workspace', 'Shelricktech remains available']] },
  commands: { title: 'Command palette', text: 'Quick actions for this sample dashboard.', items: [['Dashboard', 'Close this panel'], ['Signal feed', 'Go to Signal Intelligence'], ['Trade parameters', 'Go to the sample trade setup'], ['Confidence', 'Go to Confidence Stack']] }
};

function escape(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
}

function icon(name) {
  const paths = {
    arrow: '<path d="M7 17 17 7M7 7h10v10"/>',
    chevron: '<path d="m6 9 6 6 6-6"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19M5 19l1.4-1.4M17.6 6.4 19 5"/>',
    grid: '<rect x="3" y="3" width="6" height="6" rx="1"/><rect x="15" y="3" width="6" height="6" rx="1"/><rect x="3" y="15" width="6" height="6" rx="1"/><rect x="15" y="15" width="6" height="6" rx="1"/>',
    history: '<path d="M3 12a9 9 0 1 1 2.7 6.4M3 4v5h5m4-2v5l3 2"/>',
    help: '<circle cx="12" cy="12" r="9"/><path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 2-3 4m.1 3h.01"/>',
    command: '<path d="M9 7V5a2 2 0 1 0-2 2h10a2 2 0 1 0-2-2v14a2 2 0 1 0 2-2H7a2 2 0 1 0 2 2V7Z"/>',
    external: '<path d="M14 4h6v6m0-6-9 9m7 0v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h6"/>'
  };
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || ''}</svg>`;
}

function logo() {
  return `<svg class="hx-logo" viewBox="0 0 43 43" fill="none" aria-hidden="true"><defs><linearGradient id="hx-logo-gradient" x1="7" y1="3" x2="35" y2="40" gradientUnits="userSpaceOnUse"><stop stop-color="#9a89ff"/><stop offset=".45" stop-color="#48e7ff"/><stop offset="1" stop-color="#00e4a4"/></linearGradient></defs><path d="M34 3C29 8 7 9 7 15c0 6 28 7 28 14 0 6-20 8-28 13" stroke="url(#hx-logo-gradient)" stroke-width="2.5" stroke-linecap="round"/><path d="M33 3C24 8 11 10 11 15c0 5 20 7 20 13 0 5-13 8-21 13" stroke="url(#hx-logo-gradient)" stroke-width="1" opacity=".75" stroke-linecap="round"/><path d="M34 3c-4 2-8 4-12 5m-6 27-5 3" stroke="#8bdcff" stroke-width="1" stroke-linecap="round" opacity=".8"/></svg>`;
}

const QUOTES = [
  ['CL', '81.76', '+0.42%', true], ['ES', '7,161.25', '+0.38%', true], ['VIX', '17.42', '-0.1%', false], ['DXY', '104.22', '-0.12%', false], ['10Y', '4.42%', '+2bp', true], ['GLD', '218.40', '+0.22%', true], ['BTC', '64,488', '+1.24%', true], ['NVDA', '875.40', '+1.82%', true], ['NQ', '26,825.50', '+0.46%', true], ['ES', '7,161.25', '+0.38%', true], ['VIX', '17.42', '-0.1%', false]
];

function quoteMarkup() {
  return QUOTES.map(([symbol, value, change, up]) => `<span class="hx-quote"><b>${symbol}</b> ${value} <em class="${up ? 'hx-up' : 'hx-down'}">${up ? '▲' : '▼'}${change}</em></span>`).join('');
}

function componentMarkup() {
  const names = ['SteelyGamma', 'SteelyEdge', 'AlphaFlow', 'FrankenFlow', 'Order Flow'];
  return names.map((name, index) => `<div class="hx-component ${index === 0 ? 'amber' : index === 3 ? 'green' : ''}" data-component="${index}"><span class="hx-component-label">${name}</span><div class="hx-bar" aria-hidden="true"><i style="--value:${Number(HELIX_INSTRUMENTS.NQ.components[index]) * 10}%"></i></div><span class="hx-component-value">${HELIX_INSTRUMENTS.NQ.components[index]}</span></div>`).join('');
}

function markup() {
  return `
    <header class="hx-topbar">
      <div class="hx-brand"><a class="hx-logo-link" href="#/helix" data-helix-open aria-label="HELIX home">${logo()}</a><span class="hx-brand-copy"><a class="hx-brand-name" href="#/helix" data-helix-open aria-label="HELIX by SteelySystems">H<span>E</span>L<span>I</span>X</a><span class="hx-brand-sub"><span>by</span> <strong>STEELYSYSTEMS</strong> <span class="hx-version">v6.1</span><a class="hx-workspace" href="#/overview" data-helix-exit title="Open the original Shelricktech workspace">Shelricktech ${icon('arrow')}</a></span></span></div>
      <nav class="hx-nav" aria-label="HELIX navigation">
        <div class="hx-nav-group"><span class="hx-nav-label">PREP</span><button type="button" class="hx-nav-btn" data-helix-panel="pre-market" aria-pressed="false">Pre-Market</button><button type="button" class="hx-nav-btn" data-helix-panel="markets" aria-pressed="false">Markets</button><button type="button" class="hx-nav-btn" data-helix-panel="playbook" aria-pressed="false">Playbook</button></div>
        <div class="hx-nav-group"><span class="hx-nav-label">TRADE</span><button type="button" class="hx-nav-btn" data-helix-action="dashboard" aria-pressed="true">Dashboard</button><button type="button" class="hx-nav-btn" data-helix-panel="flow" aria-pressed="false">Flow</button><button type="button" class="hx-nav-btn" data-helix-panel="gamma" aria-pressed="false">Gamma</button><button type="button" class="hx-nav-btn" data-helix-panel="edge" aria-pressed="false">Edge</button><button type="button" class="hx-nav-btn" data-helix-panel="scanner" aria-pressed="false">Scanner</button></div>
        <div class="hx-nav-group"><span class="hx-nav-label">REVIEW</span><button type="button" class="hx-nav-btn" data-helix-panel="history" aria-label="Review history" title="Review history" aria-pressed="false">${icon('history')}</button><button type="button" class="hx-nav-btn" data-helix-panel="help" aria-label="Help" title="Help" aria-pressed="false">${icon('help')}</button></div>
      </nav>
      <div class="hx-controls" aria-label="Dashboard controls">
        <button type="button" class="hx-control focus" data-helix-action="focus" aria-pressed="false" title="Toggle focus mode"><i class="hx-dot"></i> FOCUS</button>
        <button type="button" class="hx-control sim" data-helix-panel="sim" title="Sample data only — no broker connection"><i class="hx-dot amber"></i> SIM</button>
        <button type="button" class="hx-control key optional" data-helix-action="commands" title="Command palette (Ctrl or Command + K)" aria-label="Command palette">${icon('command')} <span>K</span></button>
        <button type="button" class="hx-control icon optional" data-helix-action="brightness" aria-pressed="false" title="Toggle display brightness" aria-label="Toggle display brightness">${icon('sun')}</button>
        <button type="button" class="hx-control icon optional" data-helix-action="density" aria-pressed="false" title="Toggle text size" aria-label="Toggle text size">Aa</button>
        <button type="button" class="hx-control icon layout" data-helix-action="layout" aria-pressed="false" title="Toggle panel layout" aria-label="Toggle panel layout">${icon('grid')}${icon('chevron').replace('viewBox', 'class="hx-caret" viewBox')}</button>
        <div class="hx-instruments" role="group" aria-label="Sample instruments"><button type="button" class="hx-instrument" data-helix-instrument="NQ" aria-pressed="true">NQ</button><button type="button" class="hx-instrument" data-helix-instrument="ES" aria-pressed="false">ES</button><button type="button" class="hx-instrument" data-helix-instrument="MNQ" aria-pressed="false">MNQ</button><button type="button" class="hx-instrument" data-helix-instrument="MES" aria-pressed="false">MES</button></div>
        <button type="button" class="hx-control sim trailing" data-helix-panel="sim" title="Simulation mode — sample data only"><i class="hx-dot off"></i> SIM</button>
        <button type="button" class="hx-avatar" data-helix-panel="account" title="Workspace menu" aria-label="Open workspace menu">S</button>
      </div>
    </header>
    <div class="hx-news" aria-label="Sample news ticker"><span class="hx-news-label"><i class="hx-dot"></i> FJ NEWS</span><div class="hx-news-track"><span class="hx-news-item"><span class="hx-news-time">8:36</span> <span class="hx-news-type">PCE</span> <b>Inflation cooling faster than expected, 3rd consecutive beat</b></span><span class="hx-news-item"><span class="hx-news-time">8:34</span> <span class="hx-news-type">FED</span> Fed's Waller: "Recent data gives us comfort to be patient on rates" — no urgency to cut</span><span class="hx-news-item"><span class="hx-news-time">8:32</span> <span class="hx-news-type flash">FLASH</span> <b>NVDA +2.5% pre-market after CoreWeave 10B signals sustained AI demand</b></span></div></div>
    <div class="hx-quotes" aria-label="Sample market quotes"><span class="hx-feed-label" title="Sample market data — not a live feed"><i class="hx-dot"></i> SAMPLE DATA</span><span class="hx-feed-off" title="No live feed connected"><i class="hx-dot off"></i> OFF</span><div class="hx-quote-track">${quoteMarkup()}</div></div>
    <section class="hx-session" aria-label="Sample session status"><div class="hx-session-left"><span class="hx-session-phase"><i class="hx-dot amber"></i> LUNCH</span><time class="hx-clock" title="Reference snapshot time, not a live clock">9:53:38 AM MT</time><span class="hx-session-note">65m remaining in session</span></div><div class="hx-session-right"><div class="hx-session-stat"><span>TODAY</span><b>0 trades</b></div><div class="hx-session-stat"><span>P&amp;L</span><b class="hx-up">+0.0R</b></div><div class="hx-session-stat"><span>STATUS</span><b class="hx-up"><small>NORMAL</small></b></div></div></section>
    <section class="hx-pulse" aria-labelledby="hxPulseTitle"><i class="hx-dot"></i><div class="hx-pulse-body"><h2 id="hxPulseTitle">AI MARKET PULSE</h2><p id="hxPulseText" data-helix-pulse-text><strong>Positive GEX + narrow CPR active</strong> — dealer hedging creates mechanical bid for ORB longs. S1 setup at 26,595, S0 (Gamma Flip). <span class="hx-pulse-mock">MOCK</span></p></div><button type="button" class="hx-pulse-toggle" data-helix-action="pulse" aria-label="Collapse AI Market Pulse" aria-expanded="true" aria-controls="hxPulseText">${icon('chevron')}</button></section>
    <main class="hx-main" aria-label="HELIX sample trading dashboard"><h1 class="hx-sr">HELIX trading dashboard</h1><div class="hx-left">
      <section class="hx-panel hx-master" aria-labelledby="hxMasterTitle"><header class="hx-panel-head"><div class="hx-panel-title"><h2 id="hxMasterTitle">MASTER CONVICTION SIGNAL</h2><span class="hx-tag">HIGH CONVICTION LONG</span></div><div class="hx-panel-meta"><span data-helix-symbol>NQ</span><span>· 9:34 AM MT</span><i class="hx-dot off"></i><span>OFF</span></div></header>
        <div class="hx-master-grid"><div class="hx-gauge-area"><div class="hx-gauge" role="img" aria-label="Master conviction: 8.2 out of 10"><svg viewBox="0 0 240 149" aria-hidden="true"><defs><linearGradient id="hx-gauge-gradient" x1="15" y1="125" x2="225" y2="125" gradientUnits="userSpaceOnUse"><stop stop-color="#00d8ed"/><stop offset=".55" stop-color="#00e4bd"/><stop offset="1" stop-color="#00e5a2"/></linearGradient><filter id="hx-needle-shadow" x="-40%" y="-40%" width="180%" height="180%"><feDropShadow dx="0" dy="2" stdDeviation="2" flood-color="#030a13" flood-opacity=".8"/></filter></defs><path d="M28 127a92 92 0 0 1 184 0" fill="none" stroke="#1c2939" stroke-width="10" stroke-linecap="round"/><path data-helix-gauge="progress" d="M28 127a92 92 0 0 1 184 0" fill="none" stroke="url(#hx-gauge-gradient)" stroke-width="10" stroke-linecap="round" pathLength="100" stroke-dasharray="82 100"/><g filter="url(#hx-needle-shadow)"><line data-helix-gauge="needle" x1="120" y1="127" x2="191" y2="78" stroke="#ecf7ff" stroke-width="3" stroke-linecap="round"/><circle cx="120" cy="127" r="9" fill="#0b1722" stroke="#04e4ee" stroke-width="3"/><circle cx="120" cy="127" r="3" fill="#00e3b2"/></g></svg><div class="hx-gauge-number"><strong data-helix-score>8.2</strong><span>CONVICTION</span></div></div><span class="hx-tag sim hx-gauge-sim"><i class="hx-dot amber"></i> SIM</span><div class="hx-conviction"><span>▲</span> HIGH CONVICTION LONG</div><p class="hx-gauge-note">GEX · EDGE · FLOW · TF ALIGNED</p></div>
        <div class="hx-components" id="hxComponents"><h3 class="hx-subtitle">COMPONENT BREAKDOWN</h3>${componentMarkup()}<div class="hx-combined"><span>COMBINED</span><div class="hx-bar" aria-hidden="true"><i data-helix-combined-bar style="--value:82%"></i></div><strong data-helix-score>8.2</strong></div><div class="hx-thesis"><h3 class="hx-subtitle">THESIS</h3><p data-helix-thesis>${HELIX_INSTRUMENTS.NQ.thesis}</p></div></div>
        <div class="hx-trade" id="hxTrade"><h3 class="hx-subtitle">TRADE PARAMETERS</h3><dl><div class="hx-trade-row"><dt>SIGNAL</dt><dd class="hx-up">ORB LONG</dd></div><div class="hx-trade-row"><dt>ENTRY</dt><dd data-helix-field="entry">26,825</dd></div><div class="hx-trade-row"><dt>T1 (HVL)</dt><dd class="hx-up" data-helix-field="t1">19,500</dd></div><div class="hx-trade-row"><dt>T2 (WALL)</dt><dd class="hx-up" data-helix-field="t2">27,500</dd></div><div class="hx-trade-row"><dt>STOP</dt><dd class="hx-down" data-helix-field="stop">26,600</dd></div><div class="hx-trade-row"><dt>R:R (T2)</dt><dd class="hx-amber" data-helix-field="rr">1:1.44</dd></div><div class="hx-trade-row"><dt>AMD</dt><dd class="hx-amber hx-dot-value">MANIP <i class="hx-dot amber"></i></dd></div></dl><div class="hx-invalidation"><span>INVALIDATION</span>Close below <strong data-helix-field="stop">26,600</strong></div></div></div>
      </section>
      <section class="hx-panel hx-confidence" id="hxConfidence" aria-labelledby="hxConfidenceTitle"><header class="hx-panel-head"><div class="hx-panel-title"><h2 id="hxConfidenceTitle">CONFIDENCE STACK</h2><span class="hx-alignment"><span>★★★★★</span> STRONG ALIGN</span></div><div class="hx-panel-meta"><span data-helix-symbol>NQ</span><span>· 11:55 AM MT</span><span class="hx-tag sim"><i class="hx-dot amber"></i> SIM</span></div></header><ul class="hx-confidence-list"><li class="hx-confidence-row"><span class="hx-confidence-icon">✓</span><span>GEX Regime</span><span class="hx-confidence-detail">POSITIVE · -19439pt t…</span><span class="hx-confidence-value">+1.2</span></li><li class="hx-confidence-row"><span class="hx-confidence-icon">✓</span><span>AMD Phase</span><span class="hx-confidence-detail">DISTRIBUTION</span><span class="hx-confidence-value">+1.0</span></li><li class="hx-confidence-row"><span class="hx-confidence-icon">✓</span><span>Trend (MTF)</span><span class="hx-confidence-detail">UP · 3/3 aligned</span><span class="hx-confidence-value">+0.8</span></li><li class="hx-confidence-row"><span class="hx-confidence-icon warn">◐</span><span>CVD Divergence</span><span class="hx-confidence-detail">NONE · CVD +0</span><span class="hx-confidence-value warn">0.0</span></li></ul></section>
    </div>
    <section class="hx-panel hx-intelligence" id="hxIntelligence" aria-labelledby="hxIntelligenceTitle"><header class="hx-panel-head"><div class="hx-panel-title"><i class="hx-dot green hx-heading-dot"></i><h2 id="hxIntelligenceTitle">SIGNAL INTELLIGENCE</h2></div><div class="hx-panel-meta"><span data-helix-count>6 signals</span><button type="button" class="hx-clear" data-helix-action="clear">Clear</button></div></header><nav class="hx-filters" aria-label="Filter signal intelligence">${FILTERS.map((filter) => `<button type="button" class="hx-filter" data-helix-filter="${filter}" aria-pressed="${filter === 'ALL'}">${filter}</button>`).join('')}</nav><div class="hx-feed" data-helix-feed aria-live="polite"></div></section>
    </main>
    <aside class="hx-toast" data-helix-toast role="status" aria-label="System notification"><div class="hx-toast-head"><i class="hx-dot purple"></i> SYSTEM <button type="button" data-helix-action="dismiss-toast" aria-label="Dismiss system notification">×</button></div><p>Helix initialized · All systems nominal · Bridge: SIM mode</p><time>11:55 AM MT</time></aside>
    <aside class="hx-drawer" data-helix-drawer role="dialog" aria-modal="false" aria-labelledby="hxDrawerTitle" hidden><header class="hx-drawer-head"><h2 id="hxDrawerTitle"></h2><button type="button" data-helix-action="close-drawer" aria-label="Close panel">×</button></header><div data-helix-drawer-body></div></aside>`;
}

/** Explicit HELIX links work everywhere; the bare Arena/dev preview opens it by default. */
export function isHelixRoute(location) {
  const hash = String(location?.hash || '');
  if (/^#\/helix\/?$/i.test(hash)) return true;
  if (hash && hash !== '#') return false;
  const path = String(location?.pathname || '');
  if (/^\/helix\/?$/i.test(path)) return true;
  const hostname = String(location?.hostname || '').toLowerCase();
  const preview = hostname.endsWith('.e2b.app') || (['localhost', '127.0.0.1', '[::1]'].includes(hostname) && String(location?.port || '') === '5173');
  return path === '/' && preview;
}

export function initHelix({ doc = document, win = window, onWorkspace = () => {} } = {}) {
  const root = doc.getElementById('helixDashboard');
  if (!root) return null;
  if (root.__helixController) return root.__helixController;
  root.innerHTML = markup();
  const originalTitle = doc.title;
  let active = false, filter = 'ALL', instrument = 'NQ', cleared = false, currentPanel = '', opener = null;
  const feed = root.querySelector('[data-helix-feed]');
  const drawer = root.querySelector('[data-helix-drawer]');
  const drawerTitle = root.querySelector('#hxDrawerTitle');
  const drawerBody = root.querySelector('[data-helix-drawer-body]');

  function renderFeed() {
    const items = cleared ? [] : HELIX_SIGNALS.filter((item) => filter === 'ALL' || item.tags.includes(filter));
    root.querySelector('[data-helix-count]').textContent = `${items.length} signal${items.length === 1 ? '' : 's'}`;
    root.querySelectorAll('[data-helix-filter]').forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.helixFilter === filter)));
    if (!items.length) {
      feed.innerHTML = `<div class="hx-empty"><strong>${cleared ? 'No signals to display' : `No ${escape(filter)} signals in this sample`}</strong>${cleared ? 'The sample feed has been cleared.' : 'Choose another filter to see the reference feed.'}<br><button type="button" data-helix-action="restore">Restore sample signals</button></div>`;
      return;
    }
    feed.innerHTML = items.map((item) => `<button type="button" class="hx-feed-item" data-helix-signal="${item.id}" aria-label="${escape(item.category + ' at ' + item.time + ' — ' + item.title + ' — ' + item.description.replace(/<[^>]+>/g, ''))}" title="${escape(item.title + ' — ' + item.description.replace(/<[^>]+>/g, ''))}"><time>${item.time}</time><span class="hx-feed-category">${escape(item.category)}</span><span class="hx-feed-copy"><strong>${escape(item.title)}</strong> — ${item.description}</span></button>`).join('');
  }

  function setInstrument(next) {
    if (!Object.hasOwn(HELIX_INSTRUMENTS, next)) return;
    instrument = next;
    const data = HELIX_INSTRUMENTS[next];
    root.dataset.instrument = next;
    root.querySelectorAll('[data-helix-instrument]').forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.helixInstrument === next)));
    root.querySelectorAll('[data-helix-symbol]').forEach((node) => { node.textContent = next; });
    root.querySelectorAll('[data-helix-score]').forEach((node) => { node.textContent = data.score; });
    root.querySelectorAll('[data-helix-field]').forEach((node) => { node.textContent = data[node.dataset.helixField] || ''; });
    root.querySelector('[data-helix-thesis]').innerHTML = data.thesis;
    root.querySelector('[data-helix-gauge="progress"]').setAttribute('stroke-dasharray', `${Number(data.score) * 10} 100`);
    root.querySelector('[data-helix-combined-bar]').style.setProperty('--value', `${Number(data.score) * 10}%`);
    root.querySelector('.hx-gauge').setAttribute('aria-label', `Master conviction: ${data.score} out of 10`);
    const angle = Math.PI * (1 - Number(data.score) / 10);
    const needle = root.querySelector('[data-helix-gauge="needle"]');
    needle.setAttribute('x2', String(120 + Math.cos(angle) * 85));
    needle.setAttribute('y2', String(127 - Math.sin(angle) * 85));
    root.querySelectorAll('[data-component]').forEach((node) => {
      const value = data.components[Number(node.dataset.component)];
      node.querySelector('.hx-component-value').textContent = value;
      node.querySelector('.hx-bar i').style.setProperty('--value', `${Number(value) * 10}%`);
    });
  }

  function setNav(panel) {
    root.querySelectorAll('.hx-nav-btn').forEach((button) => {
      const selected = panel ? button.dataset.helixPanel === panel : button.dataset.helixAction === 'dashboard';
      button.setAttribute('aria-pressed', String(selected));
    });
  }

  function closeDrawer(restoreFocus = true) {
    if (drawer.hidden) return;
    drawer.hidden = true;
    currentPanel = '';
    setNav('');
    if (restoreFocus && opener && opener.isConnected) opener.focus({ preventScroll: true });
    opener = null;
  }

  function openDrawer(id, source) {
    const panel = PANELS[id];
    if (!panel) return;
    if (currentPanel === id && !drawer.hidden) { closeDrawer(); return; }
    currentPanel = id;
    opener = source || doc.activeElement;
    drawerTitle.textContent = panel.title;
    let content = `<p>${escape(panel.text)}</p>`;
    if (panel.items?.length) content += `<ul>${panel.items.map(([label, value]) => `<li><strong>${escape(label)}:</strong> ${escape(value)}</li>`).join('')}</ul>`;
    if (id === 'account' || id === 'help') content += '<p><a class="hx-workspace" href="#/overview" data-helix-exit>Open Shelricktech workspace ↗</a></p>';
    if (id === 'commands') content += '<p><button type="button" class="hx-filter" data-helix-action="dashboard">Dashboard</button> <button type="button" class="hx-filter" data-helix-jump="hxIntelligence">Signal feed</button> <button type="button" class="hx-filter" data-helix-jump="hxTrade">Trade parameters</button> <button type="button" class="hx-filter" data-helix-jump="hxConfidence">Confidence</button></p>';
    content += '<p class="hx-drawer-note">Sample data only. No broker connection or order placement.</p>';
    drawerBody.innerHTML = content;
    drawer.hidden = false;
    setNav(id);
    drawer.querySelector('button')?.focus({ preventScroll: true });
  }

  function openSignal(id, source) {
    const item = HELIX_SIGNALS.find((signal) => signal.id === id);
    if (!item) return;
    currentPanel = id;
    opener = source || doc.activeElement;
    drawerTitle.textContent = item.title;
    drawerBody.innerHTML = `<p><strong>${escape(item.category)}</strong> · ${escape(item.time)} MT</p><p>${item.description}</p><p class="hx-drawer-note">Sample signal from the reference snapshot; not a live alert.</p>`;
    drawer.hidden = false;
    setNav('');
    drawer.querySelector('button')?.focus({ preventScroll: true });
  }

  function scrollTo(id) {
    const target = root.querySelector(`#${id}`);
    if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function toggle(action, button) {
    if (action === 'focus') {
      const next = root.dataset.focus !== 'true';
      root.dataset.focus = String(next);
      button.setAttribute('aria-pressed', String(next));
    } else if (action === 'brightness') {
      const next = root.dataset.bright !== 'true';
      root.dataset.bright = String(next);
      button.setAttribute('aria-pressed', String(next));
    } else if (action === 'density') {
      const next = root.dataset.density !== 'large';
      root.dataset.density = next ? 'large' : 'standard';
      button.setAttribute('aria-pressed', String(next));
    } else if (action === 'layout') {
      const next = root.dataset.layout !== 'stack';
      root.dataset.layout = next ? 'stack' : 'grid';
      button.setAttribute('aria-pressed', String(next));
    } else if (action === 'pulse') {
      const pulse = root.querySelector('.hx-pulse');
      const next = !pulse.classList.contains('is-collapsed');
      pulse.classList.toggle('is-collapsed', next);
      root.querySelector('[data-helix-pulse-text]').hidden = next;
      button.setAttribute('aria-expanded', String(!next));
      button.setAttribute('aria-label', next ? 'Expand AI Market Pulse' : 'Collapse AI Market Pulse');
    }
  }

  function navigate(hash, replace = false) {
    const path = /^\/helix\/?$/i.test(win.location.pathname) && hash === '#/overview' ? '/' : win.location.pathname;
    const url = path + win.location.search + hash;
    if (win.location.pathname + win.location.search + win.location.hash === url) { sync(); return; }
    win.history[replace ? 'replaceState' : 'pushState']({ view: hash.slice(2) }, '', url);
    sync();
  }

  function sync() {
    const next = isHelixRoute(win.location);
    if (next === active) return next;
    const wasActive = active;
    active = next;
    root.hidden = !next;
    if (next) {
      doc.body.setAttribute('data-helix-active', 'true');
      doc.title = 'HELIX — SteelySystems Trading Dashboard';
    } else {
      doc.body.removeAttribute('data-helix-active');
      doc.title = originalTitle;
      if (wasActive) {
        closeDrawer(false);
        onWorkspace(win.location.hash);
      }
    }
    return next;
  }

  doc.addEventListener('click', (event) => {
    const open = event.target.closest?.('[data-helix-open]');
    if (open) { event.preventDefault(); if (active) { closeDrawer(false); win.scrollTo?.({ top: 0, behavior: 'auto' }); } else navigate('#/helix'); return; }
    const exit = event.target.closest?.('[data-helix-exit]');
    if (exit) { event.preventDefault(); navigate('#/overview'); }
  });

  root.addEventListener('click', (event) => {
    const button = event.target.closest?.('button');
    if (!button) return;
    if (button.dataset.helixPanel) { openDrawer(button.dataset.helixPanel, button); return; }
    if (button.dataset.helixInstrument) { setInstrument(button.dataset.helixInstrument); return; }
    if (button.dataset.helixFilter) { filter = button.dataset.helixFilter; renderFeed(); return; }
    if (button.dataset.helixSignal) { openSignal(button.dataset.helixSignal, button); return; }
    if (button.dataset.helixJump) { closeDrawer(false); scrollTo(button.dataset.helixJump); return; }
    const action = button.dataset.helixAction;
    if (['focus', 'brightness', 'density', 'layout', 'pulse'].includes(action)) toggle(action, button);
    else if (action === 'commands') openDrawer('commands', button);
    else if (action === 'dashboard') { closeDrawer(false); setNav(''); }
    else if (action === 'close-drawer') closeDrawer();
    else if (action === 'clear') { cleared = true; renderFeed(); }
    else if (action === 'restore') { cleared = false; filter = 'ALL'; renderFeed(); }
    else if (action === 'dismiss-toast') root.querySelector('[data-helix-toast]').hidden = true;
  });

  doc.addEventListener('keydown', (event) => {
    if (!active) return;
    if (event.key === 'Escape' && !drawer.hidden) { event.preventDefault(); closeDrawer(); }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); openDrawer('commands', doc.activeElement); }
  });
  win.addEventListener('hashchange', sync);
  win.addEventListener('popstate', sync);
  renderFeed();
  setInstrument('NQ');
  sync();
  const controller = { open: () => navigate('#/helix'), close: () => navigate('#/overview'), sync, isActive: () => active, setInstrument };
  root.__helixController = controller;
  return controller;
}
