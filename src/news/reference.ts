/*
 * Reference content of the News module: what an indicator measures, the
 * central banks the app follows, and how event types generally relate to
 * markets. This is general, educational text — not data, not a forecast.
 * Rates, dates and results are never written here; they come from providers.
 */
import type { NewsEvent } from './types.ts';

/* ---------------------------------------------------------------- indicators */

export interface IndicatorInfo {
  readonly id: string;
  readonly name: string;
  readonly match: RegExp;
  readonly measures: string;
  readonly significance: string;
  /** What a result above the forecast is commonly read as — always with the context caveat. */
  readonly aboveForecast: string;
  readonly assets: readonly string[];
}
export const INDICATORS: readonly IndicatorInfo[] = [
  { id: 'rate', name: 'Policy rate decision', match: /\b((interest|cash|policy|bank|overnight|funds|refinancing|deposit facility)\s+rate|rate (decision|statement))\b/i,
    measures: 'The central bank\'s decision on its main policy interest rate, the rate that anchors short-term borrowing costs in the economy.',
    significance: 'Rate decisions reset the price of money for the currency area. Markets usually price an expected decision in advance, so the statement, vote split and guidance on future policy often matter as much as the decision itself.',
    aboveForecast: 'A higher-than-expected rate is commonly read as tighter policy, which tends to support the currency and weigh on bonds and equities — but guidance, the vote split and what was already priced can outweigh the headline decision.',
    assets: ['USD', 'EURUSD', 'GBPUSD', 'USDJPY', 'XAU', 'XAG', 'US500', 'NAS100', 'US30', 'GER40', 'BTC'] },
  { id: 'minutes', name: 'Central bank minutes / statement / press conference', match: /\b(minutes|press conference|monetary policy (statement|report|summary)|economic projections|beige book)\b/i,
    measures: 'The central bank\'s own account of its policy discussion, outlook and projections.',
    significance: 'Shows how policymakers weigh inflation, growth and employment, and how likely further rate changes are.',
    aboveForecast: 'These releases have no numeric forecast. Tone is judged against what markets expected, and the same words can be read differently in different conditions.',
    assets: ['USD', 'EURUSD', 'GBPUSD', 'USDJPY', 'XAU', 'US500', 'NAS100', 'GER40'] },
  { id: 'speech', name: 'Central bank speech or testimony', match: /\b(speaks|speech|testif\w*|testimony)\b/i,
    measures: 'Public remarks by a policymaker.',
    significance: 'Can shift expectations for future policy when the speaker is a voting member and the remarks address the outlook. Many speeches carry no new policy information.',
    aboveForecast: 'Speeches have no forecast. Any reaction depends on whether the remarks differ from the expected policy path.',
    assets: ['USD', 'EURUSD', 'GBPUSD', 'USDJPY', 'XAU'] },
  { id: 'cpi', name: 'Consumer price inflation (CPI / HICP)', match: /\b(cpi|hicp|consumer price|inflation rate)\b/i,
    measures: 'The change in prices of a basket of consumer goods and services. "Core" excludes volatile items such as food and energy.',
    significance: 'Central banks target inflation, so CPI shapes expectations for interest rates. Core readings are often watched more closely than the headline.',
    aboveForecast: 'Inflation above the forecast is commonly read as raising the chance of tighter policy (supportive for the currency, a headwind for bonds, equities and gold) — but the composition, revisions and the central bank\'s reaction function matter.',
    assets: ['USD', 'EURUSD', 'GBPUSD', 'USDJPY', 'XAU', 'XAG', 'US500', 'NAS100', 'US30', 'BTC'] },
  { id: 'ppi', name: 'Producer prices (PPI)', match: /\b(ppi|producer price)\b/i,
    measures: 'The change in prices received by domestic producers for their output.',
    significance: 'An early signal of cost pressure that may later reach consumer prices.',
    aboveForecast: 'Higher producer prices can be read as building inflation pressure; the link to consumer prices is loose and varies over time.',
    assets: ['USD', 'EURUSD', 'XAU', 'US500'] },
  { id: 'pce', name: 'PCE price index', match: /\bpce\b/i,
    measures: 'The US personal consumption expenditures price index — the Federal Reserve\'s preferred inflation measure.',
    significance: 'Directly tied to the Fed\'s 2% objective; core PCE is the key reading.',
    aboveForecast: 'Above-forecast PCE is commonly read as hawkish for the Fed, although CPI and PPI released earlier usually let markets anticipate it.',
    assets: ['USD', 'EURUSD', 'USDJPY', 'XAU', 'US500', 'NAS100'] },
  { id: 'nfp', name: 'Non-farm payrolls / employment change', match: /\b(non-farm|nonfarm|payrolls?|employment change|adp)\b/i,
    measures: 'The monthly change in the number of people employed (US non-farm payrolls excludes farm workers).',
    significance: 'A broad read of labour-market strength, which feeds into inflation and policy expectations. Revisions to earlier months are common and can matter.',
    aboveForecast: 'Stronger hiring is commonly read as supporting the currency and rate expectations; for equities it can cut either way (growth vs. higher rates). Revisions and wages can outweigh the headline.',
    assets: ['USD', 'EURUSD', 'GBPUSD', 'USDJPY', 'XAU', 'XAG', 'US500', 'NAS100', 'US30'] },
  { id: 'unemployment', name: 'Unemployment rate', match: /\b(unemployment rate|claimant count|jobless rate)\b/i,
    measures: 'The share of the labour force that is out of work and looking for work.',
    significance: 'A lagging but closely watched measure of labour-market slack.',
    aboveForecast: 'A higher unemployment rate than forecast is commonly read as a softer labour market (weaker currency, lower rate expectations) — participation changes can distort it.',
    assets: ['USD', 'EURUSD', 'GBPUSD', 'USDJPY', 'XAU', 'US500'] },
  { id: 'claims', name: 'Initial jobless claims', match: /\b(jobless claims|unemployment claims|initial claims)\b/i,
    measures: 'New applications for unemployment benefits in the past week (US).',
    significance: 'A timely, high-frequency labour indicator; weekly figures are noisy.',
    aboveForecast: 'More claims than forecast is commonly read as labour-market softening; one week rarely changes the picture.',
    assets: ['USD', 'XAU', 'US500'] },
  { id: 'earnings', name: 'Wages / average earnings', match: /\b(average (hourly )?earnings|wage|labou?r cost)\b/i,
    measures: 'The growth of workers\' pay.',
    significance: 'Wage growth feeds services inflation, so it shapes rate expectations.',
    aboveForecast: 'Faster wage growth is commonly read as inflationary and rate-supportive.',
    assets: ['USD', 'GBPUSD', 'EURUSD', 'XAU'] },
  { id: 'gdp', name: 'Gross domestic product (GDP)', match: /\b(gdp|gross domestic product)\b/i,
    measures: 'The total value of goods and services produced — the broadest measure of economic activity. Advance, preliminary and final estimates are published.',
    significance: 'Confirms the growth trend; advance estimates move markets more than later revisions.',
    aboveForecast: 'Stronger growth is commonly read as supportive for the currency and equities; if inflation is the concern it can raise rate expectations instead.',
    assets: ['USD', 'EURUSD', 'GBPUSD', 'USDJPY', 'US500', 'GER40'] },
  { id: 'retail', name: 'Retail sales', match: /\bretail sales\b/i,
    measures: 'The change in the value of sales at retailers — a proxy for consumer spending.',
    significance: 'Consumer spending is the largest part of most developed economies.',
    aboveForecast: 'Stronger sales are commonly read as supporting growth and the currency; revisions and the control group can change the read.',
    assets: ['USD', 'GBPUSD', 'US500', 'NAS100'] },
  { id: 'pmi', name: 'Purchasing managers\' index (PMI / ISM)', match: /\b(pmi|ism)\b/i,
    measures: 'A survey of purchasing managers; above 50 indicates expansion, below 50 contraction.',
    significance: 'A timely read of business conditions, published before hard data.',
    aboveForecast: 'A higher reading is commonly read as stronger activity; the prices-paid and employment sub-indices can matter for inflation expectations.',
    assets: ['USD', 'EURUSD', 'GBPUSD', 'GER40', 'US500'] },
  { id: 'sentiment', name: 'Business or consumer sentiment', match: /\b(sentiment|confidence|zew|ifo|tankan)\b/i,
    measures: 'Survey measures of how businesses or households view current and future conditions.',
    significance: 'Soft data: useful for direction, weakly linked to actual spending in the short run.',
    aboveForecast: 'Better sentiment is commonly read as mildly positive for growth expectations; reactions are usually smaller than for hard data.',
    assets: ['EURUSD', 'GER40', 'USD', 'US500'] },
  { id: 'housing', name: 'Housing data', match: /\b(housing|home sales|building permits|housing starts|house price|mortgage)\b/i,
    measures: 'Construction activity, home sales and prices.',
    significance: 'Housing is rate-sensitive and an early signal of how policy is affecting the economy.',
    aboveForecast: 'Stronger housing data is commonly read as resilience to current rates; market reactions are usually modest.',
    assets: ['USD', 'US500'] },
  { id: 'oil', name: 'Crude oil inventories', match: /\b(crude oil inventories|crude inventories|oil inventories|eia|api weekly)\b/i,
    measures: 'The weekly change in US commercial crude oil stocks.',
    significance: 'A read of supply and demand balance in the US oil market.',
    aboveForecast: 'A larger build than forecast is commonly read as weaker demand or ample supply (a headwind for crude prices); a draw the opposite.',
    assets: ['OIL', 'USD'] },
  { id: 'trade', name: 'Trade balance / current account', match: /\b(trade balance|current account)\b/i,
    measures: 'The difference between exports and imports (and income flows, for the current account).',
    significance: 'Affects currency flows over the medium term; usually a minor market mover.',
    aboveForecast: 'A larger surplus is commonly read as mildly currency-supportive.',
    assets: ['USD', 'EURUSD', 'USDJPY'] },
  { id: 'production', name: 'Industrial production / durable goods / factory orders', match: /\b(industrial production|durable goods|factory orders|manufacturing production|capacity utili[sz]ation)\b/i,
    measures: 'Output and orders in manufacturing and industry.',
    significance: 'Tracks the industrial cycle; durable goods are volatile because of aircraft orders.',
    aboveForecast: 'Stronger output is commonly read as positive for growth; the volatile components can dominate a single month.',
    assets: ['USD', 'EURUSD', 'GER40', 'US500'] },
  { id: 'holiday', name: 'Bank holiday', match: /\bholiday\b/i,
    measures: 'A public holiday in this country or region.',
    significance: 'Local markets may be closed or thin, which can reduce liquidity in the related currency.',
    aboveForecast: 'Holidays have no forecast or result.',
    assets: [] }
];
/** The reference entry for a release, or null when the app has no description of it. */
export function indicatorFor(e: Pick<NewsEvent, 'title' | 'category' | 'impact'>): IndicatorInfo | null {
  if (e.impact === 'Holiday' || e.category === 'Holiday') return INDICATORS.find(i => i.id === 'holiday') ?? null;
  return INDICATORS.find(i => i.match.test(e.title)) ?? null;
}

