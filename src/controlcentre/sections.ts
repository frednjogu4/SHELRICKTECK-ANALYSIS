/*
 * Navigation and search index of the Settings & Control Centre.
 * Each entry names the real owner of the settings it shows, so a search result
 * always leads to the place where the setting is actually stored.
 */

export const CC_SECTIONS = [
  ['overview', 'Overview', 'gauge'],
  ['general', 'General', 'sliders'],
  ['appearance', 'Appearance & Layout', 'palette'],
  ['marketData', 'Market Data Connections', 'plug'],
  ['scanner', 'Market Scanner', 'radar'],
  ['ai', 'AI Market Intelligence', 'spark'],
  ['strategy', 'Strategy Configuration', 'layers'],
  ['signals', 'Signal & Alert', 'bell-ring'],
  ['risk', 'Risk Analysis & Simulation', 'shield-half'],
  ['chart', 'Chart & Indicator', 'candles'],
  ['notifications', 'Notifications', 'bell'],
  ['automation', 'Automation Centre', 'cog'],
  ['updates', 'System Updates', 'download'],
  ['backup', 'Backup & Recovery', 'archive'],
  ['security', 'Security & Authentication', 'lock'],
  ['api', 'API & Integrations', 'link'],
  ['performance', 'Performance & Diagnostics', 'activity'],
  ['logs', 'Logs & Audit Trail', 'list'],
  ['about', 'About & System Information', 'info']
] as const;
export type CcSection = typeof CC_SECTIONS[number][0];
export const CC_SECTION_IDS: readonly CcSection[] = CC_SECTIONS.map(s => s[0]);
export const sectionLabel = (id: CcSection): string => CC_SECTIONS.find(s => s[0] === id)?.[1] ?? id;

/**
 * Legacy cards of the Settings view (kept with their ids, listeners and tests) and
 * the section each one now lives in. `data-cc-host` names cards without an id.
 */
export const LEGACY_HOSTS: readonly (readonly [string, CcSection])[] = [
  ['settingsBrandCard', 'appearance'], ['cc:appearance', 'appearance'],
  ['settingsConnections', 'marketData'],
  ['autoTradeCard', 'signals'],
  ['ownerRiskLimitsCard', 'risk'],
  ['settingsTradingCard', 'risk'],
  ['settingsNotifCard', 'notifications'],
  ['settingsSystemUpdates', 'updates'],
  ['cc:data', 'backup'],
  ['sessLogCard', 'security'],
  ['settingsConnectionsTools', 'api'], ['cloudCard', 'api'],
  ['cc:ai', 'ai'],
  ['cc:about', 'about'], ['buildDiagnostics', 'about']
];

/** Old sub-navigation targets (deep links from other screens) → section. */
export const LEGACY_JUMPS: Readonly<Record<string, CcSection>> = {
  settingsAutomationCentre: 'automation', settingsConnectionsTools: 'api', settingsConnections: 'marketData', settingsBrandCard: 'appearance',
  ownerRiskLimitsCard: 'risk', settingsTradingCard: 'risk', autoTradeCard: 'signals', settingsNotifCard: 'notifications', settingsSystemUpdates: 'updates', buildDiagnostics: 'about',
  settingsAiCard: 'ai', settingsDataCard: 'backup', cloudCard: 'api', securitySection: 'security'
};

/** Search index: label, section and where the value is stored. */
export const SEARCH_INDEX: readonly { readonly section: CcSection; readonly label: string; readonly words: string }[] = [
  { section: 'risk', label: 'Risk limits: risk per trade and daily loss limit', words: 'risk per trade daily loss limit drawdown stop percent owner broker real automation sniper' },
  { section: 'overview', label: 'System health summary', words: 'status health version build overview' },
  { section: 'general', label: 'Time zone', words: 'nairobi eat utc clock zone' },
  { section: 'general', label: 'Date and time format', words: 'date time 24h 12h format locale language' },
  { section: 'general', label: 'Landing page', words: 'start home landing startup page' },
  { section: 'general', label: 'Default market and timeframe', words: 'instrument symbol default timeframe market' },
  { section: 'general', label: 'Market-session clock', words: 'session london tokyo new york sydney' },
  { section: 'appearance', label: 'Theme (dark / light / system)', words: 'theme dark light colour color' },
  { section: 'appearance', label: 'Compact tables, text size, reduce motion', words: 'compact density text size motion animation accessibility' },
  { section: 'appearance', label: 'Brand name and logo', words: 'brand logo name tagline' },
  { section: 'marketData', label: 'Market data provider and freshness', words: 'provider feed live delayed cached stale quote source mt5 deriv' },
  { section: 'marketData', label: 'Provider diagnostics', words: 'connection diagnostics api health' },
  { section: 'scanner', label: 'Automatic scanning and interval', words: 'scan scanner interval auto watchlist instruments categories' },
  { section: 'scanner', label: 'Scanner timeframes', words: 'timeframe d1 h4 h2 m15 m5 m1 1h' },
  { section: 'ai', label: 'AI analysis components', words: 'ai trend mtf structure news sentiment explanation confidence history retention' },
  { section: 'ai', label: 'AI engine keys', words: 'claude openai chatgpt perplexity key' },
  { section: 'strategy', label: 'Indicators (EMA, RSI, MACD, Bollinger, ATR, PSAR, Fibonacci)', words: 'ema sma rsi macd bollinger atr fibonacci psar parabolic support resistance indicator' },
  { section: 'strategy', label: 'Strategy mode and timeframe alignment', words: 'strategy trend breakout reversal alignment confirmation minimum confidence' },
  { section: 'signals', label: 'Signal detection and confidence thresholds', words: 'signal alert confidence threshold duplicate cooldown expiry' },
  { section: 'signals', label: 'Sniper alert rules', words: 'sniper alert rules' },
  { section: 'risk', label: 'Simulated stop loss / take profit', words: 'stop loss take profit sl tp risk reward' },
  { section: 'risk', label: 'Position-size and drawdown simulation', words: 'position size drawdown simulation risk calculator' },
  { section: 'chart', label: 'Chart type, layout and indicators', words: 'chart candles layout grid indicators volume sync drawing' },
  { section: 'notifications', label: 'Notification categories and quiet hours', words: 'notification quiet hours frequency sound browser test' },
  { section: 'notifications', label: 'WhatsApp and browser notifications', words: 'whatsapp browser permission' },
  { section: 'automation', label: 'Scheduled jobs', words: 'automation jobs schedule last run next run emergency stop paper' },
  { section: 'updates', label: 'System updates and rollback', words: 'update release install rollback verify version' },
  { section: 'backup', label: 'Restore points, export and import', words: 'backup restore export import recovery' },
  { section: 'security', label: 'Session, idle sign-out and login history', words: 'security session timeout idle password login history credentials permissions' },
  { section: 'api', label: 'Services and integrations', words: 'api integration services supabase cloud bridge broker bot health' },
  { section: 'performance', label: 'Diagnostics and latency', words: 'performance diagnostics latency memory errors' },
  { section: 'logs', label: 'Logs and audit trail', words: 'logs audit trail history events' },
  { section: 'about', label: 'Version, build and release', words: 'about version build commit release' }
];

export function searchSettings(q: string): typeof SEARCH_INDEX[number][] {
  const t = q.trim().toLowerCase();
  if (!t) return [];
  const words = t.split(/\s+/).filter(Boolean);
  return SEARCH_INDEX.filter(e => {
    const hay = `${e.label} ${e.words} ${sectionLabel(e.section)}`.toLowerCase();
    return words.every(w => hay.includes(w));
  });
}