/* ---------------------------------------------------------------- central banks */

export interface BankDef {
  readonly id: string;
  readonly name: string;
  readonly short: string;
  readonly currency: string;
  readonly country: string;
  readonly url: string;
  /** Official page with the meeting schedule. */
  readonly scheduleUrl: string;
  readonly decision: RegExp;
  /** Id of the official headline feed the server reads, or null. */
  readonly feed: string | null;
  readonly people: RegExp;
}
export const BANKS: readonly BankDef[] = [
  { id: 'FED', name: 'Federal Reserve', short: 'Fed', currency: 'USD', country: 'United States', url: 'https://www.federalreserve.gov/', scheduleUrl: 'https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm', decision: /federal funds|fed(eral)? interest rate|fomc statement|interest rate decision/i, feed: 'fed', people: /\b(fed|federal reserve|fomc|powell)\b/i },
  { id: 'ECB', name: 'European Central Bank', short: 'ECB', currency: 'EUR', country: 'Euro Area', url: 'https://www.ecb.europa.eu/', scheduleUrl: 'https://www.ecb.europa.eu/press/calendars/mgcgc/html/index.en.html', decision: /main refinancing|deposit facility|ecb interest rate|interest rate decision|monetary policy statement/i, feed: 'ecb', people: /\b(ecb|european central bank|lagarde)\b/i },
  { id: 'BOE', name: 'Bank of England', short: 'BoE', currency: 'GBP', country: 'United Kingdom', url: 'https://www.bankofengland.co.uk/', scheduleUrl: 'https://www.bankofengland.co.uk/monetary-policy/upcoming-mpc-dates', decision: /official bank rate|\bbank rate\b|boe interest rate|interest rate decision/i, feed: 'boe', people: /\b(boe|bank of england|bailey)\b/i },
  { id: 'BOJ', name: 'Bank of Japan', short: 'BoJ', currency: 'JPY', country: 'Japan', url: 'https://www.boj.or.jp/en/', scheduleUrl: 'https://www.boj.or.jp/en/mopo/mpmsche_minu/index.htm', decision: /boj policy rate|policy rate|interest rate decision/i, feed: null, people: /\b(boj|bank of japan|ueda)\b/i },
  { id: 'SNB', name: 'Swiss National Bank', short: 'SNB', currency: 'CHF', country: 'Switzerland', url: 'https://www.snb.ch/en/', scheduleUrl: 'https://www.snb.ch/en/the-snb/mandates-goals/monetary-policy/decisions', decision: /snb policy rate|policy rate|interest rate decision/i, feed: null, people: /\b(snb|swiss national bank|schlegel)\b/i },
  { id: 'BOC', name: 'Bank of Canada', short: 'BoC', currency: 'CAD', country: 'Canada', url: 'https://www.bankofcanada.ca/', scheduleUrl: 'https://www.bankofcanada.ca/press/upcoming-events/', decision: /overnight rate|boc interest rate|interest rate decision/i, feed: null, people: /\b(boc|bank of canada|macklem)\b/i },
  { id: 'RBA', name: 'Reserve Bank of Australia', short: 'RBA', currency: 'AUD', country: 'Australia', url: 'https://www.rba.gov.au/', scheduleUrl: 'https://www.rba.gov.au/schedules-events/board-meeting-schedules.html', decision: /cash rate|rba interest rate|interest rate decision/i, feed: null, people: /\b(rba|reserve bank of australia|bullock)\b/i },
  { id: 'RBNZ', name: 'Reserve Bank of New Zealand', short: 'RBNZ', currency: 'NZD', country: 'New Zealand', url: 'https://www.rbnz.govt.nz/', scheduleUrl: 'https://www.rbnz.govt.nz/monetary-policy/monetary-policy-decisions', decision: /official cash rate|rbnz interest rate|interest rate decision/i, feed: null, people: /\b(rbnz|reserve bank of new zealand)\b/i },
  { id: 'CBK', name: 'Central Bank of Kenya', short: 'CBK', currency: 'KES', country: 'Kenya', url: 'https://www.centralbank.go.ke/', scheduleUrl: 'https://www.centralbank.go.ke/monetary-policy/', decision: /central bank rate|interest rate decision|\bcbr\b/i, feed: null, people: /\b(cbk|central bank of kenya)\b/i }
];
/** Whether a calendar event is a rate decision of this bank. */
export function isDecisionOf(bank: BankDef, e: NewsEvent): boolean {
  return e.currency === bank.currency && e.category === 'Interest Rates' && bank.decision.test(e.title);
}

/* ---------------------------------------------------------------- market impact */

export interface MarketDef {
  readonly id: string;
  readonly label: string;
  /** App symbol for navigation, or null when the app has no such market. */
  readonly symbol: string | null;
  readonly currencies: readonly string[];
  readonly kind: 'currency' | 'fx' | 'metal' | 'energy' | 'index' | 'crypto';
}
export const MARKETS: readonly MarketDef[] = [
  { id: 'USD', label: 'US Dollar', symbol: null, currencies: ['USD'], kind: 'currency' },
  { id: 'EURUSD', label: 'EUR/USD', symbol: 'EUR/USD', currencies: ['EUR', 'USD'], kind: 'fx' },
  { id: 'GBPUSD', label: 'GBP/USD', symbol: 'GBP/USD', currencies: ['GBP', 'USD'], kind: 'fx' },
  { id: 'USDJPY', label: 'USD/JPY', symbol: 'USD/JPY', currencies: ['USD', 'JPY'], kind: 'fx' },
  { id: 'XAU', label: 'Gold', symbol: 'XAU/USD', currencies: ['USD'], kind: 'metal' },
  { id: 'XAG', label: 'Silver', symbol: 'XAG/USD', currencies: ['USD'], kind: 'metal' },
  { id: 'OIL', label: 'Crude Oil', symbol: null, currencies: ['USD'], kind: 'energy' },
  { id: 'US500', label: 'US500', symbol: 'SPX500', currencies: ['USD'], kind: 'index' },
  { id: 'NAS100', label: 'NAS100', symbol: 'NAS100', currencies: ['USD'], kind: 'index' },
  { id: 'US30', label: 'US30', symbol: 'US30', currencies: ['USD'], kind: 'index' },
  { id: 'GER40', label: 'GER40', symbol: 'GER40', currencies: ['EUR'], kind: 'index' },
  { id: 'BTC', label: 'Bitcoin', symbol: 'BTC/USD', currencies: ['USD'], kind: 'crypto' }
];

export type Sensitivity = 'Direct' | 'Indirect';
export interface MarketLink { readonly market: MarketDef; readonly sensitivity: Sensitivity; readonly relationship: string }

const RATE_LIKE = new Set(['Interest Rates', 'Central Banks', 'Inflation', 'Employment', 'Growth']);
/**
 * The markets a release is generally connected to, with the economic relationship in words.
 * Direct: the release's currency is a component or pricing currency of the market (or crude oil for
 * energy data). Indirect: equity indices and assets that react through rate and growth expectations.
 * A general relationship, not a forecast; reactions vary and can run either way.
 */
export function marketLinks(e: Pick<NewsEvent, 'currency' | 'category' | 'title' | 'impact'>): MarketLink[] {
  if (e.impact === 'Holiday' || e.category === 'Holiday') return [];
  const c = e.currency;
  const out: MarketLink[] = [];
  const add = (id: string, sensitivity: Sensitivity, relationship: string) => { const m = MARKETS.find(x => x.id === id); if (m && !out.some(o => o.market.id === id)) out.push({ market: m, sensitivity, relationship }); };
  if (e.category === 'Energy') add('OIL', 'Direct', 'Weekly supply data for the US crude market; it bears on crude prices directly.');
  if (c === 'USD') {
    add('USD', 'Direct', 'A US release bears on the dollar through US growth, inflation and Federal Reserve expectations.');
    add('EURUSD', 'Direct', 'The dollar is the quote currency: a US release moves the USD side of the pair.');
    add('GBPUSD', 'Direct', 'The dollar is the quote currency: a US release moves the USD side of the pair.');
    add('USDJPY', 'Direct', 'The dollar is the base currency; US yields relative to Japan\'s are a long-standing driver of the pair.');
    if (RATE_LIKE.has(e.category)) {
      add('XAU', 'Direct', 'Gold is priced in dollars and pays no interest: US rate expectations change the dollar and the opportunity cost of holding it.');
      add('XAG', 'Direct', 'Silver is priced in dollars; it shares gold\'s rate sensitivity and adds industrial demand.');
      add('US500', 'Indirect', 'US equities react through growth expectations and the discount rate (bond yields).');
      add('NAS100', 'Indirect', 'Growth-heavy US equities are especially sensitive to changes in bond yields.');
      add('US30', 'Indirect', 'US blue-chip equities react through growth and rate expectations.');
      add('BTC', 'Indirect', 'Bitcoin has at times traded with broader risk appetite and dollar liquidity; the link is unstable.');
    }
  } else if (c === 'EUR') {
    add('EURUSD', 'Direct', 'The euro is the base currency: a euro-area release moves the EUR side of the pair.');
    if (RATE_LIKE.has(e.category) || e.category === 'Business Surveys') add('GER40', 'Indirect', 'German equities react through euro-area growth and ECB rate expectations.');
  } else if (c === 'GBP') add('GBPUSD', 'Direct', 'Sterling is the base currency: a UK release moves the GBP side of the pair.');
  else if (c === 'JPY') add('USDJPY', 'Direct', 'The yen is the quote currency: a Japanese release moves the JPY side of the pair.');
  else if (c === 'CNY' && RATE_LIKE.has(e.category)) add('OIL', 'Indirect', 'China is a major importer of crude; its growth data bears on demand expectations.');
  return out;
}
