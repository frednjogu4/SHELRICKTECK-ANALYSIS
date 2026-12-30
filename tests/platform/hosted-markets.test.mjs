/*
 * The cloud viewer's Markets table, instrument by instrument.
 *
 * The report these tests answer: 20 instruments showed "No data · source:
 * unavailable · Shelricktech cloud analysis" while their markets were open. Each
 * scenario boots the real application bundle in jsdom on a Cloudflare host,
 * with the real Worker code answering its API requests, and checks every one
 * of the 20 rows:
 *
 *   - the cloud cannot reach Deriv but the browser can  -> a live reading, analysed in the browser
 *   - neither can                                       -> "Feed unavailable", with both reasons and a Retry
 *   - candles are old (market closed, feed paused)      -> "Stale data", and no signal
 *   - Deriv has no history for the market               -> "No data"
 *   - the browser is blocked but the cloud is healthy   -> a live reading, labelled as the cloud's
 *
 * and that the PC app is untouched by all of it.
 *
 * Deriv and Yahoo are stubs: the WebSocket and the Worker's providers are
 * replaced, and nothing reaches the network. Candle values are fixtures. No
 * assertion expects a particular signal, direction or level; rows are checked
 * for which state they are in and where they say the data came from.
 */
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { JSDOM, VirtualConsole } from 'jsdom';
import { createReadOnlyWorker } from '../../cloudflare/worker.js';
import { BROKER_SCOPE } from '../../server/lib/brokerscope.js';
import { DERIV_INSTRUMENTS, INDEX_INSTRUMENTS, derivCandleRows, basePriceFor, yahooChartFixture, nowSec } from './helpers/market-fixtures.mjs';
import { tradingDayText } from '../../src/bestpick.js';
import { runDeterministicAnalysis } from '../../server/lib/analyzer.js';
import { localDecision } from '../../server/lib/localdecision.js';
import { closedCandleSets } from '../../src/closedcandles.js';
import { CALENDAR_URL, HEADLINE_SOURCES } from '../../cloudflare/news.js';
import { createApp, configFromEnv, authenticatedFetch as fetch } from '../../server/tests/helpers/authenticated-api.mjs';
import { createStore } from '../../server/lib/store.js';
import { STATE_TIMEFRAMES, STATE_CANDLES, STATE_MEASURED_TEXT, eatMoment } from '../../src/marketstate.js';
import { GATE_CONTEXT_SEC, GATE_CONTEXT_CANDLES } from '../../server/lib/closedcandles.js';
/* The signal gates' 15-minute context (server/lib/gateddecision.js) every reading asks for, across closures. */
const isGateContext = (granularity, count) => Number(granularity) === GATE_CONTEXT_SEC && Number(count) === GATE_CONTEXT_CANDLES;

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const indexHtml = readFileSync(join(root, 'index.html'), 'utf8');
const MODULE_TAG = '<script type="module" src="/src/main.js"></script>';
const HOSTED_ORIGIN = 'https://aurum-test.workers.dev';
const PC_ORIGIN = 'http://127.0.0.1:8788';
/* Deriv sockets only. Since the 18 Dec sign-in redesign the PC app also sends one credential-free
   health ping to the local MT5 bridge (its own host) for the LOCAL MT5 BRIDGE status row; that is
   neither a price stream nor a candle connection. */
const isLocalBridgeSocket = (url) => { const u = new URL(url); return ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname) && ['8787', '8788'].includes(u.port); };
const derivSockets = (app) => app.sockets.filter((entry) => !isLocalBridgeSocket(entry.url));
const PUBLIC_FEED = 'wss://api.derivws.com/trading/v1/options/ws/public';
const DERIV_SYMBOLS = DERIV_INSTRUMENTS.map((instrument) => instrument.s);
const INDEX_SYMBOLS = INDEX_INSTRUMENTS.map((instrument) => instrument.s);
/* The Market Scanner (src/scanner) shows the 12 agreed markets; its table rows are checked for these.
   Every catalogue market is still scanned (other views read state.mktScan), so request counts stay per catalogue. */
const SCANNER_SYMBOLS = ['XAU/USD', 'EUR/USD', 'GBP/USD', 'USD/JPY', 'GBP/JPY', 'AUD/USD', 'US30', 'NAS100', 'SPX500', 'GER40', 'BTC/USD', 'ETH/USD'];
const SCANNER_DERIV = DERIV_SYMBOLS.filter((symbol) => SCANNER_SYMBOLS.includes(symbol));
const SCANNER_INDEX = INDEX_SYMBOLS.filter((symbol) => SCANNER_SYMBOLS.includes(symbol));
const TEST_KEYS = { claude: 'TEST-CLAUDE-KEY-VALUE', openai: 'TEST-OPENAI-KEY-VALUE', perplexity: 'TEST-PPLX-KEY-VALUE' };

const BROWSER_SOURCE = 'source: Deriv public candles · analysed in this browser';
const CLOUD_DERIV_SOURCE = 'source: Deriv public candles · Shelricktech cloud analysis';
const CLOUD_INDEX_SOURCE = 'source: Yahoo Finance public daily data · Shelricktech cloud analysis';
/* The best-market panel: the six live markets it ranks, the three indices of its daily line, and its sentences. */
const PICK_MARKETS = DERIV_SYMBOLS.slice(0, 6);
const PICK_INDICES = ['NAS100', 'US30', 'SPX500'];
const NO_SETUP = 'No directional setup right now \u2014 the pick appears the moment the live scan finds one.';
const TEN_MINUTES = 10 * 60 * 1000;
const NOT_ESTIMATED = ' Nothing is estimated \u2014 the pick appears when the scan finds one.';
const READ_INSIDE = ' Inside the workspace this browser reads the live markets itself.';
/* What a row with a reading starts with. Which of these it is depends on the fixture and is not asserted. */
const READING = /^(Buy \d+%|Sell \d+%|Wait)/; // owner, 18 Dec: every market reads BUY, SELL or WAIT

let bundleCode = '';
before(async () => {
  const bundle = await build({
    entryPoints: [join(root, 'src', 'main.js')], bundle: true, write: false, format: 'iife',
    absWorkingDir: root, define: { 'import.meta.env': '{}', 'process.env.NODE_ENV': '"production"' }, logLevel: 'silent'
  });
  bundleCode = bundle.outputFiles[0].text;
});

/**
 * Boots the real application bundle in jsdom.
 *
 * `world` describes the outside and may be changed while the test runs:
 *   browserDeriv  'ok' | 'down' | 'empty'   what this browser's connections to Deriv do
 *   cloudDeriv    'ok' | 'down'             what the Worker's Deriv provider does
 *   yahoo         'ok' | 'down'             what the Worker's Yahoo provider does
 *   candleAgeSec  how old the newest candle is, on both sides
 *   ticks         answer every price subscription with one tick
 *   yahooBars     options for the Yahoo fixture: { newestBarAt, session } (see market-fixtures.mjs)
 *   candleRows    (code, granularity, count, nowSec) => rows, a market written by the test in place of
 *                 the built-in series, whose candles do not keep their content from one minute to the next
 *   closedHours   (epochSec) => true while the market was closed. Deriv then answers the way its public
 *                 feed does (measured on 14 November 2026): closed hours hold no candles; a request
 *                 without `start` gets the candles of the last `count` candle widths of time, so fewer
 *                 than `count` when the market was closed in that time; a request with `start: 1` gets
 *                 the newest `count` candles there are. Without `closedHours` the market never closes
 *                 and both kinds of request get `count` candles.
 *   rewriteScan   (results) => results, applied to what the Worker answers to /api/signals/scan:
 *                 lets a test hand the page a reading of its own writing for one market
 *   scanTakesMs   page time that passes while a scan request is answered
 *   scanGate      () => Promise, awaited before a scan request is answered
 *   news          { feeds: { address: RSS text }, calendar: rows } written by the test; offline without it
 * `pcApi`, when given, replaces the Worker: the page then runs as the PC app
 * and `pcApi(path, body)` answers its API requests with { status, body }.
 * `pcServer: true` puts the PC's own server behind the page instead: the real
 * server/app.js, whose candle feed is the one of `world` (cloudDeriv 'down'
 * makes it fail; `closedHours` shortens its answers the way Deriv's are, unless
 * the server asks across closed hours). What that server fetches itself is answered here as well:
 * Yahoo's daily series with the fixture the Worker gets, every other address
 * (the news sources) as offline. That server answers any number of requests a
 * minute here; `pcConfig` sets its configuration back for a test about its limits.
 */
async function bootApp({ origin = HOSTED_ORIGIN, world = {}, pcApi = null, pcServer = false, pcConfig = null, bridgeApi = null, marketStateMode = 'classic' } = {}) {
  const state = { browserDeriv: 'ok', cloudDeriv: 'ok', yahoo: 'ok', candleAgeSec: 0, ticks: false, yahooBars: {}, rewriteScan: null, scanTakesMs: 0, scanGate: null, candleRows: null, ...world };
  const problems = [];
  const warnings = [];
  const requests = [];
  const sockets = [];
  const intervals = [];
  const clock = { shiftMs: 0 };
  let closing = false;

  const symbolOf = (code) => DERIV_INSTRUMENTS.find((instrument) => instrument.deriv === code);
  /* What Deriv answers to a candle request. `request` is the request as it was sent; the PC's own
     feed names what server/lib/derivfeed.js would send: `start: 1` when the server asks across
     closed hours, no start otherwise. */
  const rows = (code, granularity, count, request = {}) => {
    const end = nowSec() + clock.shiftMs / 1000 - state.candleAgeSec;
    /* The newest `width` candle widths of time, one candle in each. */
    const span = (width) => (state.candleRows
      ? state.candleRows(code, granularity, width, end)
      : derivCandleRows({ count: width, granularity, end, base: basePriceFor(code) }));
    if (!state.closedHours) return span(count);
    const traded = (list) => list.filter((row) => !state.closedHours(row.epoch));
    if (Number(request.start) !== 1) return traded(span(count));
    /* From the start of the feed's history: reach back until `count` candles are found. */
    let width = count, found = traded(span(width));
    while (found.length < count && width < count * 16) { width *= 2; found = traded(span(width)); }
    return found.slice(-count);
  };
  /* Every candle request the Worker sent to Deriv, as sent. */
  const cloudAsked = [];
  /* Every candle request the PC's server made of its feed: { symbol, granularity, count, acrossClosures }. */
  const pcAsked = [];

  const worker = createReadOnlyWorker({
    requestImpl: async (payload) => {
      if (state.cloudDeriv !== 'ok') throw new Error('Deriv public WebSocket connection failed');
      if (payload.ticks_history) { cloudAsked.push(payload); return { candles: rows(payload.ticks_history, payload.granularity, payload.count, payload) }; }
      throw new Error('unexpected Deriv request in this test');
    },
    fetchImpl: async (address) => {
      /* The headline feeds and the calendar are offline unless a test writes them: `world.news` is
         { feeds: { address: text }, calendar: rows }. Every other address is Yahoo's daily series. */
      const url = String(address);
      if (url === CALENDAR_URL) {
        if (!state.news || state.news.calendar == null) throw new Error('the calendar source is offline in this test');
        return Response.json(state.news.calendar);
      }
      if (HEADLINE_SOURCES.some((source) => source.url === url)) {
        const text = state.news && state.news.feeds && state.news.feeds[url];
        if (text == null) throw new Error('this headline source is offline in this test');
        return new Response(text);
      }
      if (state.yahoo !== 'ok') throw new Error('Yahoo Finance HTTP 503');
      return Response.json(yahooChartFixture(state.yahooBars));
    },
    /* One clock for the page and the cloud: when a test moves the page's time on, the
       Worker's caches age with it instead of answering with what they read "minutes ago". */
    now: () => Date.now() + clock.shiftMs,
    log: () => {}
  });
  const allow = { limit: async () => ({ success: true }) };
  const env = { AURUM_SIGNAL_LIMITER: allow, AURUM_MARKET_LIMITER: allow, ASSETS: { fetch: async () => new Response('shell') } };

  /* The PC's own server, listening on this machine for the length of the test. Its feed hands on
     Deriv's rows in the shape server/lib/derivfeed.js does. */
  let pcServerBase = '';
  let stopPcServer = async () => {};
  if (pcServer) {
    const folder = mkdtempSync(join(tmpdir(), 'aurum-pc-app-'));
    const config = Object.assign(configFromEnv({ ANTHROPIC_API_KEY: '', OPENAI_API_KEY: '', PERPLEXITY_API_KEY: '' }), { apiKey: '', backtestRatePerMin: 100000 }, pcConfig || {});
    const notInThisTest = async () => { throw new Error('not part of this test'); };
    const feed = {
      symbols: Object.fromEntries(DERIV_INSTRUMENTS.map((instrument) => [instrument.s, instrument.deriv])),
      fetchCandles: async (symbol, granularity, count, _retries, options) => {
        if (state.cloudDeriv !== 'ok') throw new Error('deriv timeout');
        const acrossClosures = !!options && options.acrossClosures === true;
        pcAsked.push({ symbol, granularity, count, acrossClosures });
        return rows(DERIV_INSTRUMENTS.find((instrument) => instrument.s === symbol).deriv, granularity, count, acrossClosures ? { start: 1 } : {})
          .map((c) => ({ time: c.epoch, open: +c.open, high: +c.high, low: +c.low, close: +c.close, volume: 0 }));
      },
      fetchCandlesByCode: notInThisTest, fetchActiveSymbols: notInThisTest, fetchTickByCode: notInThisTest
    };
    const listening = createApp({ store: createStore(join(folder, 'store.json')), config, feed }).listen(0, '127.0.0.1');
    await new Promise((resolveListening) => listening.once('listening', resolveListening));
    pcServerBase = 'http://127.0.0.1:' + listening.address().port;
    /* The server reaches Yahoo and the news sources with the fetch of this process. While this app is open,
       that fetch answers them from `world`; requests to a server on this machine pass through. */
    const outerFetch = globalThis.fetch;
    const ownFetch = async (input, init) => {
      const url = String((input && input.url) || input);
      if (/^http:\/\/127\.0\.0\.1:\d+\//.test(url)) return outerFetch(input, init);
      if (url.startsWith('https://query1.finance.yahoo.com/')) {
        if (state.yahoo !== 'ok') throw new Error('Yahoo Finance HTTP 503');
        return Response.json(yahooChartFixture(state.yahooBars));
      }
      throw new Error('this source is offline in this test');
    };
    globalThis.fetch = ownFetch;
    stopPcServer = async () => {
      if (globalThis.fetch === ownFetch) globalThis.fetch = outerFetch;
      listening.close();
      if (listening.closeAllConnections) listening.closeAllConnections();
      rmSync(folder, { recursive: true, force: true });
    };
  }

  const consoleLines = new VirtualConsole();
  consoleLines.on('jsdomError', (error) => problems.push('jsdomError: ' + ((error.detail && error.detail.stack) || error.message)));
  consoleLines.on('error', (...args) => problems.push('console.error: ' + args.join(' ')));
  consoleLines.on('warn', (...args) => warnings.push(args.join(' ')));

  /* Function replacement: a string replacement would expand `$&`-style sequences inside the bundle. */
  const html = indexHtml.replace(MODULE_TAG, () => '<script>' + bundleCode + '</' + 'script>');
  assert.ok(!html.includes(MODULE_TAG), 'module tag replaced by the bundle');

  const dom = new JSDOM(html, {
    runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole: consoleLines, url: origin + '/',
    beforeParse(window) {
      window.matchMedia = (query) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
      window.Element.prototype.scrollIntoView = function () {};
      window.scrollTo = function () {};
      /* This suite tests browser state, not canvas rendering; preserve the app's no-canvas fallback in jsdom. */
      window.HTMLCanvasElement.prototype.getContext = function () { return null; };
      window.localStorage.setItem('aurum_aikeys', JSON.stringify(TEST_KEYS));
      /* The classic four-timeframe Market state view is what these tests measure; the
         Intelligence Centre (the default) has its own test below and in market-state-centre.test.mjs. */
      if (marketStateMode) window.localStorage.setItem('shelricktech-market-state-v1', JSON.stringify({ mode: marketStateMode }));
      /* The page's clock can be moved forward by the test, and its repeating timers are
         recorded so a test can run one now instead of waiting for it. */
      const realNow = window.Date.now.bind(window.Date);
      window.Date.now = () => realNow() + clock.shiftMs;
      const realSetInterval = window.setInterval.bind(window);
      window.setInterval = (fn, delay, ...rest) => { intervals.push({ fn, delay }); return realSetInterval(fn, delay, ...rest); };

      /* Stand-in for Deriv's public WebSocket, for the price stream and the candle connection alike. */
      window.WebSocket = function (url) {
        const entry = { url: String(url), sent: [], socket: this };
        sockets.push(entry);
        /* The local MT5 bridge listens on the PC app's own address; a test that needs it passes
           `bridgeApi(frame)`, which answers one bridge frame. Every other socket is Deriv's. */
        const toBridge = !!bridgeApi && new URL(entry.url).host === new URL(origin).host;
        this.readyState = 0;
        this.close = () => { this.readyState = 3; };
        this.send = (raw) => {
          const message = JSON.parse(raw);
          entry.sent.push(message);
          window.setTimeout(() => {
            if (closing || this.readyState !== 1) return;
            if (toBridge) {
              const answer = bridgeApi(message, window) || { type: 'error', message: 'not part of this test' }; /* window: the page's own (movable) clock */
              if (this.onmessage) this.onmessage({ data: JSON.stringify({ id: message.id, ...answer }) });
              return;
            }
            /* The feed has gone down since this connection opened: it is dropped instead of answering. */
            if (state.browserDeriv === 'down') { this.readyState = 3; if (this.onclose) this.onclose({ code: 1006 }); return; }
            if (!this.onmessage) return;
            if (message.style === 'candles') {
              const candles = state.browserDeriv === 'empty' ? [] : rows(message.ticks_history, message.granularity, message.count, message);
              this.onmessage({ data: JSON.stringify({ msg_type: 'candles', req_id: message.req_id, echo_req: message, candles }) });
            } else if (state.ticks && message.subscribe === 1) {
              this.onmessage({ data: JSON.stringify({ msg_type: 'tick', tick: { symbol: message.ticks_history, quote: basePriceFor(message.ticks_history), epoch: nowSec() } }) });
            }
          }, 0);
        };
        window.setTimeout(() => {
          if (closing || this.readyState !== 0) return;
          if (!toBridge && state.browserDeriv === 'down') { this.readyState = 3; if (this.onerror) this.onerror({}); if (this.onclose) this.onclose({ code: 1006 }); return; }
          this.readyState = 1;
          if (this.onopen) this.onopen({});
        }, 0);
      };

      const fetchResponse = async (input, init = {}) => {
        const url = new URL(String(input), origin);
        const headers = {};
        for (const [name, value] of Object.entries(init.headers || {})) headers[name.toLowerCase()] = String(value);
        let body = null;
        try { body = init.body ? JSON.parse(init.body) : null; } catch (_e) { body = null; }
        const record = { path: url.pathname, method: init.method || 'GET', body, status: null, afterEntering: entered };
        requests.push(record);
        if (url.origin !== origin) throw new TypeError('network is disabled in tests');
        const isScan = url.pathname === '/api/signals/scan';
        if (isScan) {
          clock.shiftMs += state.scanTakesMs;
          if (state.scanGate) await state.scanGate();
        }
        let response;
        if (pcServerBase && url.pathname === '/local-config') {
          /* The PC bridge, not Express, owns this endpoint. These tests run the real Express API without
             a bridge: return its absent-token boundary immediately rather than queuing a request to the
             unrelated API process and holding every browser API call behind token hydration. */
          response = new Response(JSON.stringify({ error: 'not_part_of_this_test' }), { status: 404, headers: { 'content-type': 'application/json' } });
        } else if (pcServerBase) {
          const answer = await fetch(pcServerBase + url.pathname + url.search, { method: record.method, headers: { 'content-type': 'application/json' }, body: init.body });
          let text = await answer.text();
          /* On a PC the server and the page share one clock; here the test moves only the page's. Scan
             stamps (`ts`, the generation time a signal lease runs from) are put on the page's clock. */
          if (isScan && clock.shiftMs) {
            try { const json = JSON.parse(text); const shift = (r) => { if (r && Number.isFinite(r.ts)) r.ts += clock.shiftMs; }; shift(json); (json.results || []).forEach(shift); text = JSON.stringify(json); } catch { /* not JSON: pass through */ }
          }
          response = new Response(text, { status: answer.status, headers: { 'content-type': 'application/json' } });
        } else if (pcApi) {
          const answer = pcApi(url.pathname, body) || { status: 404, body: { error: 'not_part_of_this_test' } };
          response = new Response(JSON.stringify(answer.body), { status: answer.status || 200, headers: { 'content-type': 'application/json' } });
        } else {
          response = await worker.fetch(new Request(url, { method: record.method, headers: { ...headers, origin }, body: init.body }), env);
          if (isScan && state.rewriteScan && response.ok) {
            const answer = await response.json();
            response = Response.json({ ...answer, results: state.rewriteScan(answer.results) });
          }
        }
        record.status = response.status;
        /* Once the test is tearing the page down, leave late requests pending
           so application code never resumes against a closed document. */
        if (closing) return new Promise(() => {});
        // Native Response body parsing can complete after fetch itself returns.
        // Like a disposed browser realm, a closed jsdom page must not resume
        // those callbacks. Errors while the page is open still reject normally.
        for (const method of ['json', 'text', 'arrayBuffer']) {
          const consume = response[method].bind(response);
          response[method] = async (...args) => {
            try {
              const body = await consume(...args);
              if (closing) return new Promise(() => {});
              return body;
            } catch (error) {
              if (closing) return new Promise(() => {});
              throw error;
            }
          };
        }
        return response;
      };
      window.fetch = async (input, init = {}) => {
        try {
          return await fetchResponse(input, init);
        } catch (error) {
          /* Stopping the loopback server can reject an in-flight request during teardown.
             Hold that late request pending, as for late responses and body reads above, so
             application code never resumes after window.close() removes its document. */
          if (closing) return new Promise(() => {});
          throw error;
        }
      };
    }
  });
  let entered = false;
  const { window } = dom;
  const doc = window.document;
  const click = (el) => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  const waitFor = async (condition, label, timeoutMs = 8000) => {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      if (condition()) return;
      if (Date.now() > deadline) throw new Error('timed out waiting for: ' + label + '\n' + problems.join('\n'));
      await new Promise((r) => setTimeout(r, 25));
    }
  };
  await waitFor(() => window.__aurumAppStarted === true, 'application start marker');

  const cell = (symbol) => doc.querySelector('#mktBody td[data-msig="' + symbol + '"]');
  const row = (symbol) => {
    const td = cell(symbol);
    const badge = td && td.querySelector('.badge');
    const source = td && [...td.querySelectorAll('div.tiny')].find((el) => el.textContent.startsWith('source: '));
    const retry = td && td.querySelector('.msig-retry');
    /* The badge text without the Retry button's label. */
    const copy = badge ? badge.cloneNode(true) : null;
    if (copy) copy.querySelectorAll('button').forEach((button) => button.remove());
    return {
      badge: copy ? copy.textContent.trim() : '',
      title: badge ? badge.getAttribute('title') || '' : '',
      source: source ? source.textContent : '',
      hasRetry: !!retry, retry,
      levels: !!(td && td.querySelector('.market-levels'))
    };
  };
  /* The best-market panel ('ovBest'; the sign-in screen no longer carries one since the 18 Dec redesign), line by line. */
  const panel = (id) => {
    const el = doc.getElementById(id);
    const liveLine = el && el.querySelector('.bp-live');
    const dailyLine = el && el.querySelector('.bp-daily');
    const describe = (line) => ({
      text: line ? line.textContent : '',
      symbol: line && line.querySelector('b') ? line.querySelector('b').textContent : '',
      direction: line && line.querySelector('.badge.buy') ? 'BUY' : line && line.querySelector('.badge.sell') ? 'SELL' : '',
      title: line ? line.getAttribute('title') || '' : ''
    });
    return { text: el ? el.textContent : '', ready: !!liveLine, live: describe(liveLine), daily: describe(dailyLine), hasDaily: !!dailyLine };
  };
  return {
    window, doc, state, requests, sockets, cloudAsked, pcAsked, problems, warnings, click, waitFor, row, panel,
    /** Moves the page's clock forward. */
    advanceClock(ms) { clock.shiftMs += ms; },
    /** Runs the page's repeating timers of the given period once, as if the period had passed. */
    runIntervals(delay) { for (const timer of intervals.filter((entry) => entry.delay === delay)) timer.fn(); },
    /** Past the sign-in screen without an account ("live markets, no trading"). */
    async enter() {
      entered = true;
      click(doc.getElementById('guestBtn'));
      await waitFor(() => doc.getElementById('authScreen').classList.contains('hidden'), 'workspace after the sign-in screen');
    },
    async open(view) {
      click(doc.querySelector('.nav-item[data-view="' + view + '"]'));
      await waitFor(() => doc.getElementById('view-' + view).classList.contains('active'), 'the ' + view + ' view');
    },
    /** Into the Market Scanner, and until every one of its 12 rows has left "Scanning…". */
    async openMarkets() {
      await this.enter();
      await this.open('markets');
      await waitFor(() => SCANNER_SYMBOLS.every((symbol) => row(symbol).badge && !/Scanning/.test(row(symbol).badge)), 'a reading or a state in every row');
    },
    visibleText(scope) {
      const copy = (scope || doc.body).cloneNode(true);
      copy.querySelectorAll('script, style, noscript').forEach((el) => el.remove());
      return copy.textContent;
    },
    /** Symbols sent to the AURUM signal API after the visitor entered the workspace. */
    scannedByApiAfterEntering() {
      return requests.filter((r) => r.path === '/api/signals/scan' && r.afterEntering).flatMap((r) => (r.body && r.body.symbols) || []);
    },
    async close() {
      closing = true;
      await new Promise((r) => setTimeout(r, 50));
      window.close();
      await stopPcServer();
    }
  };
}

/* ---------------------------------------------------------------- the reported fault */

test('the reported fault — the Shelricktech cloud cannot reach Deriv, the browser can: all 12 scanner markets show a live reading', async () => {
  const app = await bootApp({ world: { cloudDeriv: 'down' } });
  try {
    await app.openMarkets();

    for (const symbol of SCANNER_DERIV) {
      const row = app.row(symbol);
      assert.match(row.badge, READING, `${symbol}: a reading, not a placeholder (saw "${row.badge}")`);
      assert.equal(row.source, BROWSER_SOURCE, `${symbol}: says where the reading was computed`);
      assert.equal(row.hasRetry, false, `${symbol}: nothing to retry`);
    }
    for (const symbol of SCANNER_INDEX) {
      const row = app.row(symbol);
      assert.match(row.badge, READING, `${symbol}: index reading`);
      assert.equal(row.source, CLOUD_INDEX_SOURCE, symbol);
    }

    const table = app.visibleText(app.doc.getElementById('mktBody'));
    for (const placeholder of ['No data', 'Feed unavailable', 'Stale data', 'Scan unavailable', 'source: unavailable']) {
      assert.ok(!table.includes(placeholder), `"${placeholder}" appears nowhere in the table`);
    }

    const status = app.doc.getElementById('mktScanStatus');
    assert.ok(!status.classList.contains('hidden'), 'the status line is shown');
    assert.match(status.textContent, /^Signal column: 8 live · 4 daily index readings · scanned \d\d:\d\d:\d\d\. Deriv markets are analysed in this browser from Deriv public candles; index readings come from the Shelricktech cloud\. Nothing is estimated\.$/);

    const sentToApi = app.scannedByApiAfterEntering();
    assert.ok(sentToApi.length > 0, 'the cloud is still asked for the index CFDs');
    for (const symbol of sentToApi) assert.ok(INDEX_SYMBOLS.includes(symbol), `${symbol} was sent to the Shelricktech cloud although this browser can read it`);

    assert.equal(app.doc.getElementById('aboutAnalysis').textContent, 'Deriv markets: this browser, from Deriv public candles · indices: Shelricktech cloud');

    /* The only fault on record is the one the sign-in screen saw, where the cloud was asked alone. */
    const reports = app.warnings.filter((line) => line.startsWith('[aurum] ')).map((line) => JSON.parse(line.slice('[aurum] '.length)));
    assert.equal(reports.length, 1, 'one line: the cloud could not reach Deriv for the sign-in screen scan');
    assert.equal(reports[0].usedBrowser, false);
    assert.ok(reports[0].problems.every((problem) => problem.detail === 'Shelricktech cloud: Deriv public WebSocket connection failed'));

    /* ... and the pick made there is read again once the visitor is inside. Scans so far: the
       sign-in screen pick, the signal cards, the repeated pick and the Markets table. The
       repeated pick costs no request (candles and index readings are reused), so the count
       of scans is the only place it shows. */
    await app.waitFor(() => app.window.__aurumDiagnostics().scans >= 4, 'the best-market pick repeated after entering');
    const diagnostics = app.window.__aurumDiagnostics();
    assert.equal(diagnostics.hosted, true);
    assert.equal(diagnostics.lastScan.usedBrowser, true);
    assert.equal(diagnostics.candles.connections, 1);
    assert.equal(Object.keys(diagnostics.candles.failed).length, 0, 'no candle request failed');
    for (const secret of Object.values(TEST_KEYS)) assert.ok(!JSON.stringify(diagnostics).includes(secret), 'no saved key in the diagnostics');
    assert.deepEqual(app.problems, []);
  } finally { await app.close(); }
});

test('one candle connection serves the whole table: the browser opens two sockets in all, not one per market', async () => {
  const app = await bootApp({ world: { cloudDeriv: 'down' } });
  try {
    await app.openMarkets();
    assert.equal(app.sockets.length, 2, 'the price stream and one candle connection');
    for (const socket of app.sockets) assert.equal(socket.url, PUBLIC_FEED);
    const [prices, candles] = app.sockets;
    assert.ok(prices.sent.every((message) => message.subscribe === 1 && message.style === 'ticks'), 'the first socket is the price stream');
    assert.ok(candles.sent.every((message) => message.style === 'candles' && message.subscribe === undefined), 'history requests only, no subscription');
    /* The readings are asked for as they always were: 120 candles up to the latest, without a start. */
    const scanSent = candles.sent.filter((message) => message.start === undefined);
    assert.ok(scanSent.length >= 60, 'the second socket carried the 20 x 3 candle requests of the scan');
    for (const message of scanSent) assert.deepEqual(Object.keys(message).sort(), ['count', 'end', 'granularity', 'req_id', 'style', 'ticks_history'], message.ticks_history + ' ' + message.granularity);
    const asked = new Set(scanSent.map((message) => message.ticks_history + '|' + message.granularity));
    for (const instrument of DERIV_INSTRUMENTS) for (const granularity of [60, 300, 3600]) {
      assert.ok(asked.has(instrument.deriv + '|' + granularity), `${instrument.s} ${granularity}s was requested as ${instrument.deriv}`);
    }
    assert.equal(scanSent.length, asked.size, 'no scan series was requested twice');
    /* The Market Scanner's indicator columns read closed candles across closed hours (like the Signal Analyzer):
       only for its own markets, on its timeframe and H4 / D1, over the same connection, each series once. */
    /* The signal gates' 15m context of each reading (240 candles across closures), once per Deriv market. */
    const gateSent = candles.sent.filter((message) => message.start !== undefined && isGateContext(message.granularity, message.count));
    for (const message of gateSent) assert.equal(message.adjust_start_time, 1, message.ticks_history + ': the gate context is read across closures');
    assert.deepEqual(new Set(gateSent.map((message) => message.ticks_history)), new Set(DERIV_INSTRUMENTS.map((instrument) => instrument.deriv)), 'one gate context per Deriv market');
    const scannerSent = candles.sent.filter((message) => message.start !== undefined && !isGateContext(message.granularity, message.count));
    const scannerDeriv = new Set(DERIV_INSTRUMENTS.filter((instrument) => SCANNER_DERIV.includes(instrument.s)).map((instrument) => instrument.deriv));
    for (const message of scannerSent) assert.ok(scannerDeriv.has(message.ticks_history), message.ticks_history + ' is a scanner market');
    const scannerSeries = new Set(scannerSent.map((message) => message.ticks_history + '|' + message.granularity + '|' + message.start));
    assert.equal(scannerSent.length, scannerSeries.size, 'no scanner series was requested twice');
    assert.deepEqual(app.problems, []);
  } finally { await app.close(); }
});

/* ---------------------------------------------------------------- unavailable */

test('neither the browser nor the cloud can reach Deriv: all 12 scanner markets say "Feed unavailable", with both reasons and a Retry', async () => {
  const app = await bootApp({ world: { browserDeriv: 'down', cloudDeriv: 'down' } });
  try {
    await app.openMarkets();

    for (const symbol of SCANNER_DERIV) {
      const row = app.row(symbol);
      assert.equal(row.badge, 'Feed unavailable', symbol);
      assert.equal(row.source, 'source: Deriv public feed unreachable', symbol);
      assert.match(row.title, /^This browser: .*Deriv public feed.* Shelricktech cloud: Deriv public WebSocket connection failed$/, `${symbol}: the tooltip gives both reasons`);
      assert.equal(row.hasRetry, true, `${symbol}: a Retry is offered`);
      assert.equal(row.levels, false, `${symbol}: no levels without data`);
    }
    for (const symbol of SCANNER_INDEX) assert.equal(app.row(symbol).source, CLOUD_INDEX_SOURCE, `${symbol}: index readings do not depend on Deriv`);
    assert.match(app.doc.getElementById('mktScanStatus').textContent, /^Signal column: 4 daily index readings · 8 unavailable · /);

    /* One structured line for support, with market names and reasons only. */
    const lines = app.warnings.filter((line) => line.startsWith('[aurum] '));
    assert.ok(lines.length >= 1, 'the fault is written to the console once');
    const report = JSON.parse(lines.at(-1).slice('[aurum] '.length));
    assert.equal(report.event, 'hosted_scan_trouble');
    assert.ok(report.unavailable >= 1);
    assert.ok(report.problems.every((problem) => DERIV_SYMBOLS.includes(problem.symbol) && problem.state === 'unavailable'));
    for (const secret of Object.values(TEST_KEYS)) assert.ok(!lines.join('\n').includes(secret), 'no saved key in a diagnostic line');
    assert.ok(lines.length <= 3, 'not one line per scan: only when the set of affected markets changes');

    /* The feed comes back: Retry gives every market its reading. */
    app.state.browserDeriv = 'ok';
    app.click(app.row('EUR/USD').retry);
    await app.waitFor(() => SCANNER_DERIV.every((symbol) => READING.test(app.row(symbol).badge)), 'readings after Retry');
    for (const symbol of SCANNER_DERIV) assert.equal(app.row(symbol).source, BROWSER_SOURCE, symbol);
    assert.deepEqual(app.problems, []);
  } finally { await app.close(); }
});

/* ---------------------------------------------------------------- stale */

test('old candles (market closed or feed paused): all 12 scanner markets say "Stale data" and show no signal', async () => {
  const app = await bootApp({ world: { candleAgeSec: 2 * 3600 } });
  try {
    await app.openMarkets();

    for (const symbol of SCANNER_DERIV) {
      const row = app.row(symbol);
      assert.equal(row.badge, 'Stale data', symbol);
      assert.equal(row.source, 'source: Deriv public candles · last candle 2 h ago', symbol);
      assert.match(row.title, /is 2 h old, so the market is closed or the feed is paused\. No current reading is shown\.$/, symbol);
      assert.equal(row.hasRetry, false, `${symbol}: a retry cannot make a closed market current`);
      assert.equal(row.levels, false, `${symbol}: no entry, stop or target from old candles`);
    }
    assert.match(app.doc.getElementById('mktScanStatus').textContent, /^Signal column: 4 daily index readings · 8 stale \(market closed or feed paused\) · /);

    const toasts = [...app.doc.querySelectorAll('#toasts .toast b')].map((el) => el.textContent);
    for (const symbol of DERIV_SYMBOLS) assert.ok(!toasts.some((title) => title.includes(symbol)), `no signal notice for ${symbol} from old candles`);
    assert.deepEqual(app.warnings.filter((line) => line.startsWith('[aurum]')), [], 'a closed market is a normal state, not a fault to log');

    assert.deepEqual(app.problems, []);
  } finally { await app.close(); }
});

/* ---------------------------------------------------------------- no data */

test('Deriv answers without candles: all 12 scanner markets say "No data", and the cloud is not asked for them', async () => {
  const app = await bootApp({ world: { browserDeriv: 'empty' } });
  try {
    await app.openMarkets();
    for (const symbol of SCANNER_DERIV) {
      const row = app.row(symbol);
      assert.equal(row.badge, 'No data', symbol);
      assert.equal(row.source, 'source: Deriv public candles · no usable history', symbol);
      assert.match(row.title, new RegExp('^Deriv has no usable candle history for ' + symbol.replace(/[/ ]/g, (c) => '\\' + c) + ' right now \\('), symbol);
      assert.equal(row.hasRetry, true, symbol);
      assert.equal(row.levels, false, symbol);
    }
    assert.match(app.doc.getElementById('mktScanStatus').textContent, /^Signal column: 4 daily index readings · 8 with no data · /);
    for (const symbol of app.scannedByApiAfterEntering()) assert.ok(INDEX_SYMBOLS.includes(symbol), `${symbol}: Deriv said it has no history, so the cloud is not asked the same question`);
    assert.deepEqual(app.problems, []);
  } finally { await app.close(); }
});

/* ---------------------------------------------------------------- cloud as the fallback */

test('this browser is blocked from Deriv but the cloud is healthy: all 12 scanner markets show the cloud\'s reading, labelled as such', async () => {
  const app = await bootApp({ world: { browserDeriv: 'down' } });
  try {
    await app.openMarkets();
    for (const symbol of SCANNER_DERIV) {
      const row = app.row(symbol);
      assert.match(row.badge, READING, symbol);
      assert.equal(row.source, CLOUD_DERIV_SOURCE, symbol);
    }
    assert.match(app.doc.getElementById('mktScanStatus').textContent, /^Signal column: 8 live · 4 daily index readings · /);

    /* These visitors depend on the cloud for every reading, and the Worker allows each visitor
       8 scan requests a minute (wrangler.jsonc). The four scans of entering the workspace and
       opening this table (sign-in pick, signal cards, repeated pick, the table itself) must
       leave room under that: readings of a moment ago are reused, and after the first failed
       attempt the browser is not tried before every request. */
    await app.waitFor(() => app.window.__aurumDiagnostics().scans >= 4, 'the four scans of entering and opening Markets');
    await new Promise((r) => setTimeout(r, 300));
    const scanRequests = app.requests.filter((r) => r.path === '/api/signals/scan');
    assert.ok(scanRequests.length <= 6, `${scanRequests.length} scan requests to the cloud, of the 8 a minute it allows`);
    assert.ok(app.window.__aurumDiagnostics().candles.connections <= 2, 'one attempt and one reconnect from this browser, not one per scan');
    assert.deepEqual(app.problems, []);
  } finally { await app.close(); }
});

/* ---------------------------------------------------------------- sign-in screen */

test('sign-in screen: no connection to Deriv is opened; the first scan is answered by the cloud', async () => {
  const app = await bootApp();
  try {
    await app.waitFor(() => app.requests.some((r) => r.path === '/api/signals/scan' && r.status === 200), 'the sign-in screen scan');
    assert.deepEqual(app.sockets, [], 'no socket before the visitor enters the workspace');
    const asked = app.requests.filter((r) => r.path === '/api/signals/scan').flatMap((r) => r.body.symbols);
    assert.ok(asked.some((symbol) => DERIV_SYMBOLS.includes(symbol)), 'Deriv markets are read by the cloud here');
    assert.deepEqual(app.problems, []);
  } finally { await app.close(); }
});

/* ---------------------------------------------------------------- the best-market panel */

/*
 * The report: the panel showed "US30 BUY 82%" from morning to night. US30 is
 * read once a day from daily closes, and a directional daily reading scores
 * 74, 82 or 90, more than a live 1m/5m/1h reading can reach. The pick is now
 * made among the live markets; the index has a line of its own, dated by the
 * daily bar it comes from.
 *
 * The Yahoo fixture rises by the same amount every day, so its daily reading
 * is a BUY by plain arithmetic; that direction is relied on, a score never is.
 */

test('best-market panel: the daily index reading has a line of its own, dated by its bar — it no longer stands where the pick goes', async () => {
  /* The newest daily bar is two days old and its session ended that day: a close. */
  const DAY = 86400;
  const barAt = Math.floor(nowSec() / DAY) * DAY - 2 * DAY + 14.5 * 3600;
  const app = await bootApp({ world: { yahooBars: { newestBarAt: barAt, session: { start: barAt, end: barAt + 6.5 * 3600 } } } });
  try {
    const check = (id, where) => {
      const panel = app.panel(id);
      /* First line: a live market, or the sentence that none has a setup. Which of the two
         depends on the fixture and is not asserted. An index it is not. */
      for (const symbol of INDEX_SYMBOLS) assert.ok(!panel.live.text.includes(symbol), `${where}: ${symbol} is not on the first line`);
      assert.ok(!/index CFD|Yahoo|Daily index trend/.test(panel.live.text), `${where}: nothing of a daily reading on the first line`);
      if (panel.live.direction) {
        assert.ok(PICK_MARKETS.includes(panel.live.symbol), `${where}: the pick is one of the live markets`);
        assert.match(panel.live.text, /source: Deriv public candles .+ · \d\d:\d\d:\d\d$/, `${where}: the pick says when it was read`);
      } else assert.equal(panel.live.text, NO_SETUP, where);

      /* Second line: the index, with the day of its data instead of a clock time. */
      assert.ok(panel.hasDaily, `${where}: the daily line is shown`);
      assert.ok(PICK_INDICES.includes(panel.daily.symbol), `${where}: one of the three indices`);
      assert.equal(panel.daily.direction, '', where);
      assert.match(panel.daily.text, new RegExp('^Daily index trend · daily close of ' + tradingDayText(barAt) + ' · daily context only ' + panel.daily.symbol
        + ' .*No validated trade signal or trade-confidence score; entry, stop and targets are unavailable\\.$'), where);
      assert.doesNotMatch(panel.daily.text, /\\b(?:BUY|SELL) \\d+%/);
      assert.ok(!/\d\d:\d\d:\d\d/.test(panel.daily.text), `${where}: no clock time on the daily line`);
      assert.match(panel.daily.title, /^A once-a-day reading from daily closing prices\./, `${where}: the line explains itself on hover`);
    };

    await app.waitFor(() => app.panel('ovBest').ready, 'the sign-in screen panel');
    check('ovBest', 'before entering');
    assert.deepEqual(app.sockets, [], 'still no connection to Deriv from the sign-in screen');

    /* Inside the workspace the pick is read again, in this browser. The index line is the same. */
    await app.enter();
    await app.waitFor(() => app.window.__aurumDiagnostics().scans >= 3, 'the pick repeated after entering');
    await new Promise((r) => setTimeout(r, 40));
    check('ovBest', 'workspace');
    assert.deepEqual(app.problems, []);
  } finally { await app.close(); }
});

test('best-market panel, the reported case: an index that scores higher than every live market is no longer the pick', async () => {
  /* On the sign-in screen every reading is the cloud's. This test writes them itself: GBP/USD
     is SELL 61 and the other five live markets wait. Its candle time stays the fixture's, so
     it is live. The three indices are left as the Worker read them: BUY, and — like every
     directional daily reading — at 74 or more. Before the change the pick was the index. */
  const rewriteScan = (results) => results.map((reading) => {
    if (reading.error || INDEX_SYMBOLS.includes(reading.symbol)) return reading;
    if (reading.symbol === 'GBP/USD') return { ...reading, signal: 'SELL', bias: 'bearish', confidence: 61, entry:1.2, stop_loss:1.21, tp1:1.18, tp2:1.17, votes: 'written by the test' };
    return { ...reading, signal: 'WAIT', bias: 'neutral', confidence: 30, votes: 'written by the test' };
  });
  const app = await bootApp({ world: { rewriteScan } });
  try {
    await app.waitFor(() => app.panel('ovBest').ready, 'the sign-in screen panel');
    const panel = app.panel('ovBest');
    assert.equal(panel.live.symbol, 'GBP/USD');
    assert.equal(panel.live.direction, 'SELL');
    assert.match(panel.live.text, /^GBP\/USD SELL 61% votes written by the test · source: Deriv public candles · Shelricktech cloud analysis · \d\d:\d\d:\d\d$/);

    assert.ok(PICK_INDICES.includes(panel.daily.symbol));
    assert.equal(panel.daily.direction, '', 'a daily trend is context, not an approved BUY/SELL');
    assert.match(panel.daily.text, /daily context only/);
    assert.match(panel.daily.text, /trade-confidence score; entry, stop and targets are unavailable/);
    assert.doesNotMatch(panel.daily.text, /\b(?:BUY|SELL) \d+%/);

    /* The panel's read still raises the signal alerts it always did: the new direction is
       remembered per market, so that it is announced once and not at every read. */
    assert.equal(app.window.localStorage.getItem('aurum_signalAlert_GBP/USD'), JSON.stringify('SELL|Deriv public candles \u00b7 Shelricktech cloud analysis|levels-v1'));
    assert.equal(app.window.localStorage.getItem('aurum_signalAlert_EUR/USD'), JSON.stringify('WAIT|Deriv public candles \u00b7 Shelricktech cloud analysis|levels-v1'));
    assert.deepEqual(app.problems, []);
  } finally { await app.close(); }
});

test('best-market panel: while the index session is open the line says the bar is not final; without a session from Yahoo it only names the bar', async () => {
  const forming = nowSec() - 60;
  const fixedDay = Math.floor(Date.UTC(2026, 10, 11, 14, 30) / 1000);
  const cases = [
    [{ newestBarAt: forming, session: { start: forming, end: forming + 3600 } }, tradingDayText(forming) + ', session open \u2014 not final'],
    [{ newestBarAt: fixedDay }, 'daily bar of Wed 11 Nov']
  ];
  for (const [yahooBars, day] of cases) {
    const app = await bootApp({ world: { yahooBars } });
    try {
      await app.waitFor(() => app.panel('ovBest').ready, 'the sign-in screen panel');
      const { daily } = app.panel('ovBest');
      assert.ok(daily.text.startsWith('Daily index trend · ' + day + ' · daily context only ' + daily.symbol + ' '), `"${day}" in: ${daily.text}`);
      assert.match(daily.text, /No validated trade signal or trade-confidence score; entry, stop and targets are unavailable\./);
      assert.doesNotMatch(daily.text, /\b(?:BUY|SELL) \d+%/);
      assert.ok(!daily.text.includes('daily close of'), 'a bar that is not known to be final is not called a close');
      assert.deepEqual(app.problems, []);
    } finally { await app.close(); }
  }
});

test('best-market panel: markets that could not be read are reported as such on their own line, not as "no setup"', async () => {
  const app = await bootApp({ world: { cloudDeriv: 'down', yahoo: 'down' } });
  try {
    /* Sign-in screen: the cloud is the only source here and reaches neither Deriv nor Yahoo. */
    await app.waitFor(() => app.panel('ovBest').ready, 'the sign-in screen panel');
    const onSignIn = app.panel('ovBest');
    /* The cloud could not reach the feed: the line also says who reads these markets next. */
    assert.equal(onSignIn.live.text, 'No live market could be read right now: 6 unavailable.' + NOT_ESTIMATED + READ_INSIDE);
    assert.equal(onSignIn.daily.text, 'Daily index trend: not read right now (3 unavailable). Nothing is estimated.');
    assert.deepEqual(app.sockets, [], 'still no connection to Deriv from the sign-in screen');

    /* Inside the workspace the pick is read again, this time with this browser's own candles:
       the six live markets are readable now, the three index CFDs still are not. The first
       line shows a pick or says that there is no setup; it reports nothing as unread. */
    await app.enter();
    await app.waitFor(() => !/No live market could be read/.test(app.panel('ovBest').live.text), 'the pick repeated after entering');
    const inside = app.panel('ovBest');
    if (!inside.live.direction) assert.equal(inside.live.text, NO_SETUP);
    assert.ok(!/Not read|could be read/.test(inside.live.text));
    assert.equal(inside.daily.text, 'Daily index trend: not read right now (3 unavailable). Nothing is estimated.');
    assert.deepEqual(app.problems, []);
  } finally { await app.close(); }
});

test('best-market panel: "this browser reads them inside" is said only where entering can change something', async () => {
  /* Markets that are closed (old candles) on the sign-in screen: entering does not open them, so nothing is promised. */
  const closed = await bootApp({ world: { candleAgeSec: 2 * 86400 } });
  try {
    await closed.waitFor(() => closed.panel('ovBest').ready, 'the sign-in screen panel');
    assert.equal(closed.panel('ovBest').live.text, 'No live market could be read right now: 6 stale (market closed or feed paused).' + NOT_ESTIMATED);
    assert.match(closed.panel('ovBest').daily.text, /^Daily index trend /, 'the daily line does not depend on the live feed');
    assert.deepEqual(closed.problems, []);
  } finally { await closed.close(); }

  /* Neither the cloud nor this browser reaches the feed. On the sign-in screen the sentence
     is there; inside, where the browser has tried and failed as well, it is gone. */
  const app = await bootApp({ world: { cloudDeriv: 'down', browserDeriv: 'down' } });
  try {
    await app.waitFor(() => app.panel('ovBest').ready, 'the sign-in screen panel');
    assert.equal(app.panel('ovBest').live.text, 'No live market could be read right now: 6 unavailable.' + NOT_ESTIMATED + READ_INSIDE);
    await app.enter();
    await app.waitFor(() => app.window.__aurumDiagnostics().scans >= 3, 'the pick repeated after entering');
    await app.waitFor(() => !app.panel('ovBest').live.text.includes(READ_INSIDE), 'the sentence is withdrawn inside');
    assert.equal(app.panel('ovBest').live.text, 'No live market could be read right now: 6 unavailable.' + NOT_ESTIMATED);
    assert.deepEqual(app.problems, []);
  } finally { await app.close(); }
});

test('best-market panel: nothing to name on either line — each says what was read, what was not, and which day the indices are from', async () => {
  /* Written by the test: two live markets could not be read and the other four wait;
     two indices have no direction and the third could not be read. */
  const DAY = 86400;
  const barAt = Math.floor(nowSec() / DAY) * DAY - 3 * DAY + 14.5 * 3600;
  const failed = (symbol) => ({ symbol, error: 'FEED_ERROR', detail: 'written by the test', source: 'unavailable', data_source: 'unavailable' });
  const rewriteScan = (results) => results.map((reading) => {
    if (reading.error) return reading;
    if (['EUR/USD', 'USD/CAD', 'SPX500'].includes(reading.symbol)) return failed(reading.symbol);
    return { ...reading, signal: 'WAIT', bias: 'neutral', confidence: 30 };
  });
  const app = await bootApp({ world: { rewriteScan, yahooBars: { newestBarAt: barAt, session: { start: barAt, end: barAt + 6.5 * 3600 } } } });
  try {
    await app.waitFor(() => app.panel('ovBest').ready, 'the sign-in screen panel');
    const panel = app.panel('ovBest');
    assert.equal(panel.live.text, 'No directional setup in the live markets that could be read. Not read: 2 unavailable.' + NOT_ESTIMATED + READ_INSIDE);
    assert.match(panel.daily.text, new RegExp('^Daily index trend \u00b7 daily close of ' + tradingDayText(barAt) + ' \u00b7 daily context only NAS100 .*No validated trade signal or trade-confidence score; entry, stop and targets are unavailable\\. Not read: 1 unavailable\\.$'));
    assert.equal(panel.live.direction + panel.daily.direction, '', 'no BUY or SELL badge anywhere');
    assert.deepEqual(app.problems, []);
  } finally { await app.close(); }
});

test('best-market panel: indices read from different days — the "no direction" line names no day rather than one of them', async () => {
  /* Each index has its own daily series in the cloud, kept for 15 minutes: around the opening
     bell one can still be yesterday's close while another is already today's forming bar. */
  const DAY = 86400;
  const barAt = Math.floor(nowSec() / DAY) * DAY - 3 * DAY + 14.5 * 3600;
  const rewriteScan = (results) => results.map((reading) => {
    if (reading.error) return reading;
    const waiting = { ...reading, signal: 'WAIT', bias: 'neutral', confidence: 30 };
    return reading.symbol === 'US30' ? { ...waiting, daily_bar_time: barAt + DAY, daily_bar_final: false } : waiting;
  });
  const app = await bootApp({ world: { rewriteScan, yahooBars: { newestBarAt: barAt, session: { start: barAt, end: barAt + 6.5 * 3600 } } } });
  try {
    await app.waitFor(() => app.panel('ovBest').ready, 'the sign-in screen panel');
    assert.match(app.panel('ovBest').daily.text, /^Daily index trend · daily context only NAS100 .*No validated trade signal or trade-confidence score; entry, stop and targets are unavailable\.$/);
    assert.deepEqual(app.problems, []);
  } finally { await app.close(); }
});

test('best-market panel: read again at every tick of its 10-minute timer — not at every second one', async () => {
  /* A read takes 4 seconds here. The page's timer ticks once per period, so a tick comes
     10 minutes after the previous read STARTED, which is 9 min 56 s after it ended. The
     panel used to ask for "10 minutes since the last result" as well, found each such tick
     4 seconds short and skipped it: it was read every 20 minutes. */
  const app = await bootApp({ world: { scanTakesMs: 4000 } });
  try {
    const asked = () => app.requests.filter((r) => r.path === '/api/signals/scan').length;
    const finished = () => app.window.__aurumDiagnostics().scans;
    const settle = () => new Promise((r) => setTimeout(r, 60));
    await app.waitFor(() => app.panel('ovBest').ready, 'the first read');
    assert.equal(asked(), 1, 'no read besides the first before the timer ticks');
    await settle();
    assert.equal(asked(), 1);

    for (const reads of [2, 3, 4]) {
      app.advanceClock(TEN_MINUTES - 4000); /* the 4 seconds of the read itself have already passed */
      app.runIntervals(TEN_MINUTES);
      await app.waitFor(() => asked() === reads, `read ${reads}: at the tick, 10 minutes after the previous read started`);
      await app.waitFor(() => finished() === reads, `read ${reads} has finished`);
      await settle();
      assert.equal(asked(), reads, 'one read per tick');
      /* Each read brought current readings: the first line reports nothing as stale or unread. */
      const panel = app.panel('ovBest');
      if (!panel.live.direction) assert.equal(panel.live.text, NO_SETUP, `read ${reads}`);
      assert.match(panel.daily.text, /^Daily index trend /, `read ${reads}`);
      assert.equal(app.window.__aurumDiagnostics().lastScan.live, 6, `read ${reads}: six live readings`);
    }
    assert.deepEqual(app.sockets, [], 'all of it on the sign-in screen, without a connection to Deriv');
    assert.deepEqual(app.problems, []);
  } finally { await app.close(); }
});

test('best-market panel: a repeated read keeps the previous lines, with their time, until its own result replaces them; a tick during a read starts no second one', async () => {
  /* Readings written by the test, so that the first line has a pick and a time to watch. */
  const written = (pick, direction, score) => (results) => results.map((reading) => {
    if (reading.error || INDEX_SYMBOLS.includes(reading.symbol)) return reading;
    if (reading.symbol === pick) return { ...reading, signal: direction, bias: direction === 'BUY' ? 'bullish' : 'bearish', confidence: score, entry:1.2, stop_loss:direction==='BUY'?1.19:1.21, tp1:direction==='BUY'?1.22:1.18, tp2:direction==='BUY'?1.23:1.17, votes: 'written by the test' };
    return { ...reading, signal: 'WAIT', bias: 'neutral', confidence: 30, votes: 'written by the test' };
  });
  const app = await bootApp({ world: { rewriteScan: written('GBP/USD', 'SELL', 61) } });
  try {
    const asked = () => app.requests.filter((r) => r.path === '/api/signals/scan').length;
    const settle = () => new Promise((r) => setTimeout(r, 60));
    const timeOf = (text) => /(\d\d:\d\d:\d\d)$/.exec(text)[1];
    await app.waitFor(() => app.panel('ovBest').ready, 'the first read');
    const before = app.panel('ovBest');
    assert.equal(before.live.symbol, 'GBP/USD');
    assert.ok(before.hasDaily);

    /* The next read is held back by the test, and will name another market. */
    let release = () => {};
    app.state.scanGate = () => new Promise((resolve) => { release = resolve; });
    app.state.rewriteScan = written('AUD/USD', 'BUY', 66);
    app.advanceClock(TEN_MINUTES);
    app.runIntervals(TEN_MINUTES);
    await app.waitFor(() => asked() === 2, 'the repeated read is under way');
    await settle();
    assert.equal(app.panel('ovBest').text, before.text, 'the lines of the previous read are still shown, with the time of that read');

    /* Another tick while that read is still running: no second request, nothing redrawn differently. */
    app.runIntervals(TEN_MINUTES);
    await settle();
    assert.equal(asked(), 2);
    assert.equal(app.panel('ovBest').text, before.text);

    app.state.scanGate = null;
    release();
    await app.waitFor(() => app.panel('ovBest').live.symbol === 'AUD/USD', 'the new result replaces the lines');
    const after = app.panel('ovBest');
    assert.equal(after.live.direction, 'BUY');
    assert.match(after.live.text, /^AUD\/USD BUY 66% /);
    assert.notEqual(timeOf(after.live.text), timeOf(before.live.text), 'and carries the time of the new read');
    assert.ok(after.hasDaily);
    assert.equal(app.doc.getElementById('ovBest').textContent, after.text, 'the workspace copy of the panel follows');
    assert.deepEqual(app.problems, []);
  } finally { await app.close(); }
});

test('best-market panel: before the very first result it says that it is reading, and shows no line', async () => {
  const app = await bootApp({ world: { scanGate: () => new Promise(() => {}) } });
  try {
    await app.waitFor(() => app.requests.some((r) => r.path === '/api/signals/scan'), 'the first read is under way');
    const panel = app.panel('ovBest');
    assert.equal(panel.text, 'Scanning verified market readings…');
    assert.equal(panel.ready, false);
    assert.equal(panel.hasDaily, false);
  } finally { await app.close(); }
});

/* ---------------------------------------------------------------- other consumers of the same reading */

test('order ticket and Signal Analyzer use the browser reading: no "levels unavailable", and the cloud is not asked to analyse', async () => {
  const app = await bootApp({ world: { cloudDeriv: 'down' } });
  try {
    await app.enter();
    await app.open('trade');
    const select = app.doc.getElementById('chartSymbol');
    select.value = 'GBP/USD';
    select.dispatchEvent(new app.window.Event('change', { bubbles: true }));
    const note = app.doc.getElementById('levelsNote');
    await app.waitFor(() => /^(Levels from live analysis|No confirmed setup for GBP\/USD yet)/.test(note.textContent), 'the ticket note for GBP/USD');
    assert.ok(!/unavailable/i.test(note.textContent), 'levels are available');

    await app.open('signals');
    const sa = (key) => app.doc.querySelector(`[data-sa="${key}"]`);
    const symbol = sa('symbol');
    symbol.value = 'USD/JPY';
    symbol.dispatchEvent(new app.window.Event('change', { bubbles: true }));
    await app.waitFor(() => sa('chartSymbol').textContent === 'USD/JPY' && /^Data source: Deriv public feed, read by this browser · \d+ validated closed H1 candles/.test(sa('chartSource').textContent), 'the USD/JPY analysis');
    assert.ok(sa('chart').querySelectorAll('[data-candle]').length > 0, 'candles drawn from the browser feed');
    assert.ok(['WAIT', 'WATCH', 'ANALYSIS COMPLETE'].includes(sa('cardStatus').textContent), sa('cardStatus').textContent);
    assert.equal(sa('indRows').querySelectorAll('tr').length, 17, '13 classic indicators + 4 Volume Analysis Engine rows');
    assert.match(sa('indRows').textContent, /Parabolic SAR/);
    assert.match(sa('indRows').textContent, /EMA 20\/50 strategy/);
    await app.waitFor(() => sa('mtfGrid').querySelectorAll('button[data-mtf-tf]').length === 7 && /7\/7 feeds valid · VALID/.test(sa('mtfValidity').textContent), 'all seven browser-fed timeframe cards');
    assert.deepEqual([...sa('mtfGrid').querySelectorAll('button[data-mtf-tf]')].map(button => button.dataset.mtfTf), ['1m', '5m', '15m', '30m', '1h', '4h', '1d']);
    assert.match(sa('mtfQuality').textContent, /^Confluence \d+\/100 — Actionability: (ACTIONABLE|BLOCKED \(reasons: .+\))/);
    if (/BLOCKED/.test(sa('mtfQuality').textContent)) assert.doesNotMatch(sa('mtfVerdict').textContent, /^(BUY|SELL)$/, 'no clean direction when a gate fails');
    assert.match(sa('mtfNote').textContent, /NOT a probability of profit/);
    assert.equal(app.doc.getElementById('topExecBtn').hidden, true, 'Signal Analyzer has no market-execution entry');
    assert.equal(app.doc.querySelector('[data-xp="panel"]'), null, 'Signal Analyzer opens no execution panel');

    assert.deepEqual(app.requests.filter((r) => r.path === '/api/signals/analyze'), [], 'no analysis request to the cloud');
    for (const sent of app.scannedByApiAfterEntering()) assert.ok(INDEX_SYMBOLS.includes(sent), `${sent} was not sent to the cloud`);
    assert.deepEqual(app.problems, []);
  } finally { await app.close(); }
});

test('Signal Analyzer on a closed market: says the candles are stale, claims no freshness or confidence, estimates nothing', async () => {
  const app = await bootApp({ world: { candleAgeSec: 4 * 3600 } });
  try {
    await app.enter();
    await app.open('signals');
    const sa = (key) => app.doc.querySelector(`[data-sa="${key}"]`);
    const symbol = sa('symbol');
    symbol.value = 'EUR/USD';
    symbol.dispatchEvent(new app.window.Event('change', { bubbles: true }));
    app.click(app.doc.querySelector('[data-sa="timeframes"] [data-tf="M5"]'));
    await app.waitFor(() => ['STALE', 'UNKNOWN'].includes(sa('cardFreshness').textContent) && sa('cardStatus').textContent === 'DATA UNAVAILABLE', 'the stale analysis');
    assert.notEqual(sa('cardFreshness').textContent, 'FRESH');
    assert.equal(sa('cardConfidence').textContent, 'Unavailable');
    assert.ok(!/cloud analysis service/.test(sa('sigRationale').textContent));
    assert.ok(['Warning', 'Unavailable'].includes(sa('hMarket').textContent), sa('hMarket').textContent);
    assert.deepEqual(app.problems, []);
  } finally { await app.close(); }
});

test('Signal Analyzer when neither side reaches Deriv: no chart, no candles, the reason in words, nothing estimated', async () => {
  const app = await bootApp({ world: { browserDeriv: 'down', cloudDeriv: 'down' } });
  try {
    await app.enter();
    await app.open('signals');
    const sa = (key) => app.doc.querySelector(`[data-sa="${key}"]`);
    await app.waitFor(() => /^Chart unavailable — /.test(sa('chartMsg').textContent), 'the chart message');
    assert.equal(sa('chart').childNodes.length, 0, 'no fabricated candles');
    assert.equal(sa('cardStatus').textContent, 'DATA UNAVAILABLE');
    assert.equal(sa('cardConfidence').textContent, 'Unavailable');
    assert.equal(sa('cardFreshness').textContent, 'UNKNOWN');
    assert.equal(sa('hMarket').textContent, 'Unavailable');
    assert.notEqual(sa('hOverall').textContent, 'All systems operational');
    assert.equal(sa('indRows').querySelectorAll('tr').length, 0);
    assert.deepEqual(app.problems, []);
  } finally { await app.close(); }
});

test('calculator history is read by the browser when the cloud cannot reach Deriv', async () => {
  const app = await bootApp({ world: { cloudDeriv: 'down' } });
  try {
    await app.enter();
    await app.open('learn');
    app.click(app.doc.getElementById('volBtn'));
    const out = app.doc.getElementById('volOut');
    await app.waitFor(() => /Annualized realized volatility/.test(out.textContent), 'the volatility comparison');
    assert.ok(!/unavailable/.test(out.textContent), 'every ticked instrument has history');
    assert.deepEqual(app.requests.filter((r) => r.path === '/api/history/candles'), [], 'no history request to the cloud was needed');
    assert.deepEqual(app.problems, []);
  } finally { await app.close(); }
});

/* ---------------------------------------------------------------- readings must not outlive their data */

test('a feed that goes silent: the table is scanned again on a clock and stops showing the old readings as live', async () => {
  const app = await bootApp({ world: { cloudDeriv: 'down' } });
  try {
    await app.openMarkets();
    for (const symbol of SCANNER_DERIV) assert.match(app.row(symbol).badge, READING, symbol);
    await app.waitFor(() => !app.window.__aurumDiagnostics().markets.busy, 'initial Markets scan completed');
    const scansBefore = app.window.__aurumDiagnostics().markets.started;

    /* Count this table's scans, not the independent delayed best-pick refresh.
       No tick ever arrives, so only the clock can start another Markets scan. */
    app.runIntervals(30000);
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(app.window.__aurumDiagnostics().markets.started, scansBefore, 'not more than one Markets scan per 90 seconds');

    app.state.browserDeriv = 'down';
    app.advanceClock(91000);
    app.runIntervals(30000);
    await app.waitFor(() => SCANNER_DERIV.every((symbol) => app.row(symbol).badge === 'Feed unavailable'), 'the table after the clock-driven scan');
    assert.equal(app.window.__aurumDiagnostics().markets.started, scansBefore + 1, 'one table scan after 91 seconds');
    for (const symbol of SCANNER_DERIV) assert.equal(app.row(symbol).levels, false, `${symbol}: the old levels are gone`);

    /* Coming back to the tab asks again at once. */
    app.state.browserDeriv = 'ok';
    app.advanceClock(91000);
    app.doc.dispatchEvent(new app.window.Event('visibilitychange'));
    await app.waitFor(() => SCANNER_DERIV.every((symbol) => READING.test(app.row(symbol).badge)), 'readings after returning to the tab');
    assert.deepEqual(app.problems, []);
  } finally { await app.close(); }
});

test('a market that closes while its levels are on the order ticket: the levels are withdrawn, not left as "live"', async () => {
  const app = await bootApp({ world: { cloudDeriv: 'down' } });
  try {
    await app.enter();
    await app.open('trade');
    const select = app.doc.getElementById('chartSymbol');
    const choose = (symbol) => { select.value = symbol; select.dispatchEvent(new app.window.Event('change', { bubbles: true })); };
    const strip = app.doc.getElementById('chartLevels');
    choose('USD/CAD');
    await app.waitFor(() => /LIVE SIGNAL LEVELS/.test(strip.textContent), 'levels on the chart strip while the market is live');

    /* The market closes: the candles stop where they are, and time moves on. */
    app.state.candleAgeSec = 3600;
    app.advanceClock(120000);
    choose('EUR/USD');
    choose('USD/CAD');
    const note = app.doc.getElementById('levelsNote');
    await app.waitFor(() => /No current reading is shown/.test(note.textContent), 'the ticket note for a closed market');
    assert.match(note.textContent, /^The newest 1-minute candle for USD\/CAD is \d+ min old, so the market is closed or the feed is paused\. No current reading is shown\.$/);
    assert.ok(!/LIVE SIGNAL LEVELS/.test(strip.textContent), 'the strip no longer calls the old levels live');
    assert.deepEqual(app.problems, []);
  } finally { await app.close(); }
});

/* ---------------------------------------------------------------- the PC app is unchanged */

test('PC app: scans go to the local API as before — no candle connection from the browser, the old labels, "No data" on failure', async () => {
  const failing = new Set(['EUR/USD', 'VOL 75']);
  const scanned = [];
  const pcApi = (path, body) => {
    if (path === '/api/health') return { status: 200, body: { ok: true } };
    if (path === '/api/signals/scan') {
      scanned.push(...body.symbols);
      return {
        status: 200,
        body: {
          results: body.symbols.map((symbol) => (failing.has(symbol)
            ? { symbol, error: 'FEED_ERROR', detail: 'deriv timeout' }
            : { latest_candle_time: nowSec(), symbol, signal: 'WAIT', bias: 'neutral', confidence: 20, votes: 'fixture', wait_reason: 'MTF_NO_ALIGNMENT', wait_detail: 'fixture', data_ok: true, tf: 'MTF 1m/5m/1h', model: 'technical' }))
        }
      };
    }
    return null;
  };
  const app = await bootApp({ origin: PC_ORIGIN, pcApi });
  try {
    await app.openMarkets();

    for (const symbol of SCANNER_DERIV) {
      const row = app.row(symbol);
      if (failing.has(symbol)) {
        assert.equal(row.badge, 'No data', `${symbol}: the PC wording for a failed market is unchanged`);
        assert.equal(row.source, 'source: Deriv public candles · fallback (Exness unavailable: Exness bridge is not connected in this tab.)', symbol);
        assert.equal(row.title, 'deriv timeout', 'the local API\'s own reason is the tooltip');
        assert.equal(row.hasRetry, true);
      } else {
        assert.match(row.badge, /^Wait/, symbol);
        assert.equal(row.source, 'source: Deriv public candles · fallback (Exness unavailable: Exness bridge is not connected in this tab.)', symbol);
      }
    }
    for (const symbol of DERIV_SYMBOLS) assert.ok(scanned.includes(symbol), `${symbol} was scanned by the local API`);

    /* The cloud viewer's clock-driven scan does nothing here. */
    const scansByApi = scanned.length;
    app.advanceClock(91000);
    app.runIntervals(30000);
    app.doc.dispatchEvent(new app.window.Event('visibilitychange'));
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(scanned.length, scansByApi, 'no extra scan on the PC app');

    assert.equal(derivSockets(app).length, 1, 'the price stream only: the PC app opens no candle connection');
    assert.ok(derivSockets(app)[0].sent.every((message) => message.style === 'ticks'));
    assert.ok(app.doc.getElementById('mktScanStatus').classList.contains('hidden'), 'the cloud viewer status line stays hidden');
    assert.equal(app.doc.getElementById('aboutAnalysis').textContent, 'Exness MT5 first · labelled Deriv / Yahoo fallback');
    /* The best-market panel keeps the PC wording on its first line, although one of its markets
       failed: the local API said WAIT for the others. The three indices are labelled as the
       daily fallback they are in the PC app, and stand on the second line. */
    assert.equal(app.panel('ovBest').live.text, NO_SETUP);
    assert.match(app.panel('ovBest').daily.text, /^Daily index trend · daily context only NAS100 .*No validated trade signal or trade-confidence score; entry, stop and targets are unavailable\.$/);
    assert.deepEqual(app.warnings.filter((line) => line.startsWith('[aurum]')), []);
    assert.deepEqual(app.problems, []);
  } finally { await app.close(); }
});

test('PC app, Market Scanner: a confirmed direction the signal gates withheld names the gate that held it, instead of a bare Wait', async () => {
  /* Every row here is a WAIT. EUR/USD and GBP/USD had a 2-of-3 direction; the signal gates
     withheld it (server/lib/signalgates.js), and the row must say which gate did and what it
     measured, so a column of Wait explains itself. USD/JPY has no confirmation at all and keeps
     the wording it always had. The gate records are the ones /api/signals/scan sends. */
  const blocked = (symbol, signal, confidence, rrr, gates) => ({
    latest_candle_time: nowSec(),
    symbol, signal: 'WAIT', bias: signal === 'BUY' ? 'bullish' : 'bearish', confidence, votes: '1m and 5m with 1h written by the test',
    data_ok: true, entry: null, stop_loss: null, tp1: null, tp2: null, tf: 'MTF 1m/5m/1h', model: 'technical', source: 'Deriv public candles',
    rrr, structural_stop: 1.0, structural_target: 1.3,
    wait_reason: 'GATE_BLOCKED', wait_detail: gates.detail,
    gates: {
      engine: 'signal-gates-v1', actionable: false, actionability: 'BLOCKED', verdict: 'WAIT', confluence_verdict: signal,
      headline: 'WAIT — ' + signal + ' blocked', reasons: [gates.code], failed: [{ gate: gates.gate, code: gates.code, detail: gates.detail }],
      context_frame: '15m', min_rr: 1.5
    }
  });
  const answers = {
    'EUR/USD': blocked('EUR/USD', 'BUY', 45, 0.82, { gate: 'rr', code: 'RR_BELOW_MIN', detail: 'Reward:risk 0.82 is below 1.5. Rejected.' }),
    'GBP/USD': blocked('GBP/USD', 'SELL', 45, 2.1, { gate: 'extension', code: 'OVEREXTENDED', detail: 'SELL blocked: price is 2.31×ATR below EMA200 (limit 1.5×ATR).' })
  };
  const neutral = { latest_candle_time: nowSec(), signal: 'WAIT', bias: 'bearish', confidence: 30, votes: 'written by the test', data_ok: true, tf: 'MTF 1m/5m/1h', model: 'technical', wait_reason: 'MTF_LEAN_NOT_CONFIRMED', wait_detail: 'written by the test' };
  const pcApi = (path, body) => {
    if (path === '/api/health') return { status: 200, body: { ok: true } };
    if (path === '/api/signals/scan') return { status: 200, body: { results: body.symbols.map((symbol) => ({ symbol, ...neutral, ...(answers[symbol] || {}) })) } };
    return null;
  };
  const app = await bootApp({ origin: PC_ORIGIN, pcApi });
  try {
    await app.openMarkets();
    await app.waitFor(() => app.row('EUR/USD').badge && app.row('GBP/USD').badge && app.row('USD/JPY').badge, 'a reading in the three rows');

    /* The gate, its own measurement, and the direction it withheld. */
    assert.equal(app.row('EUR/USD').badge, 'Wait ▲ · RR 0.82 < 1.5');
    assert.match(app.row('EUR/USD').title, /^WAIT — the signal gates withheld BUY: Reward:risk 0\.82 is below 1\.5\. Rejected\./, app.row('EUR/USD').title);
    assert.equal(app.row('GBP/USD').badge, 'Wait ▼ · over-extended');
    assert.match(app.row('GBP/USD').title, /the signal gates withheld SELL: SELL blocked: price is 2\.31×ATR below EMA200/);

    /* No direction to withhold: the wording is unchanged. */
    assert.equal(app.row('USD/JPY').badge, 'Wait · ▼ leans down');
    assert.match(app.row('USD/JPY').title, /^WAIT — direction leans down but timeframes are not fully confirmed/);

    /* A blocked row carries no entry, stop or target in the row, as before. */
    assert.equal(app.row('EUR/USD').levels, false);
    assert.deepEqual(app.problems, []);
  } finally { await app.close(); }
});

test('PC app, best-market panel: the pick is a live market; a daily index reading from the local API gets its own line', async () => {
  /* Readings written by the test, in the two shapes the local API answers with. US30 scores
     90 on the daily scale; the strongest live market is GBP/USD at 61. */
  const mtf = (symbol, signal, confidence) => ({
    latest_candle_time: nowSec(), // Explicit fresh provider evidence; no close keeps the legacy minute-reading fixture.
    symbol, signal, bias: signal === 'BUY' ? 'bullish' : signal === 'SELL' ? 'bearish' : 'neutral', confidence, votes: 'live reading written by the test',
    data_ok: true, entry:signal==='WAIT'?null:1.2, stop_loss:signal==='BUY'?1.19:signal==='SELL'?1.21:null, tp1:signal==='BUY'?1.22:signal==='SELL'?1.18:null, tp2:signal==='BUY'?1.23:signal==='SELL'?1.17:null, tf: 'MTF 1m/5m/1h', model: 'technical', source: 'Deriv public candles',
    wait_reason: signal === 'WAIT' ? 'MTF_NO_ALIGNMENT' : null, wait_detail: signal === 'WAIT' ? 'written by the test' : null
  });
  const daily = (symbol, signal, confidence) => ({
    symbol, signal, bias: signal === 'BUY' ? 'bullish' : signal === 'SELL' ? 'bearish' : 'neutral', confidence, votes: 'daily reading written by the test',
    data_ok: true, entry: null, stop_loss: null, tp1: null, tp2: null, tf: 'DAILY (index)', model: 'technical-daily', source: 'Yahoo Finance public daily data',
    wait_reason: signal === 'WAIT' ? 'daily_no_setup' : null, wait_detail: signal === 'WAIT' ? 'written by the test' : null
  });
  const answers = {
    'GBP/USD': mtf('GBP/USD', 'SELL', 61), 'AUD/USD': mtf('AUD/USD', 'BUY', 57),
    NAS100: daily('NAS100', 'WAIT', 58), US30: daily('US30', 'BUY', 90), SPX500: daily('SPX500', 'BUY', 74)
  };
  const pcApi = (path, body) => {
    if (path === '/api/health') return { status: 200, body: { ok: true } };
    if (path === '/api/signals/scan') return { status: 200, body: { results: body.symbols.map((symbol) => answers[symbol] || mtf(symbol, 'WAIT', 20)) } };
    return null;
  };
  const app = await bootApp({ origin: PC_ORIGIN, pcApi });
  try {
    await app.waitFor(() => app.panel('ovBest').ready, 'the sign-in screen panel');
    const panel = app.panel('ovBest');
    const fallback = ' · fallback (Exness unavailable: Exness bridge is not connected in this tab.)';

    assert.equal(panel.live.symbol, 'GBP/USD', 'the strongest live market, not the index that scores 90');
    assert.equal(panel.live.direction, 'SELL');
    assert.ok(panel.live.text.startsWith('GBP/USD SELL 61% votes live reading written by the test · source: Deriv public candles' + fallback + ' · '), panel.live.text);
    assert.match(panel.live.text, / · \d\d:\d\d:\d\d$/);

    /* The local API does not send the day of its daily bar: the line names no day, and no clock time either. */
    assert.match(panel.daily.text, /^Daily index trend · daily context only US30 .*No validated trade signal or trade-confidence score; entry, stop and targets are unavailable\.$/);
    assert.equal(panel.daily.symbol, 'US30');
    assert.equal(panel.daily.direction, '');

    assert.equal(derivSockets(app).length, 0, 'the sign-in screen opens no Deriv socket in the PC app either');
    assert.ok(app.sockets.every((entry) => entry.sent.every((message) => message.type === 'ping')), 'the only other socket is the credential-free bridge health ping');
    assert.deepEqual(app.warnings.filter((line) => line.startsWith('[aurum]')), []);
    assert.deepEqual(app.problems, []);
  } finally { await app.close(); }
});

test('best-market panel: text from a reading is shown as text — markup in it is never parsed, a score that is not a number shows as 0', async () => {
  const votes = 'votes <b id="injected-by-votes">bold</b> <img src=x onerror="window.__injected=1">';
  const pcApi = (path, body) => {
    if (path === '/api/health') return { status: 200, body: { ok: true } };
    if (path === '/api/signals/scan') {
      return {
        status: 200,
        body: {
          results: body.symbols.map((symbol) => (PICK_INDICES.includes(symbol)
            ? { symbol, signal: 'BUY', bias: 'bullish', confidence: '<i id="injected-by-score">90</i>', entry:null, stop_loss:null, tp1:null, tp2:null, votes, data_ok: true, tf: 'DAILY (index)', model: 'technical-daily', source: 'Yahoo <u id="injected-by-source">Finance</u>' }
            : { latest_candle_time: nowSec(), symbol, signal: 'SELL', bias: 'bearish', confidence: '<i id="injected-by-score-2">61</i>', entry:100, stop_loss:101, tp1:98, tp2:97, votes, data_ok: true, tf: 'MTF 1m/5m/1h', model: 'technical', source: 'Deriv <u id="injected-by-source-2">candles</u>' }))
        }
      };
    }
    return null;
  };
  const app = await bootApp({ origin: PC_ORIGIN, pcApi });
  try {
    await app.waitFor(() => app.panel('ovBest').ready, 'the sign-in screen panel');
    const panel = app.panel('ovBest');
    assert.ok(panel.live.direction, 'the live line retains its directional reading');
    assert.equal(panel.daily.direction, '', 'daily context has no trade direction badge');
    for (const id of ['injected-by-votes', 'injected-by-score', 'injected-by-score-2', 'injected-by-source', 'injected-by-source-2']) {
      assert.equal(app.doc.getElementById(id), null, `${id}: no element was created from a reading`);
    }
    for (const el of [app.doc.getElementById('ovBest')]) {
      assert.equal(el.querySelectorAll('img, i, u, script').length, 0);
    }
    assert.equal(app.window.__injected, undefined, 'no handler from a reading ran');
    assert.ok(panel.live.text.includes(votes), 'the text itself is shown, tags and all');
    assert.doesNotMatch(panel.daily.text, /injected-by-votes|injected-by-source/, 'daily context does not publish untrusted votes or sources as trade approval');
    assert.match(panel.live.text, / SELL 0% /, 'a score that is not a number is shown as 0, not inserted');
    assert.match(panel.daily.text, /No validated trade signal or trade-confidence score; entry, stop and targets are unavailable/);
    assert.doesNotMatch(panel.daily.text, / BUY 0% /);
    assert.deepEqual(app.problems, []);
  } finally { await app.close(); }
});

test('PC app, best-market panel: an index the local API could not read is said so on the daily line; the first line keeps the PC wording', async () => {
  const reading = (symbol) => ({
    latest_candle_time: nowSec(),
    symbol, signal: 'WAIT', bias: 'neutral', confidence: 20, votes: 'written by the test', data_ok: true,
    tf: PICK_INDICES.includes(symbol) ? 'DAILY (index)' : 'MTF 1m/5m/1h', model: PICK_INDICES.includes(symbol) ? 'technical-daily' : 'technical',
    source: PICK_INDICES.includes(symbol) ? 'Yahoo Finance public daily data' : 'Deriv public candles', wait_reason: 'written by the test', wait_detail: 'written by the test'
  });
  const failed = (symbol) => ({ symbol, error: 'FEED_ERROR', detail: 'written by the test', source: 'unavailable', data_source: 'unavailable' });
  const cases = [
    [['SPX500'], /^Daily index trend · daily context only NAS100 .*No validated trade signal or trade-confidence score; entry, stop and targets are unavailable\. Not read: 1 unavailable\.$/],
    [PICK_INDICES, 'Daily index trend: not read right now (3 unavailable). Nothing is estimated.']
  ];
  for (const [unreadable, dailyLine] of cases) {
    const pcApi = (path, body) => {
      if (path === '/api/health') return { status: 200, body: { ok: true } };
      if (path === '/api/signals/scan') return { status: 200, body: { results: body.symbols.map((symbol) => (unreadable.includes(symbol) || symbol === 'USD/JPY' ? failed(symbol) : reading(symbol))) } };
      return null;
    };
    const app = await bootApp({ origin: PC_ORIGIN, pcApi });
    try {
      await app.waitFor(() => app.panel('ovBest').ready, 'the sign-in screen panel');
      const panel = app.panel('ovBest');
      /* USD/JPY failed as well: the PC app's first line does not count unread markets, as before. */
      assert.equal(panel.live.text, NO_SETUP);
      if (dailyLine instanceof RegExp) assert.match(panel.daily.text, dailyLine);
      else assert.equal(panel.daily.text, dailyLine);
      assert.deepEqual(app.problems, []);
    } finally { await app.close(); }
  }
});

/* ---------------------------------------------------------------- live confidence */

/* The score of a BUY/SELL reading moves with the price since the reading was first made
   (src/signalrun.js). These tests run the PC app, where the local API stand-in answers
   with readings written by the test and the stand-in feed ticks at a known price, so the
   distance between a reading's entry and the live price is known. None of the numbers
   is a market price, and no assertion says what an analysis would conclude. */
const EUR_TICK = basePriceFor('frxEURUSD');
const GOLD_TICK = basePriceFor('frxXAUUSD');
const PIP = 0.0001;
/* A BUY scored 70, read 6 pips below the price the feed ticks at: 12-pip stop, 18-pip target. */
const LIVE_BUY = {
  get latest_candle_time() { return nowSec(); }, // Read time of this mocked provider response, not a process-start timestamp.
  get ts() { return nowSec() * 1000; }, // Generation time, as the real scan stamps every result (server/app.js); signal leases need it.
  symbol: 'EUR/USD', signal: 'BUY', bias: 'bullish', confidence: 70, mtf_signal: 'BUY_CONFIRMED', votes: 'written by the test', data_ok: true,
  entry: EUR_TICK - 6 * PIP, price: EUR_TICK - 6 * PIP, stop_loss: EUR_TICK - 18 * PIP, tp1: EUR_TICK + 12 * PIP, tp2: EUR_TICK + 26 * PIP,
  tf: 'MTF 1m/5m/1h', model: 'technical', source: 'Deriv public candles'
};
const LIVE_DAILY = {
  symbol: 'US30', signal: 'BUY', bias: 'bullish', confidence: 90, votes: 'daily reading written by the test', data_ok: true,
  entry: null, stop_loss: null, tp1: null, tp2: null, tf: 'DAILY (index)', model: 'technical-daily', source: 'Yahoo Finance public daily data'
};
const liveWait = (symbol) => ({ latest_candle_time: nowSec(), symbol, signal: 'WAIT', bias: 'neutral', confidence: 20, votes: 'written by the test', wait_reason: 'MTF_NO_ALIGNMENT', wait_detail: 'written by the test', data_ok: true, tf: 'MTF 1m/5m/1h', model: 'technical', source: 'Deriv public candles' });
const liveScanApi = (path, body) => {
  if (path === '/api/health') return { status: 200, body: { ok: true } };
  if (path === '/api/signals/scan') return { status: 200, body: { results: body.symbols.map((symbol) => (symbol === 'EUR/USD' ? LIVE_BUY : symbol === 'US30' ? LIVE_DAILY : liveWait(symbol))) } };
  return null;
};
/* One more tick on the price stream, as Deriv would send it. */
const pushTick = (app, code, quote) => {
  const stream = app.sockets.find((entry) => entry.sent.some((message) => message.style === 'ticks'));
  assert.ok(stream, 'the price stream is open');
  /* Stamped on the page's clock: src/marketdata.js drops ticks more than 30 s old (validTickTime), and a test may have moved that clock. */
  stream.socket.onmessage({ data: JSON.stringify({ msg_type: 'tick', tick: { symbol: code, quote, epoch: Math.floor(app.window.Date.now() / 1000) } }) });
};
const NO_LEVELS = 'Daily index reading from daily closing prices: it has no entry, stop or target, so nothing here moves with the price and there is no measured result. Levels need minute-by-minute prices, which for indices come only from Exness MT5 in the PC app.';
/* What the replay measured (src/measured.js). A reading written by these tests names no 5-minute close, the way a PC server
   from before 13 Nov 2026 answers, which looked every minute: "minute". A reading that names its close, made in the page or
   by the PC's server as it is now, has the figure of the 5-minute rule: "close". */
const GOLD_MEASURED_MINUTE = 'Measured in a replay on gold (Jan 2020 \u2013 Nov 2026): 39.8% of 177,715 signals of this rule reached target 1 before the stop; 40% is needed to break even, before the spread. Not a forecast.';
const GOLD_MEASURED_CLOSE = 'Measured in a replay on gold (Jan 2020 \u2013 Nov 2026): 39.6% of 76,694 signals of this rule reached target 1 before the stop; 40% is needed to break even, before the spread. Not a forecast.';
const EUR_MEASURED_MINUTE = 'Measured in a replay on EUR/USD (Mar \u2013 Sep 2026): 39.9% of 13,990 signals of this rule reached target 1 before the stop; 40% is needed to break even, before the spread. Not a forecast.';
const CLOCK = '\\d\\d:\\d\\d:\\d\\d';

test('live confidence, Markets: the specialist view remains authoritative', async () => {
  const app = await bootApp({ origin: PC_ORIGIN, pcApi: liveScanApi, world: { ticks: true } });
  try {
    await app.openMarkets();
    await app.waitFor(() => app.row('EUR/USD').badge === 'Buy 75%', 'the Markets badge at the live price');
    pushTick(app, 'frxEURUSD', EUR_TICK - 12 * PIP);
    assert.equal(app.row('EUR/USD').badge, 'Buy 55%', 'the badge follows the tick');
    assert.match(app.row('GBP/USD').badge, /^Wait/);

    await app.open('overview');
    assert.equal(app.doc.querySelector('#ovSignals'), null, 'the overview does not repeat the specialist signal list');
    assert.ok(app.doc.getElementById('analysisSummaryTitle'), 'the unified overview keeps its Analysis Summary heading');
    assert.deepEqual(app.problems, []);
  } finally { await app.close(); }
});

test('live confidence, Sniper alerts: both tables carry a Confidence column, and the detail line gives the full sentence', async () => {
  /* One more reading: a SELL that arrives without a score. */
  const noScore = { latest_candle_time: nowSec(), symbol: 'AUD/USD', signal: 'SELL', bias: 'bearish', mtf_signal: 'SELL_CONFIRMED', votes: 'written by the test', data_ok: true, entry: 60, price: 60, stop_loss: 60.0012, tp1: 59.9982, tp2: 59.9968, tf: 'MTF 1m/5m/1h', model: 'technical', source: 'Deriv public candles' };
  const eur = LIVE_BUY;
  const pcApi = (path, body) => {
    const answer = liveScanApi(path, body);
    return path === '/api/signals/scan' ? { ...answer, body: { results: answer.body.results.map((r) => (r.symbol === 'AUD/USD' ? noScore : r.symbol === 'EUR/USD' ? eur : r)) } } : answer;
  };
  const app = await bootApp({ origin: PC_ORIGIN, pcApi, world: { ticks: true } });
  try {
    await app.enter();
    await app.open('sniper');
    const doc = app.doc;
    const headers = (table) => [...table.querySelectorAll('thead th')].map((th) => th.textContent);
    const watchTable = doc.getElementById('sniperWatchList').closest('table');
    assert.deepEqual(headers(watchTable), ['Notify', 'Market', 'Signal', 'Confidence', 'Timeframe', 'Entry', 'SL', 'TP1', 'Source', 'View']);

    /* Choose four markets: one with a BUY, one the scan reads as WAIT, one whose reading has no score,
       and an index with a daily BUY that has no entry, stop or target. */
    app.click(doc.getElementById('sniperPickerToggle'));
    const rowOf = (symbol) => { const box = doc.querySelector('[data-sniper-watch="' + symbol + '"]'); return box ? box.closest('tr') : null; };
    await app.waitFor(() => rowOf('EUR/USD') && rowOf('EUR/USD').querySelector('[data-live-conf]'), 'a scanned row for EUR/USD');
    for (const symbol of ['EUR/USD', 'GBP/USD', 'AUD/USD', 'US30']) {
      const box = doc.querySelector('[data-sniper-watch="' + symbol + '"]');
      box.checked = true;
      box.dispatchEvent(new app.window.Event('change', { bubbles: true }));
    }
    const cells = (symbol) => [...rowOf(symbol).children].map((td) => td.textContent);
    await app.waitFor(() => cells('EUR/USD')[3] === '75%6.0 pips withmeasured 39.9%', 'the live score in the selected-markets table');
    assert.equal(cells('EUR/USD').length, headers(watchTable).length, 'one cell under every header');
    assert.equal(cells('GBP/USD')[3], '20%', 'a WAIT shows the score as read, with nothing to follow');
    assert.equal(cells('AUD/USD')[3], '\u2014', 'a reading without a score shows a dash, not 0%');
    assert.equal(cells('US30')[3], '—', 'daily trend context has no trade-confidence value');

    /* The setups table lists the BUYs and the SELL, not the WAIT. */
    const setups = () => doc.querySelector('#sniperSignalList table');
    assert.deepEqual(headers(setups()), ['Market', 'Signal', 'Confidence', 'Timeframe', 'Entry', 'SL', 'TP1', 'Source']);
    const setupCells = (symbol) => { const tr = [...setups().querySelectorAll('tbody tr')].find((el) => el.children[0].textContent === symbol); return tr ? [...tr.children].map((td) => td.textContent) : null; };
    assert.equal(setups().querySelectorAll('tbody tr').length, 2, 'daily context is not a directional setup');
    assert.equal(setupCells('EUR/USD').length, 8);
    assert.equal(setupCells('EUR/USD')[2], '75%6.0 pips withmeasured 39.9%');
    assert.equal(setupCells('AUD/USD')[2], '\u2014');
    assert.equal(setupCells('US30'), null, 'daily context is excluded from trade setups');
    assert.equal(setupCells('GBP/USD'), null);

    /* Under each score: what the replay measured for that market. The full sentence is the tooltip.
       These readings come from the PC's server, which still looks every minute: the figure is the one of that timing. */
    const measuredIn = (tr) => { const el = tr.querySelector('[data-measured]'); return el ? { text: el.textContent, title: el.getAttribute('title') } : null; };
    assert.deepEqual(measuredIn(rowOf('EUR/USD')), { text: 'measured 39.9%', title: EUR_MEASURED_MINUTE });
    assert.equal(measuredIn(rowOf('US30')), null, 'daily context has no measured-trade row');
    assert.equal(measuredIn(rowOf('GBP/USD')), null, 'a WAIT of the 1m/5m/1h rule is not a signal to measure');
    assert.equal(measuredIn(rowOf('AUD/USD')), null);

    /* The eye icon: the detail line. */
    app.click(doc.querySelector('[data-sniper-view="EUR/USD"]'));
    const detail = doc.getElementById('sniperSelectedDetail');
    assert.match(detail.textContent, /Confidence: 75% \u00b7 Source: /);
    /* This box styles <b> as a heading on a line of its own: the score stays inside its sentence. */
    assert.equal(detail.querySelector('.hint [data-live-conf]').tagName, 'SPAN');
    assert.match(detail.querySelector('[data-live-note]').textContent, /^6\.0 pips with this BUY \u00b7 33% of the way to target 1 \u00b7 first read at 49\.99940, /);
    assert.equal(detail.querySelector('[data-measured]').textContent, EUR_MEASURED_MINUTE);

    /* One tick against the reading moves all three. */
    pushTick(app, 'frxEURUSD', EUR_TICK - 12 * PIP);
    assert.equal(cells('EUR/USD')[3], '55%6.0 pips againstmeasured 39.9%');
    assert.equal(setupCells('EUR/USD')[2], '55%6.0 pips againstmeasured 39.9%');
    assert.match(detail.textContent, /Confidence: 55% \u00b7 Source: /);
    assert.match(detail.querySelector('[data-live-note]').textContent, /^6\.0 pips against this BUY \u00b7 50% of the way to the stop /);
    assert.equal(cells('US30')[3], '—', 'daily context still has no trade-confidence value');
    assert.equal(setupCells('US30'), null, 'daily context is excluded from trade setups');
    assert.equal(cells('GBP/USD')[3], '20%');

    assert.deepEqual(app.problems, []);
  } finally { await app.close(); }
});

test('live confidence, Gold monitor: the score is shown, moves with the gold price, and is withdrawn with the analysis', async () => {
  /* A SELL scored 71, read 3 dollars above the price the feed ticks at: 15-dollar stop, 22.5-dollar target. */
  const sell = {
    symbol: 'XAU/USD', signal: 'SELL', bias: 'bearish', confidence: 71, mtf_signal: 'SELL_CONFIRMED', votes: '1m -3 SELL \u00b7 5m -3 SELL \u00b7 1h -3 SELL', data_ok: true,
    entry: GOLD_TICK + 3, price: GOLD_TICK + 3, stop_loss: GOLD_TICK + 18, tp1: GOLD_TICK - 19.5, tp2: GOLD_TICK - 37,
    rationale: 'written by the test', risks: [], model: 'technical', source: 'Deriv public candles'
  };
  const wait = { symbol: 'XAU/USD', signal: 'WAIT', bias: 'neutral', confidence: 38, mtf_signal: 'NO_CONFIRMATION', votes: '1m +1 WAIT \u00b7 5m -1 WAIT \u00b7 1h +0 WAIT', data_ok: true, entry: GOLD_TICK, stop_loss: GOLD_TICK - 4, tp1: GOLD_TICK + 4, tp2: GOLD_TICK + 8, rationale: 'written by the test', risks: [], model: 'technical' };
  let answer = sell;
  const pcApi = (path, body) => {
    if (path === '/api/signals/analyze') return answer ? { status: 200, body: { ...answer, latest_candle_time: nowSec() } } : { status: 503, body: { error: 'written by the test' } };
    return liveScanApi(path, body);
  };
  const app = await bootApp({ origin: PC_ORIGIN, pcApi, world: { ticks: true } });
  try {
    await app.enter();
    const doc = app.doc;
    const text = (id) => doc.getElementById(id).textContent;
    assert.equal(text('goldConfidence'), '\u2014', 'nothing before the first analysis');
    /* The monitor analyses only once it has a fresh gold price: let the feed's first ticks arrive. */
    await app.waitFor(() => app.sockets.some((entry) => entry.sent.some((message) => message.ticks_history === 'frxXAUUSD')), 'the gold price subscription');
    await new Promise((r) => setTimeout(r, 60));
    await app.open('gold');
    await app.waitFor(() => text('goldSignal') === 'SELL', 'the first gold analysis');

    /* Under the score: what the replay measured on gold. This answer names no close, as an older PC server's: the every-minute figure. */
    assert.equal(text('goldMeasured'), GOLD_MEASURED_MINUTE);
    const goldAlert = [...doc.querySelectorAll('#toasts .toast')].find((toast) => /^Gold\/USD signal (ready|changed)$/.test(toast.querySelector('b').textContent));
    assert.match(goldAlert.querySelector('span').textContent, /\nMeasured in a replay on gold: 39\.8% of such signals reached TP1 before the SL \(break-even 40% before the spread\)\. Not a forecast\.$/);
    assert.match(text('goldSignalUpdated'), /^Last analysis: /, 'this answer does not say which close its reading belongs to');
    /* ...and the page does not promise the 5-minute rule for it: it says where such a reading comes from and what to do. */
    assert.ok(text('goldAnalysisNoticeText').endsWith(' (this reading can change every minute: it comes from an older version of the Shelricktech server, which does not read at the 5-minute close yet. If that server runs on this PC, close the "Fredrick AURUM Local API" window and run START_ALL_LOCAL.bat again).'), text('goldAnalysisNoticeText'));
    assert.doesNotMatch(text('goldAnalysisNoticeText'), /a reading changes only when/);

    /* 3 dollars with the SELL, 13% of the way to the target: 71 + 2. */
    assert.equal(text('goldConfidence'), '73%');
    assert.equal(doc.getElementById('goldConfidenceBar').style.width, '73%');
    assert.match(text('goldConfidenceNote'), new RegExp('^\\$3\\.00 with this SELL \u00b7 13% of the way to target 1 \u00b7 first read at 183\\.00, ' + CLOCK + ' \u00b7 score as read 71%$'));

    /* Gold rises to 7.5 dollars above the entry, half-way to the stop: 71 - 15. */
    pushTick(app, 'frxXAUUSD', GOLD_TICK + 10.5);
    assert.equal(text('goldConfidence'), '56%');
    assert.equal(doc.getElementById('goldConfidenceBar').style.width, '56%');
    assert.match(text('goldConfidenceNote'), /^\$7\.50 against this SELL \u00b7 50% of the way to the stop \u00b7 first read at 183\.00, /);

    /* The next analysis is WAIT: the score as read, and nothing to follow. */
    answer = wait;
    app.click(doc.getElementById('goldAnalyzeBtn'));
    await app.waitFor(() => text('goldSignal') === 'WAIT', 'the WAIT analysis');
    assert.equal(text('goldConfidence'), '38%');
    assert.equal(text('goldConfidenceNote'), 'No confirmed direction, so there is no entry, stop or target to follow.');
    assert.equal(text('goldMeasured'), '', 'a WAIT is not a signal to measure');

    /* The analysis fails (the local API, and the browser's own read of Deriv behind it): no score is left standing. */
    answer = null;
    app.state.browserDeriv = 'down';
    app.click(doc.getElementById('goldAnalyzeBtn'));
    await app.waitFor(() => text('goldSignalBadge') === 'UNAVAILABLE', 'the failed analysis');
    assert.equal(text('goldConfidence'), '\u2014');
    assert.equal(doc.getElementById('goldConfidenceBar').style.width, '0%');
    assert.equal(text('goldConfidenceNote'), 'No current analysis, so no score is shown.');
    assert.equal(text('goldMeasured'), '');

    /* A signal again, and a failure straight after it: the replay figure of the vanished signal is not left standing. */
    answer = sell;
    app.state.browserDeriv = 'ok';
    app.click(doc.getElementById('goldAnalyzeBtn'));
    await app.waitFor(() => text('goldSignal') === 'SELL', 'the signal again');
    assert.equal(text('goldMeasured'), GOLD_MEASURED_MINUTE);
    answer = null;
    app.state.browserDeriv = 'down';
    app.click(doc.getElementById('goldAnalyzeBtn'));
    await app.waitFor(() => text('goldSignalBadge') === 'UNAVAILABLE', 'the second failure');
    assert.equal(text('goldMeasured'), '');
    assert.deepEqual(app.problems, []);
  } finally { await app.close(); }
});

test('live confidence, Gold monitor: a gold price that has gone stale no longer moves the score', async () => {
  const sell = {
    symbol: 'XAU/USD', signal: 'SELL', bias: 'bearish', confidence: 71, mtf_signal: 'SELL_CONFIRMED', votes: 'written by the test', data_ok: true,
    entry: GOLD_TICK + 3, price: GOLD_TICK + 3, stop_loss: GOLD_TICK + 18, tp1: GOLD_TICK - 19.5, tp2: GOLD_TICK - 37, rationale: 'written by the test', risks: [], model: 'technical'
  };
  const pcApi = (path, body) => (path === '/api/signals/analyze' ? { status: 200, body: { ...sell, latest_candle_time: nowSec() } } : liveScanApi(path, body));
  const app = await bootApp({ origin: PC_ORIGIN, pcApi, world: { ticks: true } });
  try {
    await app.enter();
    const doc = app.doc;
    const text = (id) => doc.getElementById(id).textContent;
    await app.waitFor(() => app.sockets.some((entry) => entry.sent.some((message) => message.ticks_history === 'frxXAUUSD')), 'the gold price subscription');
    await new Promise((r) => setTimeout(r, 60));
    await app.open('gold');
    await app.waitFor(() => text('goldSignal') === 'SELL', 'the first gold analysis');
    assert.equal(text('goldConfidence'), '73%', 'moved by the fresh price');

    /* Auto-refresh off, so the analysis stays on screen; then no tick for more than two minutes. */
    const auto = doc.getElementById('goldAuto');
    auto.checked = false;
    auto.dispatchEvent(new app.window.Event('change', { bubbles: true }));
    app.advanceClock(130000);
    app.runIntervals(10000);
    assert.equal(text('goldSignal'), 'SELL', 'the analysis is still shown');
    assert.equal(text('goldConfidence'), '71%', 'the score as read: an old price is not a live price');
    assert.match(text('goldConfidenceNote'), /^No live price right now \u00b7 first read at 183\.00, /);
    assert.deepEqual(app.problems, []);
  } finally { await app.close(); }
});

test('live confidence, Gold monitor: a stop crossed while another view is open still ends the reading', async () => {
  const sell = {
    symbol: 'XAU/USD', signal: 'SELL', bias: 'bearish', confidence: 71, mtf_signal: 'SELL_CONFIRMED', votes: 'written by the test', data_ok: true,
    entry: GOLD_TICK + 3, price: GOLD_TICK + 3, stop_loss: GOLD_TICK + 18, tp1: GOLD_TICK - 19.5, tp2: GOLD_TICK - 37, rationale: 'written by the test', risks: [], model: 'technical'
  };
  const pcApi = (path, body) => (path === '/api/signals/analyze' ? { status: 200, body: { ...sell, latest_candle_time: nowSec() } } : liveScanApi(path, body));
  const app = await bootApp({ origin: PC_ORIGIN, pcApi, world: { ticks: true } });
  try {
    await app.enter();
    const text = (id) => app.doc.getElementById(id).textContent;
    await app.waitFor(() => app.sockets.some((entry) => entry.sent.some((message) => message.ticks_history === 'frxXAUUSD')), 'the gold price subscription');
    await new Promise((r) => setTimeout(r, 60));
    await app.open('gold');
    await app.waitFor(() => text('goldSignal') === 'SELL', 'the first gold analysis');
    assert.equal(text('goldConfidence'), '73%');

    /* On another view, gold goes through the stop and comes back. The monitor's score is not being drawn. */
    await app.open('learn');
    pushTick(app, 'frxXAUUSD', GOLD_TICK + 19);
    pushTick(app, 'frxXAUUSD', GOLD_TICK);
    assert.equal(text('goldConfidence'), '73%', 'the Gold view is not redrawn while it is closed');

    await app.open('gold');
    assert.equal(text('goldSignal'), 'SELL', 'the same analysis is still on screen');
    assert.equal(text('goldConfidence'), '41%');
    assert.match(text('goldConfidenceNote'), /^Stop level reached at /);
    assert.deepEqual(app.problems, []);
  } finally { await app.close(); }
});

/* ---- the PC app with Exness connected ----
   The local MT5 bridge is written by the test. It knows the markets a test gives it, each with
   candles on a price level of its own (EUR/USD near 1.08 and gold near 4000, while the stand-in
   Deriv stream quotes them at 50 and a few hundred). The reading is then made by the
   application's real rule from those candles.

   These tests are about which price a reading is measured against, not about what the rule
   concludes. They need a reading with a direction, so they ask the rule itself which of a few
   plain series it reads as BUY or SELL, and take the entry, the target and the score from its
   answer. The rule is asked as the application asks it: with the candles that had finished by
   the last 5-minute close (src/closedcandles.js). */
const BRIDGE_TF = { M1: 60, M5: 300, M15: 900, H1: 3600 };
/* The M15 gate context of a bridge market (Phase 1: the reading's signal gates need 240 of them, with a 15m
   range, ATR and EMA 200 to judge). A pullback shape, counted back from the newest candle and scaled so that
   it ends at the M1 close; on the first BRIDGE_SHAPES series the gates pass, so the rule still gives these
   tests a direction. */
const GATE_SHAPE = { drift: 0.000048, slow: 0.0244, period: 121.4, phase: 3.54, fast: 0.0074, fastPeriod: 18.56 };
const gateShape = (side, k) => Math.exp(side * (-GATE_SHAPE.drift * k + GATE_SHAPE.slow * Math.sin(k / GATE_SHAPE.period * 2 * Math.PI + GATE_SHAPE.phase) + GATE_SHAPE.fast * Math.sin(k / GATE_SHAPE.fastPeriod * 2 * Math.PI)));
const BRIDGE_SHAPES = [{ slope: -0.0004, wobble: 0.002 }, { slope: 0.0008, wobble: 0 }, { slope: -0.0008, wobble: 0 }, { slope: 0.0004, wobble: 0.002 }];
/* `pauseSec`: the terminal's market gave no price for that long before its newest candle, so it holds the candles
   from before the pause and the one of the price that ended it. */
function bridgeCandles(timeframe, shape, level, pauseSec = 0, count = GATE_CONTEXT_CANDLES) {
  const period = BRIDGE_TF[timeframe], newest = Math.floor(nowSec() / period) * period;
  if (timeframe === 'M15') {
    const last = level * (1 + shape.slope * 119 + shape.wobble * Math.sin(119 / 7)) * 1.0002, side = shape.slope > 0 ? 1 : -1, scale = last / gateShape(side, 0);
    return Array.from({ length: count }, (_unused, i) => {
      const k = count - 1 - i, open = scale * gateShape(side, k + 1), close = scale * gateShape(side, k);
      return { time: newest - k * period, open: Number(open.toFixed(6)), high: Number((Math.max(open, close) * 1.0004).toFixed(6)), low: Number((Math.min(open, close) * 0.9996).toFixed(6)), close: Number(close.toFixed(6)) };
    }).filter((candle) => candle.time >= newest || candle.time < newest - pauseSec);
  }
  return Array.from({ length: 120 }, (_unused, i) => {
    const mid = level * (1 + shape.slope * i + shape.wobble * Math.sin(i / 7));
    const open = mid * 0.9998, close = mid * 1.0002;
    return { time: newest - (119 - i) * period, open: Number(open.toFixed(6)), high: Number((close * 1.0004).toFixed(6)), low: Number((open * 0.9996).toFixed(6)), close: Number(close.toFixed(6)) };
  }).filter((candle) => candle.time >= newest || candle.time < newest - pauseSec);
}
/* A market for the bridge: the first series the rule reads as a direction, and what the rule says about it. */
function bridgeMarket(symbol, { name, level, digits }) {
  for (const shape of BRIDGE_SHAPES) {
    const sets = { m1: bridgeCandles('M1', shape, level), m5: bridgeCandles('M5', shape, level), h1: bridgeCandles('H1', shape, level), m15: bridgeCandles('M15', shape, level) };
    const decision = localDecision(runDeterministicAnalysis(symbol, closedCandleSets(sets).sets));
    if (decision.signal === 'BUY' || decision.signal === 'SELL') {
      /* `price` is the terminal's quote at this moment (a test moves it); `known` is whether the terminal has the market. */
      return { name, level, digits, shape, decision, price: decision.entry, known: true, third: decision.entry + (decision.tp1 - decision.entry) / 3 };
    }
  }
  return assert.fail('the rule reads none of the bridge fixtures as BUY or SELL any more: add a series that it does');
}
/* `markets` is keyed by the name the application asks the bridge for. */
const exnessBridge = (markets) => { let loggedServer = null; return (frame, page) => {
  const account = { balance: 1000, equity: 1000, margin_free: 1000, currency: 'USD', leverage: 100, environment:'demo', read_only:false };
  /* What the bridge adds to every login/account reply of a verified read-only session (bridge/accountsession.py). */
  const verified = (server) => { const t = (page ? page.Date.now() : Date.now()) / 1000; return { broker: 'EXNESS', authentication: 'verified', identity_verified: true, terminal_connected: true,
    trade_mode: 0, demo: true, server, account: '••••0001', journal_account_key: 'test-journal-binding',
    session: { contract: BROKER_SCOPE.sessionContract, consent: 'CONSENTED_READ_ONLY', ref: 'test-session-ref', environment: 'demo', currency: 'USD', started_at: t - 1, verified_at: t, expires_at: t + 899 } }; };
  const market = (asked) => Object.values(markets).find((entry) => entry && entry.known && (markets[asked] === entry || entry.name === asked)) || null;
  if (frame.type === 'ping') return { type: 'pong' };
  if (frame.type === 'login') { loggedServer = frame.server; return { type: 'logged', ...account, ...verified(frame.server) }; }
  if (frame.type === 'account') return { type: 'account', ...account, ...verified(loggedServer) };
  if (frame.type === 'positions') return { type: 'positions', list: [] };
  if (frame.type === 'symbols') return { type: 'symbols', symbols: Object.values(markets).filter((entry) => entry && entry.known).map((entry) => ({ symbol: entry.name, visible: true })) };
  if (frame.type === 'history') {
    const m = market(frame.symbol);
    if (!m) return { type: 'error', message: 'Symbol is not available in the connected MT5 terminal.' };
    /* `only: { M5: 1 }`: the terminal has loaded just the newest candle of that timeframe. */
    const candles = bridgeCandles(frame.timeframe, m.shape, m.level, m.pauseSec || 0, Number(frame.count) || GATE_CONTEXT_CANDLES), keep = m.only && m.only[frame.timeframe];
    return { type: 'history', symbol: m.name, timeframe: frame.timeframe, candles: keep ? candles.slice(-keep) : candles };
  }
  if (frame.type === 'quote') {
    const half = (m) => 10 ** -m.digits;
    return { type: 'quotes', quotes: (frame.symbols || []).map(market).filter(Boolean).map((m) => ({ symbol: m.name, bid: m.price - half(m), ask: m.price + half(m), time: nowSec(), digits: m.digits })) };
  }
  return null;
}; };
async function connectExness(app) {
  await app.open('settings');
  app.doc.getElementById('exnessAccountMode').value = 'demo';
  app.doc.getElementById('mt5AccountMode').value = 'demo';
  app.doc.getElementById('mt5Login').value = '10000001';
  app.doc.getElementById('mt5Server').value = 'Written-By-The-Test';
  app.doc.getElementById('mt5Pass').value = 'written by the test';
  app.doc.getElementById('mt5SessionConsent').checked = true; /* explicit read-only session consent, as a person ticks it */
  app.click(app.doc.querySelector('.conn-btn[data-conn="mt5"]'));
  await app.waitFor(() => /^\s*Connected/.test(app.doc.getElementById('mt5Status').textContent), 'the Exness connection');
}

test('live confidence, Gold monitor on Exness: the score follows the Exness gold price, not the Deriv tick', async () => {
  const gold = bridgeMarket('XAU/USD', { name: 'XAUUSDm', level: 4000, digits: 2 });
  const { signal: direction, confidence: base } = gold.decision;
  /* The Gold monitor discovers the exact broker symbol (XAUUSDm) from the local terminal catalogue. */
  const app = await bootApp({ origin: PC_ORIGIN, pcApi: liveScanApi, bridgeApi: exnessBridge({ XAUUSD: gold }), world: { ticks: true } });
  try {
    await app.enter();
    const doc = app.doc;
    const text = (id) => doc.getElementById(id).textContent;
    const shown = () => ({ score: text('goldConfidence'), bar: doc.getElementById('goldConfidenceBar').style.width, note: text('goldConfidenceNote') });
    await app.waitFor(() => app.sockets.some((entry) => entry.sent.some((message) => message.ticks_history === 'frxXAUUSD')), 'the Deriv gold price subscription');
    await new Promise((r) => setTimeout(r, 60));
    await connectExness(app);
    await app.open('gold');
    await app.waitFor(() => text('goldSignal') === direction, 'the gold analysis from Exness candles');
    assert.match(text('goldFeedStatus'), /^LIVE ANALYSIS \u00b7 Exness MT5 local candles/);

    /* The terminal quotes the entry itself. */
    const first = shown();
    assert.equal(first.score, base + '%');
    assert.match(first.note, /^No move yet \u00b7 first read at /);
    /* Made in the page from finished candles: the close it belongs to, and the replay figure of that timing. */
    assert.match(text('goldSignalUpdated'), /^Reading of the \d\d:\d\d candle close \u00b7 checked .* \u00b7 the next reading comes with the next 5-minute close; no fixed expiry\.$/);
    assert.equal(text('goldMeasured'), GOLD_MEASURED_CLOSE);

    /* Deriv quotes gold at a few hundred here: far beyond every level of this reading. Nothing moves. */
    pushTick(app, 'frxXAUUSD', GOLD_TICK + 5);
    pushTick(app, 'frxXAUUSD', GOLD_TICK);
    assert.deepEqual(shown(), first);

    /* The terminal's price goes a third of the way to target 1; the monitor asks for it every ten seconds. */
    gold.price = gold.third;
    app.advanceClock(11000);
    app.runIntervals(10000);
    await app.waitFor(() => / 33% of the way to target 1 /.test(text('goldConfidenceNote')), 'the Exness gold price at the next poll');
    assert.equal(text('goldConfidence'), (base + 5) + '%');
    assert.equal(doc.getElementById('goldConfidenceBar').style.width, (base + 5) + '%');
    assert.match(text('goldConfidenceNote'), new RegExp('^\\$\\d+\\.\\d\\d with this ' + direction + ' \u00b7 33% of the way to target 1 \u00b7 first read at .* \u00b7 score as read ' + base + '%$'));

    /* Auto-refresh off, so the analysis stays on screen; then the terminal's tick is more than
       two minutes old at the next poll. An old price is not a live price. */
    const auto = doc.getElementById('goldAuto');
    auto.checked = false;
    auto.dispatchEvent(new app.window.Event('change', { bubbles: true }));
    app.advanceClock(130000);
    app.runIntervals(10000);
    await app.waitFor(() => /^No live price right now /.test(text('goldConfidenceNote')), 'the stale Exness tick');
    assert.equal(text('goldSignal'), direction, 'the analysis is still shown');
    assert.equal(text('goldConfidence'), base + '%', 'the score as read');
    assert.deepEqual(app.problems, []);
  } finally { await app.close(); }
});

/* ---------------------------------------------------------------- the questions of 13 November 2026 */

/* A market whose price is a function of time, so that a candle keeps its content whenever it is asked for, as
   a real one does. `drift` is the relative move per minute. The built-in series of this file cannot do this. */
function steadyMarket(drift) {
  const anchor = nowSec();
  const priceAt = (base, t) => base * Math.exp((drift * (t - anchor)) / 60);
  return (code, granularity, count, now) => {
    const base = basePriceFor(code), newest = Math.floor(now / granularity) * granularity;
    /* The 15-minute gate context: the pullback shape above, ending at the current price, so that the signal gates
       (range, ATR, EMA 200) let a direction through. These tests are about prices and timing, not the gates. */
    if (granularity === GATE_CONTEXT_SEC) {
      const side = drift > 0 ? 1 : -1, scale = priceAt(base, now) / gateShape(side, 0);
      return Array.from({ length: count }, (_unused, i) => {
        const k = count - 1 - i, open = scale * gateShape(side, k + 1), close = scale * gateShape(side, k);
        return { epoch: newest - k * granularity, open, high: Math.max(open, close) * 1.0002, low: Math.min(open, close) * 0.9998, close };
      });
    }
    return Array.from({ length: count }, (_unused, i) => {
      const start = newest - (count - 1 - i) * granularity, end = Math.min(start + granularity, now);
      const open = priceAt(base, start), close = priceAt(base, end);
      return { epoch: start, open, high: Math.max(open, close), low: Math.min(open, close), close };
    });
  };
}
/* The first steady market the rule reads as BUY or SELL. The tests below need a signal; which one does not matter. */
function directionalMarket() {
  for (const drift of [0.00002, 0.00005, 0.0001, -0.00002, -0.00005, -0.0001]) {
    const market = steadyMarket(drift), now = nowSec();
    const sets = Object.fromEntries([['m1', 60, 120], ['m5', 300, 120], ['h1', 3600, 120], ['m15', GATE_CONTEXT_SEC, GATE_CONTEXT_CANDLES]].map(([key, granularity, count]) => [key, market('frxEURUSD', granularity, count, now).map((row) => ({ time: row.epoch, open: row.open, high: row.high, low: row.low, close: row.close }))]));
    if (['BUY', 'SELL'].includes(localDecision(runDeterministicAnalysis('EUR/USD', closedCandleSets(sets).sets)).signal)) return market;
  }
  return assert.fail('the rule reads none of these steady markets as BUY or SELL any more: add one that it does');
}

/* The page's clock in seconds, and a way to move it. `settle()` leaves room for two looks inside one 5-minute candle
   and returns the close that candle began with. It also moves the clock out of the first twenty seconds of a candle:
   a test that says "two seconds ago" means a moment inside the candle it stands in. Without that, three tests
   about a market that has just resumed failed when they ran within two seconds after a 5-minute close (their
   pause then ended in the candle before, which is a different market: one whose first candle has closed). */
function pageClock(app) {
  let shift = 0;
  const now = () => Date.now() / 1000 + shift;
  const advance = (seconds) => { shift += seconds; app.advanceClock(seconds * 1000); };
  const settle = () => { const into = now() % 300; if (into > 180) advance(320 - into); else if (into < 20) advance(20 - into); return Math.floor(now() / 300) * 300; };
  return { now, advance, settle };
}
const hhmm = (seconds) => new Date(seconds * 1000).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

test('Gold monitor on the cloud: one reading per finished 5-minute candle, and a new look seconds after each close', async () => {
  /* As on the live site: the Shelricktech cloud cannot reach Deriv, so the monitor reads Deriv's gold candles in this browser. */
  const app = await bootApp({ world: { cloudDeriv: 'down', ticks: true, candleRows: directionalMarket() } });
  try {
    const clock = pageClock(app);
    const doc = app.doc;
    const text = (id) => doc.getElementById(id).textContent;
    const levelsShown = () => ({ signal: text('goldSignal'), entry: text('goldEntry'), stop: text('goldSL'), target: text('goldTP1'), measured: text('goldMeasured') });
    const closeShown = () => (/^Reading of the (\d\d:\d\d) candle close /.exec(text('goldSignalUpdated')) || [])[1];
    /* The monitor analyses only with a gold price under two minutes old: after the clock has been moved, the feed ticks again. */
    const tickNow = () => {
      const stream = app.sockets.find((entry) => entry.sent.some((message) => message.style === 'ticks'));
      stream.socket.onmessage({ data: JSON.stringify({ msg_type: 'tick', tick: { symbol: 'frxXAUUSD', quote: GOLD_TICK, epoch: Math.floor(clock.now()) } }) });
    };
    /* A look asked for by hand: done when the "checked" time has moved on. */
    const look = async () => {
      const before = text('goldSignalUpdated');
      tickNow();
      app.click(doc.getElementById('goldAnalyzeBtn'));
      await app.waitFor(() => text('goldSignalUpdated') !== before && text('goldFeedStatus').startsWith('LIVE ANALYSIS'), 'the gold analysis');
      return levelsShown();
    };

    await app.enter();
    await app.waitFor(() => app.sockets.some((entry) => entry.sent.some((message) => message.ticks_history === 'frxXAUUSD')), 'the gold price subscription');
    await new Promise((r) => setTimeout(r, 60));
    const close = clock.settle();
    /* settle() may have moved the clock by up to 140 seconds, and the monitor analyses only with a gold price under
       two minutes old: without a new tick this test failed when it began 180 to 200 seconds after a 5-minute close. */
    tickNow();
    await app.open('gold');
    await app.waitFor(() => text('goldFeedStatus').startsWith('LIVE ANALYSIS'), 'the first gold analysis');
    assert.match(text('goldFeedStatus'), /^LIVE ANALYSIS \u00b7 Deriv public candles \u00b7 labelled fallback/);

    const first = levelsShown();
    assert.ok(first.signal === 'BUY' || first.signal === 'SELL', 'the page reads the chosen market as a direction, as the rule did when asked');
    assert.equal(closeShown(), hhmm(close));
    assert.equal(first.measured, GOLD_MEASURED_CLOSE);

    /* A minute later, inside the same 5-minute candle: the same reading in every figure. */
    clock.advance(61);
    assert.deepEqual(await look(), first);
    assert.equal(closeShown(), hhmm(close));

    /* After the next close: the next reading, at another price. */
    clock.advance(close + 320 - clock.now());
    const next = await look();
    assert.equal(closeShown(), hhmm(close + 300));
    assert.notEqual(next.entry, first.entry);

    /* The monitor on its own. Thirty seconds before the following close it makes its regular check... */
    clock.advance(close + 570 - clock.now());
    const beforeCheck = text('goldSignalUpdated');
    tickNow();
    app.runIntervals(10000);
    await app.waitFor(() => text('goldSignalUpdated') !== beforeCheck, 'the regular check');
    assert.equal(closeShown(), hhmm(close + 300), 'the candle has not closed yet');
    /* ...and ten seconds after that close it has looked again, although its regular minute is not over. */
    clock.advance(40);
    const afterClose = text('goldSignalUpdated');
    tickNow();
    app.runIntervals(10000);
    await app.waitFor(() => text('goldSignalUpdated') !== afterClose, 'the look right after the close');
    assert.equal(closeShown(), hhmm(close + 600));
    assert.deepEqual(app.problems, []);
  } finally { await app.close(); }
});

test('Sniper entry alert: the message ends with what the replay measured for that market', async () => {
  const app = await bootApp({ origin: PC_ORIGIN, pcApi: liveScanApi, world: { ticks: true } });
  try {
    await app.enter();
    await app.open('sniper');
    const doc = app.doc;
    app.click(doc.getElementById('sniperPickerToggle'));
    await app.waitFor(() => doc.querySelector('[data-sniper-watch="EUR/USD"]'), 'the market list');
    for (const symbol of ['EUR/USD', 'US30']) {
      const box = doc.querySelector('[data-sniper-watch="' + symbol + '"]');
      box.checked = true;
      box.dispatchEvent(new app.window.Event('change', { bubbles: true }));
    }
    app.click(doc.getElementById('sniperMonitorToggle'));
    const alertBody = (title) => { const el = [...doc.querySelectorAll('#toasts .toast')].find((toast) => toast.querySelector('b').textContent === title); return el ? el.querySelector('span').textContent : null; };
    await app.waitFor(() => alertBody('Sniper entry setup \u00b7 EUR/USD'), 'the entry alert for EUR/USD');
    assert.match(alertBody('Sniper entry setup \u00b7 EUR/USD'), /\nSignal alert only \u2014 no order was placed\.\nMeasured in a replay on EUR\/USD: 39\.9% of such signals reached TP1 before the SL \(break-even 40% before the spread\)\. Not a forecast\.$/);
    assert.deepEqual(app.problems, []);
  } finally { await app.close(); }
});

/* ---------------------------------------------------------------- a market that has just resumed after a pause */

test('Gold monitor on the cloud: right after a pause no signal is shown; the first one comes when a 5-minute candle of the new session has closed', async () => {
  const market = directionalMarket();
  /* Set once the page clock is settled: no gold price between `from` and `to`. A feed has a candle only for a period with a price in it. */
  /* The 15-minute gate context keeps its shaped candles (steadyMarket): with two of them taken out its range moves and the
     gates read the price as mid-range. These tests are about the 5-minute timing after a pause, not about the gates. */
  let pause = null;
  const candleRows = (code, granularity, count, now) => market(code, granularity, count, now).filter((row) => !pause || code !== 'frxXAUUSD' || granularity === GATE_CONTEXT_SEC || row.epoch < pause.from || row.epoch + granularity > pause.to);
  const app = await bootApp({ world: { cloudDeriv: 'down', ticks: true, candleRows } });
  try {
    const clock = pageClock(app);
    const doc = app.doc;
    const text = (id) => doc.getElementById(id).textContent;
    const tickNow = () => {
      const stream = app.sockets.find((entry) => entry.sent.some((message) => message.style === 'ticks'));
      stream.socket.onmessage({ data: JSON.stringify({ msg_type: 'tick', tick: { symbol: 'frxXAUUSD', quote: GOLD_TICK, epoch: Math.floor(clock.now()) } }) });
    };
    await app.enter();
    await app.waitFor(() => app.sockets.some((entry) => entry.sent.some((message) => message.ticks_history === 'frxXAUUSD')), 'the gold price subscription');
    await new Promise((r) => setTimeout(r, 60));
    const close = clock.settle();
    /* Gold gave its first price two seconds ago, after half an hour without one (its daily break lasts an hour). */
    pause = { from: clock.now() - 1800, to: clock.now() - 2 };
    tickNow();
    await app.open('gold');
    await app.waitFor(() => text('goldSignalBadge') === 'UNAVAILABLE', 'the monitor to withhold the signal');
    assert.equal(text('goldRationale'), 'Deriv Gold has just resumed after a pause: no 5-minute candle has closed since. The first reading comes with the next 5-minute close. No old signal is being presented as current.');
    assert.equal(text('goldSignal'), '\u2014');
    assert.deepEqual(['goldEntry', 'goldSL', 'goldTP1'].map(text), ['\u2014', '\u2014', '\u2014']);
    assert.equal(text('goldMeasured'), '');
    assert.equal([...doc.querySelectorAll('#toasts .toast b')].filter((el) => /^Gold\/USD signal/.test(el.textContent)).length, 0, 'no alert from before the pause');

    /* Twenty seconds after the next 5-minute close: the candle that began with the new session has finished. */
    clock.advance(close + 320 - clock.now());
    tickNow();
    app.click(doc.getElementById('goldAnalyzeBtn'));
    await app.waitFor(() => text('goldFeedStatus').startsWith('LIVE ANALYSIS'), 'the first reading of the new session');
    assert.match(text('goldSignalUpdated'), new RegExp('^Reading of the ' + hhmm(close + 300) + ' candle close '));
    assert.ok(text('goldSignal') === 'BUY' || text('goldSignal') === 'SELL');
    assert.deepEqual(app.problems, []);
  } finally { await app.close(); }
});

test('Gold monitor: an answer of the signal API that was made from before a pause is not shown; the browser reads the candles itself', async () => {
  const made = nowSec() - 2400;
  const fromBeforeThePause = {
    symbol: 'XAU/USD', signal: 'SELL', bias: 'bearish', confidence: 71, mtf_signal: 'SELL_CONFIRMED', votes: 'written by the test', data_ok: true,
    entry: 9999.99, price: 9999.99, stop_loss: 10014.99, tp1: 9977.49, tp2: 9959.99, rationale: 'written by the test', risks: [], model: 'technical', source: 'Deriv public candles',
    candle_close: made, candle_current: false
  };
  const pcApi = (path, body) => (path === '/api/signals/analyze' ? { status: 200, body: { ...fromBeforeThePause, latest_candle_time: nowSec() } } : liveScanApi(path, body));
  const app = await bootApp({ origin: PC_ORIGIN, pcApi, world: { ticks: true } });
  try {
    await app.enter();
    const doc = app.doc;
    const text = (id) => doc.getElementById(id).textContent;
    await app.waitFor(() => app.sockets.some((entry) => entry.sent.some((message) => message.ticks_history === 'frxXAUUSD')), 'the gold price subscription');
    await new Promise((r) => setTimeout(r, 60));
    await app.open('gold');
    await app.waitFor(() => text('goldFeedStatus').startsWith('LIVE ANALYSIS'), 'a gold analysis');
    assert.notEqual(text('goldEntry'), '9,999.99', 'the entry from before the pause is not on the page');
    /* What is shown was read by this browser from Deriv candles, at a close of the last few minutes. */
    const shownClose = (/^Reading of the (\d\d:\d\d) candle close /.exec(text('goldSignalUpdated')) || [])[1];
    const lastClose = Math.floor(nowSec() / 300) * 300;
    assert.ok([hhmm(lastClose), hhmm(lastClose - 300)].includes(shownClose), 'read at ' + shownClose);
    assert.notEqual(shownClose, hhmm(made));
    assert.deepEqual(app.problems, []);
  } finally { await app.close(); }
});

test('Exness connected: a terminal whose market has just resumed gives no Exness reading; the labelled fallback says why', async () => {
  const eur = { ...bridgeMarket('EUR/USD', { name: 'EURUSDm', level: 1.08, digits: 5 }), pauseSec: 2400 };
  const gold = { ...bridgeMarket('XAU/USD', { name: 'XAUUSDm', level: 4000, digits: 2 }), pauseSec: 2400 };
  const app = await bootApp({ origin: PC_ORIGIN, pcApi: liveScanApi, bridgeApi: exnessBridge({ 'EUR/USD': eur, XAUUSD: gold }), world: { ticks: true } });
  try {
    await app.enter();
    const doc = app.doc;
    const text = (id) => doc.getElementById(id).textContent;
    await app.waitFor(() => app.sockets.some((entry) => entry.sent.some((message) => message.ticks_history === 'frxXAUUSD')), 'the Deriv gold price subscription');
    await new Promise((r) => setTimeout(r, 60));
    await connectExness(app);

    /* The Gold monitor: the same refusal, and the Deriv fallback carries the reason. */
    await app.open('gold');
    await app.waitFor(() => text('goldFeedStatus').startsWith('LIVE ANALYSIS'), 'the gold analysis');
    assert.match(text('goldFeedStatus'), /^LIVE ANALYSIS \u00b7 Deriv public candles \u00b7 labelled fallback \(reason: Exness MT5 unavailable: Exness Gold has just resumed after a pause/);
    assert.deepEqual(app.problems, []);
  } finally { await app.close(); }
});

test('Exness connected: a terminal without a finished 5-minute Gold candle is not called a pause; the labelled fallback says what is missing', async () => {
  /* The terminal has the whole 1-minute and 1-hour history of gold and, of the 5-minute one, only the candle that is forming. */
  const gold = { ...bridgeMarket('XAU/USD', { name: 'XAUUSDm', level: 4000, digits: 2 }), only: { M5: 1 } };
  const app = await bootApp({ origin: PC_ORIGIN, pcApi: liveScanApi, bridgeApi: exnessBridge({ XAUUSD: gold }), world: { ticks: true } });
  try {
    await app.enter();
    const text = (id) => app.doc.getElementById(id).textContent;
    await app.waitFor(() => app.sockets.some((entry) => entry.sent.some((message) => message.ticks_history === 'frxXAUUSD')), 'the Deriv gold price subscription');
    await new Promise((r) => setTimeout(r, 60));
    await connectExness(app);
    await app.open('gold');
    await app.waitFor(() => /^LIVE ANALYSIS .*Exness MT5 unavailable/.test(text('goldFeedStatus')), 'the gold analysis');
    assert.equal(text('goldFeedStatus'), 'LIVE ANALYSIS \u00b7 Deriv public candles \u00b7 labelled fallback (reason: Exness MT5 unavailable: Exness Gold history gives no finished 5-minute candle to read at yet.)');
    assert.deepEqual(app.problems, []);
  } finally { await app.close(); }
});

/* ---------------------------------------------------------------- news: which markets, their own readings, standing aside */

/* Made-up feeds and calendar rows written by these tests: fixtures, not news. Nothing below asserts what a
   headline or a release means for a market; a reading shown beside one is a reading written by the test. */
const [FXSTREET_FEED, , CNBC_FEED] = HEADLINE_SOURCES.map((source) => source.url);
const feedXml = (items) => '<rss><channel>' + items.map((item) => '<item><title>' + item.title + '</title><link>' + item.link + '</link>'
  + (item.at ? '<pubDate>' + new Date(item.at).toUTCString() + '</pubDate>' : '') + '</item>').join('') + '</channel></rss>';
const newsFeeds = () => ({
  [CNBC_FEED]: feedXml([{ title: 'Fixture: Nvidia chief Jensen Huang opens a test event', link: 'https://cnbc.example/nvidia', at: Date.now() - 10 * 60000 }]),
  [FXSTREET_FEED]: feedXml([
    { title: 'Fixture: Gold steadies in a test headline', link: 'https://fx.example/gold', at: Date.now() - 5 * 60000 },
    { title: 'Fixture: council opens a new park', link: 'https://fx.example/park' }
  ])
});
const GOLD_SELL_VOTES = '1m -4 SELL · 5m -3 SELL · 1h +2 WAIT';
/* Readings written by the test for the markets the fixtures name; every other market keeps the reading it got. */
const newsReadings = (results) => results.map((reading) => {
  if (reading.symbol === 'XAU/USD') return { ...reading, signal: 'SELL', bias: 'bearish', confidence: 71, votes: GOLD_SELL_VOTES, entry: 4000, stop_loss: 4003, tp1: 3995.5, tp2: 3992 };
  if (reading.symbol === 'EUR/USD') return { ...reading, signal: 'WAIT', bias: 'bearish', confidence: 30, votes: '1m -2 WAIT · 5m -2 WAIT · 1h +1 WAIT', entry: 1.1, stop_loss: 1.0992, tp1: 1.1008, tp2: 1.1016, wait_reason: 'MTF_LEAN_NOT_CONFIRMED' };
  if (reading.symbol === 'NAS100') return { ...reading, signal: 'BUY', bias: 'bullish', confidence: 82 };
  return reading;
});
const flat = (el) => el.textContent.replace(/\s+/g, ' ').trim();
const feedRow = (app, title) => [...app.doc.querySelectorAll('#newsFeed tbody tr')].find((tr) => tr.textContent.includes(title));
const calendarRow = (app, name) => [...app.doc.querySelectorAll('#newsCal tbody tr')].find((tr) => tr.textContent.includes(name));
/* The line under a release: its markets and its stand-aside period. null when the release has none. */
const calendarDetail = (app, name) => { const next = calendarRow(app, name).nextElementSibling; return next && next.classList.contains('news-sub') ? next : null; };
const eat = (ms) => new Date(ms + 3 * 3600000).toISOString().slice(11, 16);
const calendarRows = (now) => [
  { title: 'Fixture rate decision', country: 'USD', impact: 'High', date: new Date(now + 20 * 60000).toISOString(), forecast: '1.0%', previous: '0.9%' },
  { title: 'Fixture output figure', country: 'GBP', impact: 'High', date: new Date(now + 120 * 60000).toISOString() },
  { title: 'Fixture survey', country: 'EUR', impact: 'Medium', date: new Date(now - 30 * 60000).toISOString() },
  { title: 'Fixture trade balance', country: 'CNY', impact: 'High', date: new Date(now + 40 * 60000).toISOString() }
];

test('News on the Cloudflare site: a headline names its markets and shows their own price readings, with no direction taken from the headline', async () => {
  const app = await bootApp({ world: { browserDeriv: 'down', rewriteScan: newsReadings, news: { feeds: newsFeeds(), calendar: [] } } });
  try {
    await app.enter();
    await app.open('news');
    await app.waitFor(() => feedRow(app, 'Nvidia') && /Sell \d+%/.test(flat(feedRow(app, 'Gold steadies'))), 'headlines with the readings of their markets');

    const nvidia = flat(feedRow(app, 'Nvidia').querySelector('.news-concern'));
    assert.match(nvidia, /^Concerns Nvidia → NAS100 Daily context · bullish trend /, nvidia);
    assert.match(nvidia, /SPX500 Daily context · bullish trend .*US100 Daily context · bullish trend/, 'the three index markets Nvidia is part of');
    assert.doesNotMatch(nvidia, /\b(?:Buy|Sell) \d+%/, 'daily context is not presented as a trade signal or confidence');
    assert.ok(nvidia.endsWith('Nvidia is one of the largest companies in the Nasdaq-100 and the S&P 500, so news about it concerns those indices.'), nvidia);
    assert.equal(flat(feedRow(app, 'Gold steadies').querySelector('.news-concern')), 'Concerns Gold → XAU/USD Sell 71%');
    assert.equal(feedRow(app, 'Gold steadies').querySelector('[data-news-markets]').dataset.newsNamed, 'XAU/USD');
    assert.equal(flat(feedRow(app, 'new park').querySelector('.news-concern')), 'Names no market of this application.');
    assert.match(flat(feedRow(app, 'Gold steadies')), /FXStreet · (\w{3} )?\d\d:\d\d EAT/, 'source and Nairobi time under the headline');

    /* Nothing is derived from the wording of a headline: no keyword chip, no order button, no validity countdown. */
    const feed = app.doc.getElementById('newsFeed');
    assert.equal(feed.querySelectorAll('.news-exec, [data-nv]').length, 0);
    assert.doesNotMatch(flat(feed), /heuristic|sniper|Execute/i);
    for (const row of feed.querySelectorAll('tbody tr')) assert.equal(row.cells.length, 2, 'a headline and its buttons: no chip column on the cloud');
    assert.match(flat(app.doc.getElementById('newsSources')), /^Sources: FXStreet — 2 headlines · Investing\.com — not available \(unreachable\) · CNBC — 1 headline · read at (\w{3} )?\d\d:\d\d EAT$/);
    assert.match(flat(feed), /No direction is derived from a headline.*index may show daily trend context only, not a validated trade setup or trade-confidence score\./);
    assert.equal(feedRow(app, 'Nvidia').querySelector('a[target="_blank"]').getAttribute('href'), 'https://cnbc.example/nvidia');

    /* The name of a market opens its chart. */
    app.click(feedRow(app, 'Gold steadies').querySelector('[data-news-open="XAU/USD"]'));
    await app.waitFor(() => app.doc.getElementById('view-trade').classList.contains('active'), 'the chart view');
    assert.equal(app.doc.getElementById('chartSymbol').value, 'XAU/USD');
    assert.deepEqual(app.problems, []);
  } finally { await app.close(); }
});

test('News calendar: Nairobi time, the markets of each release, and a stand-aside period that follows the clock', async () => {
  const start = Date.now();
  const app = await bootApp({ world: { browserDeriv: 'down', rewriteScan: newsReadings, news: { feeds: newsFeeds(), calendar: calendarRows(start) } } });
  try {
    await app.enter();
    await app.open('news');
    await app.waitFor(() => calendarRow(app, 'Fixture rate decision') && /Sell \d+%/.test(flat(calendarDetail(app, 'Fixture rate decision'))), 'the calendar with the readings of its markets');
    const aside = (name) => { const detail = calendarDetail(app, name); return detail ? detail.querySelector('.news-aside') : null; };
    const release = start + 20 * 60000;

    const usd = calendarRow(app, 'Fixture rate decision');
    assert.match(flat(usd.cells[0]), new RegExp('^(\\w{3} )?' + eat(release) + ' EAT$'), 'the time of the release on the Nairobi clock');
    assert.equal(usd.cells[0].getAttribute('title'), new Date(release).toISOString().slice(0, 16).replace('T', ' ') + ' UTC');
    assert.match(flat(calendarDetail(app, 'Fixture rate decision')), /^USD markets .*XAU\/USD Sell 71%/, 'the dollar markets, a Buy or Sell reading first');
    const onChart = app.doc.getElementById('chartSymbol').value;
    assert.equal(onChart, 'EUR/USD');
    assert.deepEqual([...calendarDetail(app, 'Fixture rate decision').querySelectorAll('[data-news-open]')].slice(0, 2).map((link) => link.dataset.newsOpen), [onChart, 'XAU/USD'], 'the market on the chart comes first, then the one with a Buy or Sell reading');
    assert.match(flat(aside('Fixture rate decision')), new RegExp('^STAND ASIDE NOW · release in (19|20) min · no new trade until ' + eat(release + 30 * 60000) + ' EAT$'));
    assert.ok(aside('Fixture rate decision').classList.contains('on'));
    assert.match(flat(usd), /f: 1\.0% · p: 0\.9%/, 'forecast and previous as the source gives them');

    assert.equal(flat(aside('Fixture output figure')), 'No new trade ' + eat(start + 90 * 60000) + '–' + eat(start + 150 * 60000) + ' EAT (30 min before to 30 min after)');
    assert.ok(!aside('Fixture output figure').classList.contains('on'));
    assert.match(flat(calendarDetail(app, 'Fixture survey')), /^EUR markets /);
    assert.equal(aside('Fixture survey'), null, 'a medium-impact release has no stand-aside period');
    assert.equal(flat(calendarDetail(app, 'Fixture trade balance')), 'no market of this application is priced in CNY');
    assert.equal(aside('Fixture trade balance'), null);

    const box = () => flat(app.doc.getElementById('newsAside'));
    assert.match(box(), new RegExp('^Stand aside now · USD — Fixture rate decision at (\\w{3} )?' + eat(release) + ' EAT\\. No new trade in USD markets until ' + eat(release + 30 * 60000) + ' EAT \\(EUR/USD, '));
    assert.match(box(), new RegExp('Next · GBP — Fixture output figure at (\\w{3} )?' + eat(start + 120 * 60000) + ' EAT\\. No new trade in GBP markets from ' + eat(start + 90 * 60000) + ' to ' + eat(start + 150 * 60000) + ' EAT'));
    const note = flat(app.doc.getElementById('newsCal'));
    assert.match(note, /Source: ForexFactory public weekly calendar · read at \d\d:\d\d EAT · times are Nairobi time \(EAT, UTC\+3\)/);
    assert.match(note, /Measured on gold around 379 high-impact US releases/);
    assert.match(note, /not the result: which way a release moves a market is not shown, because it is not known\.$/);
    assert.doesNotMatch(note, /sniper|all times UTC|trade them inside/i);

    /* One minute after the release: still inside the period. No price tick is needed for the clock to be followed. */
    app.advanceClock(21 * 60000);
    app.runIntervals(1000);
    await app.waitFor(() => /released/.test(flat(aside('Fixture rate decision'))), 'the period after the release');
    assert.match(flat(aside('Fixture rate decision')), new RegExp('^STAND ASIDE · released · no new trade for another (28|29) min, until ' + eat(release + 30 * 60000) + ' EAT$'));
    assert.match(box(), /^Stand aside now · USD/);

    /* Half an hour after the release the period is over, and the box no longer names the dollar. */
    app.advanceClock(30 * 60000);
    app.runIntervals(1000);
    await app.waitFor(() => /over since/.test(flat(aside('Fixture rate decision'))), 'the end of the period');
    assert.equal(flat(aside('Fixture rate decision')), 'Stand-aside period over since ' + eat(release + 30 * 60000) + ' EAT');
    assert.ok(!aside('Fixture rate decision').classList.contains('on'));
    assert.doesNotMatch(box(), /· USD —/, 'no dollar period is running or coming');
    assert.match(box(), /^Next · GBP — Fixture output figure/);

    /* The calendar source stops answering. The cloud passes on the schedule it read last, the card says when that was
       read and that the source has been silent since, and the stand-aside period of the next release is still shown. */
    const calendarReads = () => app.requests.filter((r) => r.path === '/api/news/calendar');
    const settled = async () => { await app.waitFor(() => calendarReads().every((r) => r.status !== null), 'no calendar read under way'); await new Promise((r) => setTimeout(r, 30)); };
    await settled();
    /* First a read that succeeds, 82 minutes after the start: the open view asks by itself, and the cloud's half hour is over. */
    const reads = calendarReads().length;
    app.advanceClock(31 * 60000);
    const readFrom = Date.now() + 82 * 60000;
    await app.waitFor(() => { app.runIntervals(1000); return calendarReads().length > reads; }, 'the calendar read again while the view stayed open');
    await settled();
    const readUntil = Date.now() + 82 * 60000;
    assert.doesNotMatch(flat(app.doc.getElementById('newsCal')), /has not answered since/);
    /* Then silence for 50 minutes. */
    app.state.news = { feeds: newsFeeds() };
    app.advanceClock(50 * 60000);
    await app.waitFor(() => { app.runIntervals(1000); return /has not answered since/.test(flat(app.doc.getElementById('newsCal'))); }, 'the note about the silent source');
    assert.match(flat(app.doc.getElementById('newsCal')), new RegExp('Source: ForexFactory public weekly calendar · read at (\\w{3} )?(' + eat(readFrom) + '|' + eat(readUntil) + ') EAT \\(the source has not answered since: this is the schedule as it stood then\\) · times are Nairobi time'));
    assert.match(flat(aside('Fixture output figure')), new RegExp('^STAND ASIDE · released · no new trade for another (16|17|18) min, until ' + eat(start + 150 * 60000) + ' EAT$'), 'the period of the last release, from the copy');
    assert.doesNotMatch(flat(app.doc.getElementById('newsCal')), /Calendar unavailable/);
    assert.deepEqual(app.problems, []);
  } finally { await app.close(); }
});

test('the line above the chart: direction with its score, what each timeframe shows, levels for a Buy or Sell only, the measured result and a coming release', async () => {
  const start = Date.now();
  const app = await bootApp({ world: { browserDeriv: 'down', rewriteScan: newsReadings, news: { feeds: newsFeeds(), calendar: calendarRows(start) } } });
  try {
    await app.enter();
    await app.open('trade');
    const select = app.doc.getElementById('chartSymbol');
    const choose = (symbol) => { select.value = symbol; select.dispatchEvent(new app.window.Event('change', { bubbles: true })); };
    const strip = app.doc.getElementById('chartLevels');

    choose('XAU/USD');
    await app.waitFor(() => /Sell \d+%/.test(flat(strip)) && /Stand aside/.test(flat(strip)), 'the gold reading and the coming release on the strip');
    const gold = flat(strip);
    assert.match(gold, /^LIVE SIGNAL LEVELS Sell 71% now: down on 1m and 5m, up on 1h E 4000\.00 · SL 4003\.00 · TP1 3995\.50 · TP2 3992\.00 measured 39\.6% % = how strongly the timeframes agree, not the chance of profit /, gold);
    assert.match(gold, new RegExp('Stand aside · USD Fixture rate decision at (\\w{3} )?' + eat(start + 20 * 60000) + ' EAT · no new trade until ' + eat(start + 50 * 60000) + ' EAT$'));
    assert.equal(strip.querySelector('[data-chart-measured]').getAttribute('title'), GOLD_MEASURED_CLOSE);
    assert.match(strip.querySelector('[data-chart-trend]').getAttribute('title'), /it does not say that the direction will continue/);
    assert.equal(strip.querySelector('[data-chart-event]').dataset.chartEvent, 'aside');

    /* A Wait that leans down: the direction it leans, no entry, stop or target. */
    choose('EUR/USD');
    await app.waitFor(() => /Wait · leans down/.test(flat(strip)), 'the euro reading on the strip');
    const euro = flat(strip);
    assert.match(euro, /^LIVE SIGNAL LEVELS Wait · leans down now: down on 1m and 5m, no clear direction on 1h no entry, stop or target: they come only with a Buy or Sell reading % = how strongly/, euro);
    assert.doesNotMatch(euro, /\bSL\b|TP1|unconfirmed|1\.0992|measured/, 'the placeholder levels of a Wait are not shown');
    assert.match(euro, /Stand aside · USD Fixture rate decision/, 'EUR/USD is a dollar market as well');

    assert.equal(app.requests.filter((r) => r.path === '/api/news/calendar').length, 1, 'the calendar is read once for the line above the chart, not at every change of market');

    /* Once the period is over the note is gone, without a price tick. */
    app.advanceClock(51 * 60000);
    app.runIntervals(1000);
    await app.waitFor(() => !/Stand aside/.test(flat(strip)), 'the strip after the period');
    assert.doesNotMatch(flat(strip), /Fixture rate decision/);
    /* A chart that stays open reads the calendar again by itself: a release added since then appears without a change of market. */
    await app.waitFor(() => app.requests.filter((r) => r.path === '/api/news/calendar' && r.status === 200).length === 2, 'the calendar read again while the chart stays open');
    await new Promise((r) => setTimeout(r, 30)); /* the page takes the answer in */
    app.state.news = { feeds: newsFeeds(), calendar: [{ title: 'Fixture added release', country: 'USD', impact: 'High', date: new Date(start + 150 * 60000).toISOString() }] };
    app.advanceClock(31 * 60000);
    /* The page's one-second round, again and again as in a browser: it reads the calendar when that is due and redraws the line. */
    await app.waitFor(() => { app.runIntervals(1000); return /Fixture added release/.test(flat(strip)); }, 'the release that was added to the calendar');
    assert.match(flat(strip), new RegExp('High-impact release (\\w{3} )?' + eat(start + 150 * 60000) + ' EAT · USD Fixture added release · no new trade from ' + eat(start + 120 * 60000) + ' EAT$'));

    /* In the Market Scanner no levels are shown either: the euro reading is a Wait, and by now (82 min later) its candles are old,
       so the row says STALE and the setup preview says why there is none. Keep the provider fixture old too: otherwise a refresh
       would generate new candles at the shifted clock and could not test withdrawal of the old reading. */
    app.state.candleAgeSec = 4 * 3600;
    await app.open('markets');
    await app.waitFor(() => /Wait · ▼ leans down/.test(flat(app.doc.querySelector('#mktBody td[data-msig="EUR/USD"] .badge') || { textContent: '' })), 'the euro Wait (leaning down) in the scanner');
    app.doc.querySelector('#mktBody [data-view-analysis="EUR/USD"]').click();
    await app.waitFor(() => app.doc.querySelector('#msxPanel[data-symbol="EUR/USD"] #msxPreview'), 'the euro intelligence panel');
    const preview = app.doc.querySelector('#msxPreview');
    const statusText = () => flat(app.doc.querySelector('#mktBody td[data-msig="EUR/USD"]').closest('tr').querySelector('[data-mstatus]') || app.doc.querySelector('#mktBody td[data-msig="EUR/USD"]').closest('tr'));
    await app.waitFor(() => /STALE/.test(statusText()), 'the euro candle analysis after its fixtures became stale');
    assert.ok(preview.querySelector('[data-preview="blocked"]'), flat(preview));
    assert.match(statusText(), /STALE/);
    assert.match(flat(preview), /Data is stale — no setup preview is shown for old candles\./);
    assert.doesNotMatch(flat(preview), /Stop loss|TP1|unconfirmed|1\.0992|≈/, 'the placeholder levels of a Wait are not shown');
    assert.deepEqual(app.problems, []);
  } finally { await app.close(); }
});

test('the line above the chart says when the calendar could not be read, instead of showing no release', async () => {
  const app = await bootApp({ world: { browserDeriv: 'down', rewriteScan: newsReadings } });
  try {
    await app.enter();
    await app.open('trade');
    const select = app.doc.getElementById('chartSymbol');
    select.value = 'XAU/USD';
    select.dispatchEvent(new app.window.Event('change', { bubbles: true }));
    const strip = app.doc.getElementById('chartLevels');
    await app.waitFor(() => /calendar not available/.test(flat(strip)), 'the note about the calendar');
    assert.ok(flat(strip).endsWith('calendar not available: scheduled releases unknown'), flat(strip));
    assert.equal(strip.querySelector('[data-chart-event]').dataset.chartEvent, 'unknown');
    await app.open('news');
    await app.waitFor(() => /Calendar unavailable/.test(flat(app.doc.getElementById('newsCal'))) && /Headline feed unavailable/.test(flat(app.doc.getElementById('newsFeed'))), 'both cards say what failed');
    assert.match(flat(app.doc.getElementById('newsCal')), /No events are assumed\..*Scheduled releases are unknown until the calendar loads: nothing here says there are none\.$/);
    assert.match(flat(app.doc.getElementById('newsFeed')), /No headline source could be read from the cloud right now \(FXStreet: unreachable; Investing\.com: unreachable; CNBC: unreachable\)\. No substitute headlines are shown\./);

    /* The source answers again. Nothing is pressed: the open view tries again, here two minutes later, and shows the calendar. */
    const back = Date.now() + 121000;
    app.state.news = { calendar: [{ title: 'Fixture rate decision', country: 'USD', impact: 'High', date: new Date(back + 20 * 60000).toISOString() }] };
    app.advanceClock(121000);
    app.runIntervals(1000);
    await app.waitFor(() => calendarRow(app, 'Fixture rate decision'), 'the calendar after the source came back');
    assert.doesNotMatch(flat(app.doc.getElementById('newsCal')), /Calendar unavailable/);
    await app.open('trade');
    app.runIntervals(1000);
    await app.waitFor(() => /Stand aside · USD Fixture rate decision/.test(flat(strip)), 'the release on the strip after the source came back');
    assert.doesNotMatch(flat(strip), /calendar not available/);
    assert.deepEqual(app.problems, []);
  } finally { await app.close(); }
});

test('the PC app keeps its keyword chip and its order button where its server sends them, beside the markets a headline names', async () => {
  const pcApi = (path, body) => {
    if (path === '/api/news/feed') return { status: 200, body: { note: 'Direction chips are a keyword heuristic — not AI, not advice.', items: [
      { title: 'Fixture: euro headline', link: 'https://example.test/euro', source: 'Test wire', t: Date.now(), bias: { ccy: 'EUR', tone: 'up', pair: 'EUR/USD', dir: 'BUY', engine: 'heuristic' } },
      { title: 'Fixture: plain headline', link: 'javascript:alert(1)', source: 'Test wire', bias: null }
    ] } };
    if (path === '/api/news/calendar') return { status: 200, body: { day: pcDay, source: 'test calendar', events: [{ time_utc: new Date(pcRelease).toISOString().slice(11, 16), country: 'USD', event: 'Fixture PC release', impact: 'High', forecast: '', previous: '' }] } };
    return liveScanApi(path, body);
  };
  /* The PC server sends the entries of the UTC day with a clock time and no moment: a release 40 minutes ahead, or 20 minutes ago
     when that would be tomorrow. Tomorrow on either calendar: the server's day ends at 24:00 UTC, the page's (Nairobi) at 21:00 UTC,
     and a release after the page's midnight is not under "upcoming today". (Until 13 November 2026 only the UTC day was looked at,
     and this test failed when run between 20:20 and 21:00 UTC.) */
  const started = Date.now();
  const dayUtc = (ms) => new Date(ms).toISOString().slice(0, 10), dayNairobi = (ms) => dayUtc(ms + 3 * 3600000);
  const pcDay = dayUtc(started);
  const ahead = started + 40 * 60000;
  const pcRelease = Math.floor((dayUtc(ahead) === pcDay && dayNairobi(ahead) === dayNairobi(started) ? ahead : started - 20 * 60000) / 60000) * 60000;
  const app = await bootApp({ origin: PC_ORIGIN, pcApi });
  try {
    await app.enter();
    await app.open('news');
    await app.waitFor(() => feedRow(app, 'euro headline'), 'the headlines of the PC server');
    const euro = feedRow(app, 'euro headline');
    assert.match(flat(euro.cells[0]), /^BUY EUR\/USD · heuristic$/);
    assert.equal(euro.querySelectorAll('.news-exec').length, 1);
    assert.match(flat(euro.querySelector('.news-concern')), /^Concerns Euro → EUR\/USD /);
    const plain = feedRow(app, 'plain headline');
    assert.equal(plain.querySelectorAll('.news-exec').length, 0);
    for (const link of plain.querySelectorAll('a[target="_blank"]')) assert.equal(link.getAttribute('href'), '#', 'an address that is not a web address is not made a link');
    assert.match(flat(app.doc.getElementById('newsFeed')), /then goes STALE and Execute stands down/);
    assert.equal(app.doc.getElementById('newsSources'), null, 'the PC server names its source on each headline only');
    /* The calendar of the PC server, in its own shape, gives the same stand-aside period: in the News view and on the Gold page. */
    const period = eat(pcRelease - 30 * 60000) + '–' + eat(pcRelease + 30 * 60000) + ' EAT';
    await app.waitFor(() => calendarRow(app, 'Fixture PC release'), 'the release of the PC calendar');
    const pcAside = flat(calendarDetail(app, 'Fixture PC release').querySelector('.news-aside'));
    if (pcRelease > started) assert.equal(pcAside, 'No new trade ' + period + ' (30 min before to 30 min after)');
    else assert.match(pcAside, new RegExp('^STAND ASIDE · released · no new trade for another \\d+ min, until ' + eat(pcRelease + 30 * 60000) + ' EAT$'));
    assert.doesNotMatch(flat(app.doc.getElementById('newsCal')), /read at/, 'the PC server does not say when it read its source, and no time is made up');
    await app.open('gold');
    await app.waitFor(() => app.doc.querySelector('#goldEvents [data-gold-aside-span]'), 'the release on the Gold page of the PC app');
    assert.equal(flat(app.doc.querySelector('#goldEvents [data-gold-aside-span]')), 'no new trade ' + period);
    assert.equal(app.doc.querySelectorAll('#goldEvents tbody tr').length, 1);
    assert.equal(app.requests.filter((r) => r.path === '/api/news/calendar').length, 1, 'one calendar for the page on the PC as well');
    assert.deepEqual(app.problems, []);
  } finally { await app.close(); }
});

test('Gold page on the cloud: the dollar releases with their stand-aside period, the note under the signal, and an alert before a release that says to stand aside', async () => {
  const start = Date.now();
  /* On a whole minute, as a calendar lists its releases: 50 to 51 minutes ahead. */
  const release = Math.floor(start / 60000) * 60000 + 51 * 60000;
  const app = await bootApp({ world: { cloudDeriv: 'down', ticks: true, candleRows: directionalMarket(), news: { feeds: newsFeeds(), calendar: [
    { title: 'Fixture output figure', country: 'GBP', impact: 'High', date: new Date(start + 10 * 60000).toISOString() },
    { title: 'Fixture rate decision', country: 'USD', impact: 'High', date: new Date(release).toISOString() },
    { title: 'Fixture stock report', country: 'USD', impact: 'Medium', date: new Date(release + 150 * 60000).toISOString() },
    /* Within the next 24 hours, and (unless the test starts in the first minutes of a UTC day) on the next UTC day. */
    { title: 'Fixture later figure', country: 'USD', impact: 'High', date: new Date(release + 23 * 3600000).toISOString() },
    { title: 'Fixture far figure', country: 'USD', impact: 'High', date: new Date(release + 26 * 3600000).toISOString() }
  ] } } });
  try {
    const clock = pageClock(app);
    const doc = app.doc;
    const text = (id) => doc.getElementById(id).textContent;
    const eventRow = (name) => [...doc.querySelectorAll('#goldEvents tbody tr')].find((tr) => tr.textContent.includes(name));
    const aside = () => flat(doc.getElementById('goldAside'));
    const alerts = () => [...doc.querySelectorAll('#toasts .toast')].filter((toast) => toast.querySelector('b').textContent === 'Gold news alert').map((toast) => toast.querySelector('span').textContent);
    const tickNow = () => {
      const stream = app.sockets.find((entry) => entry.sent.some((message) => message.style === 'ticks'));
      stream.socket.onmessage({ data: JSON.stringify({ msg_type: 'tick', tick: { symbol: 'frxXAUUSD', quote: GOLD_TICK, epoch: Math.floor(clock.now()) } }) });
    };
    const utc = (ms) => new Date(ms).toISOString().slice(11, 16);
    const period = eat(release - 30 * 60000) + '–' + eat(release + 30 * 60000) + ' EAT';
    /* A moment as the page writes it: the Nairobi clock, with the weekday when that is not today's Nairobi day. */
    const nairobiDay = (ms) => new Date(ms + 3 * 3600000).toISOString().slice(0, 10);
    const stamp = (ms) => (nairobiDay(ms) === nairobiDay(start) ? '' : ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(ms + 3 * 3600000).getUTCDay()] + ' ') + eat(ms) + ' EAT';

    await app.enter();
    await app.waitFor(() => app.sockets.some((entry) => entry.sent.some((message) => message.ticks_history === 'frxXAUUSD')), 'the gold price subscription');
    await new Promise((r) => setTimeout(r, 60));
    await app.open('gold');
    await app.waitFor(() => eventRow('Fixture rate decision') && text('goldFeedStatus').startsWith('LIVE ANALYSIS'), 'the dollar releases and the first gold analysis');

    /* The table: dollar releases only, both clocks, and the stand-aside period of a high-impact one. */
    const row = eventRow('Fixture rate decision');
    assert.equal(flat(row.cells[0]), utc(release) + ' UTC · ' + stamp(release));
    assert.equal(flat(row.cells[1]), 'High');
    assert.equal(flat(row.cells[2].querySelector('[data-gold-aside-span]')), 'no new trade ' + period);
    assert.equal(row.cells[2].firstChild.textContent, 'Fixture rate decision');
    assert.equal(flat(eventRow('Fixture stock report').cells[2]), 'Fixture stock report', 'a medium-impact release has no stand-aside period');
    assert.equal(eventRow('Fixture output figure'), undefined, 'a release of another currency is not a gold release');
    const later = eventRow('Fixture later figure');
    assert.ok(later, 'a release within the next 24 hours is listed, whichever UTC day it is on');
    assert.equal(flat(later.cells[0]), utc(release + 23 * 3600000) + ' UTC · ' + stamp(release + 23 * 3600000), 'with its weekday when it is not today in Nairobi');
    assert.equal(eventRow('Fixture far figure'), undefined, 'more than 24 hours ahead is not listed');
    assert.equal(doc.querySelectorAll('#goldEvents tbody tr').length, 3);
    assert.equal(app.requests.filter((r) => r.path === '/api/news/calendar').length, 1, 'one calendar for the page');

    /* Under the signal: the release that is coming, while the reading itself stays shown. */
    assert.ok(['BUY', 'SELL'].includes(text('goldSignal')));
    assert.equal(aside(), 'High-impact release ' + stamp(release) + ' · USD Fixture rate decision · no new trade from ' + eat(release - 30 * 60000) + ' EAT');
    assert.equal(doc.querySelector('#goldAside [data-chart-event]').dataset.chartEvent, 'ahead');
    assert.deepEqual(alerts(), [], 'no alert 50 minutes before');

    /* The Refresh button reads the calendar again; the monitor's own round every five minutes uses the copy the page has, for ten minutes. */
    const answered = (path) => app.requests.filter((r) => r.path === path && r.status !== null).length;
    app.click(doc.getElementById('goldNewsRefresh'));
    await app.waitFor(() => answered('/api/news/calendar') === 2 && answered('/api/news/feed') === 2, 'the calendar read again on request');
    await new Promise((r) => setTimeout(r, 30));
    clock.advance(6 * 60);
    tickNow();
    app.runIntervals(10000);
    await app.waitFor(() => answered('/api/news/feed') === 3, 'the regular round of the monitor');
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(answered('/api/news/calendar'), 2, 'the copy read six minutes ago is used');
    assert.ok(eventRow('Fixture rate decision'), 'and the table is drawn from it');

    /* A quarter of an hour before the release: the period is running, and the alert says so before anything else. */
    clock.advance((release - 14.5 * 60000) / 1000 - clock.now());
    tickNow();
    app.runIntervals(10000);
    await app.waitFor(() => alerts().length === 1, 'the alert 15 minutes before');
    assert.match(aside(), new RegExp('^Stand aside · USD Fixture rate decision at (\\w{3} )?' + eat(release) + ' EAT · no new trade until ' + eat(release + 30 * 60000) + ' EAT$'));
    assert.equal(doc.querySelector('#goldAside [data-chart-event]').dataset.chartEvent, 'aside');
    const head = (minutes) => 'USD high-impact event in about ' + minutes + ' minutes: Fixture rate decision (' + utc(release) + ' UTC / ' + eat(release) + ' EAT). Stand aside: no new Gold trade ' + period + ' (30 min before to 30 min after). Expect possible volatility; check the live quote and spread.';
    const first = alerts()[0];
    assert.ok(first.startsWith(head(15) + '\nGold reading now, for information only (the stand-aside period applies to it):\n🟡 Gold/USD technical signal · '), first);
    assert.doesNotMatch(first, /Current Gold signal/);

    /* The same check a few seconds later does not repeat the alert; five minutes before there is the second one. */
    app.runIntervals(10000);
    assert.equal(alerts().length, 1);
    clock.advance((release - 4.5 * 60000) / 1000 - clock.now());
    tickNow();
    app.runIntervals(10000);
    await app.waitFor(() => alerts().length === 2, 'the alert 5 minutes before');
    assert.ok(alerts().some((body) => body.startsWith(head(5))), alerts().join('\n---\n'));

    /* Half an hour after the release the note is gone. */
    clock.advance((release + 30.5 * 60000) / 1000 - clock.now());
    tickNow();
    app.runIntervals(10000);
    await app.waitFor(() => aside() === '', 'the note after the period');
    assert.deepEqual(app.problems, []);
  } finally { await app.close(); }
});

test('Gold page: a calendar that cannot be read is said under the signal and in the table, and no alert is made from it', async () => {
  const app = await bootApp({ world: { cloudDeriv: 'down', ticks: true, candleRows: directionalMarket() } });
  try {
    const doc = app.doc;
    await app.enter();
    await app.waitFor(() => app.sockets.some((entry) => entry.sent.some((message) => message.ticks_history === 'frxXAUUSD')), 'the gold price subscription');
    await new Promise((r) => setTimeout(r, 60));
    await app.open('gold');
    await app.waitFor(() => /USD calendar unavailable/.test(flat(doc.getElementById('goldEvents'))) && flat(doc.getElementById('goldAside')) !== '', 'the missing calendar on the Gold page');
    assert.match(flat(doc.getElementById('goldEvents')), /No upcoming-event claim is being made\.$/);
    assert.equal(flat(doc.getElementById('goldAside')), 'calendar not available: scheduled releases unknown');
    assert.match(flat(doc.getElementById('goldHeadlines')), /^Headline feed unavailable/);
    assert.equal([...doc.querySelectorAll('#toasts .toast b')].filter((el) => el.textContent === 'Gold news alert').length, 0);
    assert.deepEqual(app.problems, []);
  } finally { await app.close(); }
});

/* ---------------------------------------------------------------- the PC app and the website show the same reading */

/* Reported on 13 Nov 2026 with two screenshots of the same minute: the PC app (Exness not connected) and the
   website showed different scores and levels for the same markets, and the PC's Gold page said "Last analysis",
   "once per minute", where the website said "Reading of the 14:35 candle close". Two causes: the PC served an
   older build of the page (tests/platform/pc-page.test.mjs), and the PC's own server made its reading from the
   forming candles. In these tests the page talks to the real server/app.js, which reads the same candles as the
   rest of `world`. */

test('PC app, its own server: the Gold monitor shows one reading per finished 5-minute candle, the one the rule gives at that close', async () => {
  const market = directionalMarket();
  const app = await bootApp({ origin: PC_ORIGIN, pcServer: true, world: { ticks: true, candleRows: market } });
  try {
    const clock = pageClock(app);
    const doc = app.doc;
    const text = (id) => doc.getElementById(id).textContent;
    const levelsShown = () => ({ signal: text('goldSignal'), entry: text('goldEntry'), stop: text('goldSL'), target: text('goldTP1'), measured: text('goldMeasured') });
    const closeShown = () => (/^Reading of the (\d\d:\d\d) candle close /.exec(text('goldSignalUpdated')) || [])[1];
    const tickNow = () => {
      const stream = app.sockets.find((entry) => entry.sent.some((message) => message.style === 'ticks'));
      stream.socket.onmessage({ data: JSON.stringify({ msg_type: 'tick', tick: { symbol: 'frxXAUUSD', quote: GOLD_TICK, epoch: Math.floor(clock.now()) } }) });
    };
    const look = async () => {
      const before = text('goldSignalUpdated');
      tickNow();
      app.click(doc.getElementById('goldAnalyzeBtn'));
      await app.waitFor(() => text('goldSignalUpdated') !== before && text('goldFeedStatus').startsWith('LIVE ANALYSIS'), 'the gold analysis');
      return levelsShown();
    };
    /* What the rule reads from the finished candles of this market at the page's time: the reading the website shows. */
    const ruleNow = () => {
      const sets = Object.fromEntries([['m1', 60, 120], ['m5', 300, 120], ['h1', 3600, 120], ['m15', GATE_CONTEXT_SEC, GATE_CONTEXT_CANDLES]].map(([key, granularity, count]) => [key,
        market('frxXAUUSD', granularity, count, Math.floor(clock.now())).map((row) => ({ time: row.epoch, open: row.open, high: row.high, low: row.low, close: row.close }))]));
      return localDecision(runDeterministicAnalysis('XAU/USD', closedCandleSets(sets).sets));
    };
    const shown = (value) => Number(String(value).replace(/,/g, ''));

    await app.enter();
    await app.waitFor(() => app.sockets.some((entry) => entry.sent.some((message) => message.ticks_history === 'frxXAUUSD')), 'the gold price subscription');
    await new Promise((r) => setTimeout(r, 60));
    const close = clock.settle();
    /* settle() may have moved the clock by up to 140 seconds, and the monitor analyses only with a gold price under
       two minutes old: without a new tick this test failed when it began 180 to 200 seconds after a 5-minute close. */
    tickNow();
    await app.open('gold');
    await app.waitFor(() => text('goldFeedStatus').startsWith('LIVE ANALYSIS'), 'the first gold analysis');

    /* The PC's own wording for where the reading comes from; the reading itself is made by the PC's server. */
    assert.equal(text('goldFeedStatus'), 'LIVE ANALYSIS \u00b7 Deriv public candles \u00b7 labelled fallback (reason: Exness MT5 bridge is not connected)');
    assert.ok(app.requests.some((r) => r.path === '/api/signals/analyze' && r.status === 200), 'answered by the PC server');
    assert.ok(derivSockets(app).every((entry) => entry.sent.every((message) => message.style === 'ticks')), 'the browser opened no candle connection of its own');

    const first = levelsShown();
    assert.ok(first.signal === 'BUY' || first.signal === 'SELL', 'the page reads the chosen market as a direction, as the rule did when asked');
    /* The lines the website shows, word for word. */
    assert.equal(closeShown(), hhmm(close));
    assert.match(text('goldSignalUpdated'), /^Reading of the \d\d:\d\d candle close \u00b7 checked .* \u00b7 the next reading comes with the next 5-minute close; no fixed expiry\.$/);
    assert.match(text('goldAnalysisNoticeText'), /^Verified source: Deriv public candles \u00b7 labelled fallback \(reason: Exness MT5 bridge is not connected\)\. Last successful check \d+s ago\. Auto-refresh next check in \d+s \(a reading changes only when a 5-minute candle closes\)\.$/);
    assert.equal(first.measured, GOLD_MEASURED_CLOSE);
    /* ...and the figures of the rule at that close. */
    const rule = ruleNow();
    assert.equal(first.signal, rule.signal);
    assert.ok(Math.abs(shown(first.entry) - rule.entry) < 0.006, `entry ${first.entry} against ${rule.entry}`);
    assert.ok(Math.abs(shown(first.stop) - rule.stop_loss) < 0.006, `stop ${first.stop} against ${rule.stop_loss}`);
    assert.ok(Math.abs(shown(first.target) - rule.tp1) < 0.006, `target ${first.target} against ${rule.tp1}`);

    /* A minute later, inside the same 5-minute candle: the same reading in every figure. */
    clock.advance(61);
    assert.deepEqual(await look(), first);
    assert.equal(closeShown(), hhmm(close));

    /* After the next close: the next reading, at another price. */
    clock.advance(close + 320 - clock.now());
    const next = await look();
    assert.equal(closeShown(), hhmm(close + 300));
    assert.notEqual(next.entry, first.entry);
    assert.ok(Math.abs(shown(next.entry) - ruleNow().entry) < 0.006);
    assert.deepEqual(app.problems, []);
  } finally { await app.close(); }
});

test('PC app, its own server: every row of the Markets table says which 5-minute close it was read at', async () => {
  const app = await bootApp({ origin: PC_ORIGIN, pcServer: true, world: { ticks: true, candleRows: directionalMarket() } });
  try {
    await app.openMarkets();
    const PC_SOURCE = 'Deriv public candles \u00b7 fallback (Exness unavailable: Exness bridge is not connected in this tab.)';
    for (const symbol of SCANNER_DERIV) {
      const row = app.row(symbol);
      assert.match(row.badge, /^(Buy|Sell)/, `${symbol}: the chosen market reads as a direction`);
      assert.equal(row.source, 'source: ' + PC_SOURCE, symbol);
    }
    assert.deepEqual(app.problems, []);
  } finally { await app.close(); }
});

test('PC app: a reading the PC server made from before a pause is not shown; the row says the market has just resumed', async () => {
  const candleTime = nowSec();
  const pcApi = (path, body) => {
    if (path === '/api/health') return { status: 200, body: { ok: true } };
    if (path === '/api/signals/scan') {
      return { status: 200, body: { results: body.symbols.map((symbol) => ({ ...LIVE_BUY, symbol, latest_candle_time: candleTime, candle_close: Math.floor(candleTime / 300) * 300 - 2400, candle_current: symbol !== 'EUR/USD' })) } };
    }
    return null;
  };
  const app = await bootApp({ origin: PC_ORIGIN, pcApi });
  try {
    await app.openMarkets();
    /* The row the website shows for the same state (src/hostedscan.js, resumedReading). */
    const eur = app.row('EUR/USD');
    assert.equal(eur.badge, 'Stale data');
    assert.equal(eur.title, 'EUR/USD has just resumed after a pause: no 5-minute candle has closed since, so a reading would describe the market before the pause. The first reading comes with the next 5-minute close.');
    assert.equal(eur.source, 'source: Deriv public candles \u00b7 resumed, waiting for a finished candle');
    assert.equal(eur.levels, false, 'no entry, stop or target from before the pause');
    assert.equal(eur.hasRetry, false, 'a retry cannot help before the next close');
    assert.match(app.row('GBP/USD').badge, /^Buy/, 'a market that ran through keeps its reading');
    assert.deepEqual(app.problems, []);
  } finally { await app.close(); }
});

/* The order ticket of the PC app fills its stop and targets from a reading. What it must never take them from is
   a reading made before a pause: the entry of such a reading is not the price now. */
const RESUMED_DETAIL = (symbol) => symbol + ' has just resumed after a pause: no 5-minute candle has closed since, so a reading would describe the market before the pause. The first reading comes with the next 5-minute close.';
const ticketOf = (app) => {
  const doc = app.doc, select = doc.getElementById('chartSymbol');
  return {
    note: doc.getElementById('levelsNote'),
    /* the line above the chart, without the calendar note that follows the reading */
    strip: () => doc.getElementById('chartLevels').firstElementChild.textContent,
    /* choosing the symbol that is already on the chart asks for its reading again */
    choose: (symbol) => { select.value = symbol; select.dispatchEvent(new app.window.Event('change', { bubbles: true })); },
    levels: () => ['orderSL', 'orderTP', 'orderTP2'].map((id) => doc.getElementById(id).value),
    type: (id, value) => { const field = doc.getElementById(id); field.value = value; field.dispatchEvent(new app.window.Event('input', { bubbles: true })); }
  };
};

test('PC app, order ticket: a reading from before a pause fills nothing, also when the server only marks it; levels filled in earlier are withdrawn, typed ones stay', async () => {
  const candleTime = nowSec();
  const resumed = new Set(['EUR/USD']);
  /* A server that still hands out the reading from before the pause, marked candle_current:false (as the read-only Worker does). */
  const pcApi = (path, body) => {
    if (path === '/api/health') return { status: 200, body: { ok: true } };
    if (path === '/api/signals/scan') {
      return { status: 200, body: { results: body.symbols.map((symbol) => ({ ...LIVE_BUY, symbol, latest_candle_time: candleTime, candle_close: Math.floor(candleTime / 300) * 300 - (resumed.has(symbol) ? 2400 : 0), candle_current: !resumed.has(symbol) })) } };
    }
    return null;
  };
  const app = await bootApp({ origin: PC_ORIGIN, pcApi });
  try {
    await app.enter();
    await app.open('trade');
    const ticket = ticketOf(app);
    const filled = [LIVE_BUY.stop_loss, LIVE_BUY.tp1, LIVE_BUY.tp2].map((level) => level.toFixed(5));

    /* A market that runs: its stop and targets go onto the ticket. */
    ticket.choose('GBP/USD');
    await app.waitFor(() => /^Levels from live analysis/.test(ticket.note.textContent), 'levels for a market that runs');
    assert.deepEqual(ticket.levels(), filled);

    /* A market that has just resumed: the answer holds a BUY with levels; none of it reaches the ticket or the chart. */
    ticket.choose('EUR/USD');
    await app.waitFor(() => ticket.note.textContent === RESUMED_DETAIL('EUR/USD'), 'the ticket note for a market that has just resumed');
    assert.deepEqual(ticket.levels(), ['', '', '']);
    assert.equal(ticket.strip(), RESUMED_DETAIL('EUR/USD'));

    /* A market pauses and resumes while its levels are on the ticket: asked again, they are withdrawn. */
    ticket.choose('GBP/USD');
    await app.waitFor(() => /^Levels from live analysis/.test(ticket.note.textContent), 'levels for GBP/USD again');
    assert.deepEqual(ticket.levels(), filled);
    resumed.add('GBP/USD');
    ticket.choose('GBP/USD');
    await app.waitFor(() => ticket.note.textContent === RESUMED_DETAIL('GBP/USD'), 'the ticket note once GBP/USD has resumed');
    assert.deepEqual(ticket.levels(), ['', '', ''], 'the levels of the reading before the pause are gone');
    assert.equal(ticket.strip(), RESUMED_DETAIL('GBP/USD'));

    /* A stop the trader typed is his own: it stays. */
    ticket.type('orderSL', '1.23456');
    ticket.choose('GBP/USD');
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(ticket.note.textContent, RESUMED_DETAIL('GBP/USD'));
    assert.deepEqual(ticket.levels(), ['1.23456', '', '']);
    assert.deepEqual(app.problems, []);
  } finally { await app.close(); }
});

test('PC app, its own server: a chart chosen right after a pause gets no reading and no levels; the first 5-minute close of the new session brings both', async () => {
  const market = directionalMarket();
  /* Set once the page clock is settled: no GBP/USD price between `from` and `to`. A feed has a candle only for a period with a price in it. */
  let pause = null;
  const candleRows = (code, granularity, count, now) => market(code, granularity, count, now).filter((row) => !pause || code !== 'frxGBPUSD' || granularity === GATE_CONTEXT_SEC || row.epoch < pause.from || row.epoch + granularity > pause.to);
  const app = await bootApp({ origin: PC_ORIGIN, pcServer: true, world: { ticks: true, candleRows } });
  try {
    const clock = pageClock(app);
    await app.enter();
    await app.open('trade');
    const ticket = ticketOf(app);
    const close = clock.settle();
    /* GBP/USD gave its first price two seconds ago, after half an hour without one. */
    pause = { from: clock.now() - 1800, to: clock.now() - 2 };

    ticket.choose('GBP/USD');
    await app.waitFor(() => ticket.note.textContent === RESUMED_DETAIL('GBP/USD'), 'the ticket note for a market that has just resumed');
    assert.deepEqual(ticket.levels(), ['', '', ''], 'no stop and no target from before the pause');
    assert.equal(ticket.strip(), RESUMED_DETAIL('GBP/USD'));
    /* The Markets table shows the website's row for it; a market without a pause keeps its reading. */
    await app.openMarkets();
    const row = app.row('GBP/USD');
    assert.equal(row.badge, 'Stale data');
    assert.equal(row.title, RESUMED_DETAIL('GBP/USD'));
    assert.equal(row.source, 'source: Deriv public candles \u00b7 resumed, waiting for a finished candle');
    assert.equal(row.levels, false);
    assert.match(app.row('EUR/USD').badge, /^(Buy|Sell)/);

    /* Twenty seconds after the next 5-minute close: the candle that began with the new session has finished. */
    clock.advance(close + 320 - clock.now());
    await app.open('trade');
    ticket.choose('EUR/USD');
    ticket.choose('GBP/USD');
    await app.waitFor(() => /^Levels from live analysis/.test(ticket.note.textContent), 'levels from the first reading of the new session');
    for (const level of ticket.levels()) assert.ok(Number(level) > 0, 'a stop and two targets: ' + ticket.levels().join(' / '));
    assert.equal(ticket.strip(), 'LIVE SIGNAL LEVELS');
    assert.deepEqual(app.problems, []);
  } finally { await app.close(); }
});

/* `candle_current: false` alone does not say why. With a close the market has just resumed after a pause; without
   one (candle_close 0) the history holds no finished 5-minute candle, which is missing history and not a pause. */
const NO_CANDLES_NOTE = (symbol) => 'No confirmed setup for ' + symbol + ' yet (feed error). Volatility for a risk template is unavailable right now \u2014 enter SL/TP yourself.';

test('PC app, its own server: a history without a finished 5-minute candle is not called a pause; the row and the ticket show the WAIT with its own reason', async () => {
  /* USD/JPY: one candle per timeframe, the one that is forming. Every other market has its whole history. */
  const market = directionalMarket();
  const candleRows = (code, granularity, count, now) => { const rows = market(code, granularity, count, now); return code === 'frxUSDJPY' ? rows.slice(-1) : rows; };
  const app = await bootApp({ origin: PC_ORIGIN, pcServer: true, world: { ticks: true, candleRows } });
  try {
    await app.openMarkets();
    const row = app.row('USD/JPY');
    assert.equal(row.badge, 'Wait \u00b7 feed error');
    assert.equal(row.title, 'Wait [FEED_ERROR] (some timeframes lack data \u2014 not confirmable) \u2014 No timeframe returned usable candles just now.');
    assert.equal(row.source, 'source: Deriv public candles \u00b7 fallback (Exness unavailable: Exness bridge is not connected in this tab.)');
    assert.equal(row.levels, false);
    assert.match(app.row('EUR/USD').badge, /^(Buy|Sell)/, 'a market with its history keeps its reading');

    await app.open('trade');
    const ticket = ticketOf(app);
    ticket.choose('USD/JPY');
    await app.waitFor(() => ticket.note.textContent === NO_CANDLES_NOTE('USD/JPY'), 'the ticket note for a market without candles');
    assert.deepEqual(ticket.levels(), ['', '', '']);
    assert.doesNotMatch(app.doc.getElementById('chartLevels').textContent, /resumed/);

    /* The read-only Signal Analyzer: no fabricated USD/JPY candles, and it never speaks of a pause. */
    await app.open('signals');
    const sa = (key) => app.doc.querySelector(`[data-sa="${key}"]`);
    sa('symbol').value = 'USD/JPY';
    sa('symbol').dispatchEvent(new app.window.Event('change', { bubbles: true }));
    await app.waitFor(() => sa('chartSymbol').textContent === 'USD/JPY' && sa('cardStatus').textContent === 'DATA UNAVAILABLE', 'the Signal Analyzer for a market without candles');
    assert.equal(sa('chart').querySelectorAll('[data-candle]').length, 0, 'no candles are invented');
    assert.equal(sa('cardConfidence').textContent, 'Unavailable');
    assert.doesNotMatch(sa('chartMsg').textContent, /resumed/);
    assert.deepEqual(app.problems, []);
  } finally { await app.close(); }
});

test('PC app: an answer marked as not current that names no close is never called a pause: a WAIT is shown as it is, a direction is withheld', async () => {
  const candleTime = nowSec();
  const UNCONFIRMED = 'The reading for AUD/USD is marked as not current and names no 5-minute close, so it cannot be confirmed. No reading is shown.';
  const pcApi = (path, body) => {
    if (path === '/api/health') return { status: 200, body: { ok: true } };
    if (path === '/api/signals/scan') {
      return { status: 200, body: { results: body.symbols.map((symbol) => {
        /* What the PC's server answers for a history without a finished 5-minute candle. */
        if (symbol === 'USD/JPY') return { ...liveWait(symbol), confidence: 15, wait_reason: 'FEED_ERROR', wait_detail: 'No timeframe returned usable candles just now.', data_ok: false, latest_candle_time: candleTime, candle_close: 0, candle_current: false };
        /* What no server of this project sends: a direction with levels, marked as not current, without a close. */
        if (symbol === 'AUD/USD') return { ...LIVE_BUY, symbol, latest_candle_time: candleTime, candle_close: 0, candle_current: false };
        return { ...LIVE_BUY, symbol, latest_candle_time: candleTime, candle_close: Math.floor(candleTime / 300) * 300, candle_current: true };
      }) } };
    }
    return null;
  };
  const app = await bootApp({ origin: PC_ORIGIN, pcApi });
  try {
    await app.openMarkets();
    const jpy = app.row('USD/JPY');
    assert.equal(jpy.badge, 'Wait \u00b7 feed error');
    assert.match(jpy.title, / \u2014 No timeframe returned usable candles just now\.$/);
    const aud = app.row('AUD/USD');
    assert.equal(aud.badge, 'Stale data');
    assert.equal(aud.title, UNCONFIRMED);
    assert.equal(aud.source, 'source: Deriv public candles \u00b7 not confirmed as current');
    assert.equal(aud.levels, false);

    await app.open('trade');
    const ticket = ticketOf(app);
    ticket.choose('USD/JPY');
    await app.waitFor(() => ticket.note.textContent === NO_CANDLES_NOTE('USD/JPY'), 'the ticket note for a WAIT without candles');
    assert.deepEqual(ticket.levels(), ['', '', '']);
    ticket.choose('AUD/USD');
    await app.waitFor(() => ticket.note.textContent === UNCONFIRMED, 'the ticket note for a direction that cannot be confirmed');
    assert.deepEqual(ticket.levels(), ['', '', ''], 'its levels are not on the ticket');
    assert.equal(ticket.strip(), UNCONFIRMED);
    assert.deepEqual(app.problems, []);
  } finally { await app.close(); }
});

test('PC app, its own server: right after a pause the Gold monitor shows no signal; the first one comes when a 5-minute candle of the new session has closed', async () => {
  const market = directionalMarket();
  /* Set once the page clock is settled: no gold price between `from` and `to`. */
  let pause = null;
  const candleRows = (code, granularity, count, now) => market(code, granularity, count, now).filter((row) => !pause || code !== 'frxXAUUSD' || granularity === GATE_CONTEXT_SEC || row.epoch < pause.from || row.epoch + granularity > pause.to);
  const app = await bootApp({ origin: PC_ORIGIN, pcServer: true, world: { ticks: true, candleRows } });
  try {
    const clock = pageClock(app);
    const doc = app.doc;
    const text = (id) => doc.getElementById(id).textContent;
    const tickNow = () => {
      const stream = app.sockets.find((entry) => entry.sent.some((message) => message.style === 'ticks'));
      stream.socket.onmessage({ data: JSON.stringify({ msg_type: 'tick', tick: { symbol: 'frxXAUUSD', quote: GOLD_TICK, epoch: Math.floor(clock.now()) } }) });
    };
    const analyses = () => app.requests.filter((r) => r.path === '/api/signals/analyze');
    await app.enter();
    await app.waitFor(() => app.sockets.some((entry) => entry.sent.some((message) => message.ticks_history === 'frxXAUUSD')), 'the gold price subscription');
    await new Promise((r) => setTimeout(r, 60));
    const close = clock.settle();
    /* Gold gave its first price two seconds ago, after half an hour without one (its daily break lasts an hour). */
    pause = { from: clock.now() - 1800, to: clock.now() - 2 };
    tickNow();
    const asked = analyses().length;
    await app.open('gold');
    app.click(doc.getElementById('goldAnalyzeBtn'));
    await app.waitFor(() => analyses().length > asked && analyses().at(-1).status != null && text('goldSignalBadge') === 'UNAVAILABLE', 'the monitor to withhold the signal');
    /* The PC's server had no reading to give, and said so. */
    assert.equal(analyses().at(-1).status, 409);
    assert.equal(text('goldRationale'), 'Deriv Gold has just resumed after a pause: no 5-minute candle has closed since. The first reading comes with the next 5-minute close. No old signal is being presented as current.');
    assert.equal(text('goldSignal'), '\u2014');
    assert.deepEqual(['goldEntry', 'goldSL', 'goldTP1', 'goldTP2'].map(text), ['\u2014', '\u2014', '\u2014', '\u2014']);
    assert.equal(text('goldMeasured'), '');
    assert.equal([...doc.querySelectorAll('#toasts .toast b')].filter((el) => /^Gold\/USD signal/.test(el.textContent)).length, 0, 'no alert from before the pause');

    /* Twenty seconds after the next 5-minute close: the candle that began with the new session has finished. */
    clock.advance(close + 320 - clock.now());
    tickNow();
    app.click(doc.getElementById('goldAnalyzeBtn'));
    await app.waitFor(() => /^(LIVE ANALYSIS|CHECK DATA) /.test(text('goldFeedStatus')), 'the first reading of the new session');
    assert.equal(analyses().at(-1).status, 200, 'this one is the server\'s reading');
    assert.match(text('goldSignalUpdated'), new RegExp('^Reading of the ' + hhmm(close + 300) + ' candle close '));
    assert.ok(text('goldSignal') === 'BUY' || text('goldSignal') === 'SELL');
    assert.deepEqual(app.problems, []);
  } finally { await app.close(); }
});

test('the same candles at the same moment: the PC app (Exness not connected) and the website show the same Gold reading and the same signal cards', async () => {
  const market = directionalMarket();
  /* The website as it runs live: the Shelricktech cloud cannot reach Deriv, so this browser reads the candles itself. */
  const website = await bootApp({ world: { cloudDeriv: 'down', ticks: true, candleRows: market } });
  /* The PC app: the page from the bridge, its readings from the PC's own server. */
  const pc = await bootApp({ origin: PC_ORIGIN, pcServer: true, world: { ticks: true, candleRows: market } });
  try {
    /* Both pages at one moment, at least 20 seconds after a 5-minute close and 150 before the next. */
    const clocks = new Map([[website, pageClock(website)], [pc, pageClock(pc)]]);
    const into = clocks.get(website).now() % 300;
    const shift = into > 150 ? 320 - into : into < 20 ? 20 - into : 0;
    if (shift) for (const clock of clocks.values()) clock.advance(shift);
    const close = Math.floor(clocks.get(website).now() / 300) * 300;

    const goldOf = async (app) => {
      const text = (id) => app.doc.getElementById(id).textContent;
      await app.enter();
      await app.waitFor(() => app.sockets.some((entry) => entry.sent.some((message) => message.ticks_history === 'frxXAUUSD')), 'the gold price subscription');
      await new Promise((r) => setTimeout(r, 60));
      /* The clock may have been moved by more than two minutes; the monitor analyses only with a gold price younger than that. */
      const stream = app.sockets.find((entry) => entry.sent.some((message) => message.style === 'ticks'));
      stream.socket.onmessage({ data: JSON.stringify({ msg_type: 'tick', tick: { symbol: 'frxXAUUSD', quote: GOLD_TICK, epoch: Math.floor(clocks.get(app).now()) } }) });
      await app.open('gold');
      /* "LIVE ANALYSIS", or "CHECK DATA" for a reading without confirmation: whichever it is, it has to be the same on both. */
      await app.waitFor(() => /^(LIVE ANALYSIS|CHECK DATA) /.test(text('goldFeedStatus')), 'the gold analysis');
      const asRead = /score as read (\d+)%/.exec(text('goldConfidenceNote'));
      return {
        status: text('goldFeedStatus').split(' \u00b7 ')[0],
        signal: text('goldSignal'), badge: text('goldSignalBadge'), entry: text('goldEntry'), stop: text('goldSL'), target1: text('goldTP1'), target2: text('goldTP2'),
        score: asRead ? asRead[1] + '%' : text('goldConfidence'), votes: text('goldVotes'), measured: text('goldMeasured'),
        close: (/^Reading of the (\d\d:\d\d) candle close /.exec(text('goldSignalUpdated')) || [])[1],
        rule: (/\(([^()]*)\)\.$/.exec(text('goldAnalysisNoticeText')) || [])[1]
      };
    };
    const goldOnWebsite = await goldOf(website), goldOnPc = await goldOf(pc);
    assert.ok(goldOnWebsite.signal === 'BUY' || goldOnWebsite.signal === 'SELL', 'the chosen market reads as a direction');
    assert.equal(goldOnWebsite.close, hhmm(close));
    assert.equal(goldOnWebsite.rule, 'a reading changes only when a 5-minute candle closes');
    assert.deepEqual(goldOnPc, goldOnWebsite);

    assert.deepEqual(website.problems, []);
    assert.deepEqual(pc.problems, []);
  } finally { await website.close(); await pc.close(); }
});

/* ---------------------------------------------------------------- Market state: a description on four timeframes */

/* A market that swings. Its price is a function of time (three waves), so a candle keeps its content whenever
   and in whatever number it is asked for, and the four timeframes are views of one market. It never closes
   by itself: a test that needs closed hours names them in `world.closedHours`. */
function swingingMarket({ without = [] } = {}) {
  const anchor = nowSec();
  const priceAt = (base, t) => { const x = (t - anchor) / 60; return base * (1 + 0.004 * Math.sin(x / 190) + 0.0015 * Math.sin(x / 23) + 0.0006 * Math.sin(x / 3.1)); };
  return (code, granularity, count, now) => {
    if (without.includes(granularity)) return [];
    const end = now, base = basePriceFor(code), newest = Math.floor(end / granularity) * granularity;
    return Array.from({ length: count }, (_unused, i) => {
      const start = newest - (count - 1 - i) * granularity, stop = Math.min(start + granularity, end);
      let high = -Infinity, low = Infinity;
      for (let k = 0; k <= 6; k++) { const price = priceAt(base, start + ((stop - start) * k) / 6); if (price > high) high = price; if (price < low) low = price; }
      return { epoch: start, open: priceAt(base, start), high, low, close: priceAt(base, stop) };
    });
  };
}
const STATE_SHOWN = [...STATE_TIMEFRAMES].reverse();
/* What the Market state view shows, card by card. */
function stateView(app) {
  const doc = app.doc;
  const cards = [...doc.querySelectorAll('#msGrid .ms-card')];
  return {
    market: doc.getElementById('msSym').value,
    summary: doc.getElementById('msSummary').textContent,
    feed: doc.getElementById('msFeedText').textContent,
    note: doc.getElementById('msNote').textContent,
    noteWarns: doc.getElementById('msNote').classList.contains('warn'),
    cards: cards.map((card) => ({
      timeframe: card.dataset.msTf, state: card.dataset.msState,
      trend: card.dataset.msTrend || '', structure: card.dataset.msStructure || '', volatility: card.dataset.msVolatility || '',
      asOf: card.querySelector('.ms-asof') ? card.querySelector('.ms-asof').textContent : '',
      rows: [...card.querySelectorAll('.ms-row dt')].map((el) => el.textContent),
      strategy: card.querySelector('.ms-row:nth-child(2) b')?.textContent || '',
      badges: [...card.querySelectorAll('.ms-row .badge')].map((el) => el.textContent),
      sketch: card.querySelector('svg.ms-sketch'),
      text: card.textContent
    }))
  };
}
/* A close of yesterday carries its date ("as of 13 Nov 23:55 EAT"), one of today does not. Without the date, for
   comparing what a card says before and after the page's clock has moved on: midnight in Nairobi may lie between. */
const withoutDate = (asOf) => asOf.replace(/^as of \d{1,2} [A-Z][a-z]{2} /, 'as of ');
const stateSettled = (app) => { const view = stateView(app); return view.cards.length === 4 && view.cards.every((card) => card.state === 'ok' || card.state === 'unavailable') && view.feed !== 'Reading\u2026'; };
/* Candle requests of the Market state view on the browser's connection to Deriv: [market code, candle width], in the order sent. */
const stateRequests = (app) => app.sockets.flatMap((socket) => socket.sent).filter((message) => message.style === 'candles' && message.count === STATE_CANDLES).map((message) => [message.ticks_history, message.granularity]);
const historyCalls = (app) => app.requests.filter((request) => request.path === '/api/history/candles');
const codeOf = (symbol) => DERIV_INSTRUMENTS.find((instrument) => instrument.s === symbol).deriv;

test('Market state on the website: four timeframes of one market, read by this browser from finished candles', async () => {
  const app = await bootApp({ world: { candleRows: swingingMarket() } });
  try {
    const clock = pageClock(app);
    clock.settle();
    await app.enter();
    const chartMarket = app.doc.getElementById('chartSymbol').value;
    assert.ok(DERIV_SYMBOLS.includes(chartMarket), 'the chart opens on a market with candles');
    await app.open('state');
    await app.waitFor(() => stateSettled(app), 'four timeframes read');
    const now = clock.now(), view = stateView(app);

    assert.equal(view.market, chartMarket, 'the first visit shows the market of the chart');
    assert.equal(app.doc.getElementById('topTitle').textContent, 'Market Overview');
    assert.deepEqual(view.cards.map((card) => card.timeframe), ['h4', 'h1', 'm15', 'm5'], 'the larger picture first');
    for (const [index, timeframe] of STATE_SHOWN.entries()) {
      const card = view.cards[index];
      assert.equal(card.state, 'ok', timeframe.label);
      /* The newest candle may still be forming: the state is as of the close before it. */
      const close = Math.floor(now / timeframe.seconds) * timeframe.seconds;
      assert.equal(card.asOf, 'as of ' + eatMoment(close, now) + ' EAT \u00b7 ' + (STATE_CANDLES - 1) + ' finished candles', timeframe.label);
      assert.deepEqual(card.rows, ['Trend', 'EMA 20/50 strategy', 'Structure', 'Volatility'], timeframe.label);
      assert.equal(card.badges.length, 3, timeframe.label + ': the three existing state badges');
      assert.match(card.strategy, /^(BUY \(\+1\)|SELL \(−1\)|HOLD \(0\))$/);
      assert.match(card.trend, /^(UP|DOWN|RANGE|UNCLEAR)$/);
      assert.match(card.structure, /^(UP|DOWN|WIDENING|NARROWING|MIXED|UNKNOWN)$/);
      assert.match(card.volatility, /^(QUIET|NORMAL|HIGH|EXTREME)$/);
      assert.match(card.text, /EMA 20 [\d.,]+ \u00b7 EMA 50 [\d.,]+ \u00b7 EMA 200 [\d.,]+ \u00b7 close [\d.,]+: /, timeframe.label + ': the trend comes with its figures');
      assert.match(card.text, /ADX 14 \d+\.\d: (25 or more|below 20|between 20 and 25)\./);
      assert.match(card.text, /ATR 14 [\d.,]+ \(\d+\.\d\d% of the price\): higher than in \d+% of the 200 candles before it/);
      assert.ok(card.text.includes('Deriv public candles, read by this browser'), timeframe.label + ': says where its candles came from');
      assert.equal(card.sketch.getAttribute('role'), 'img');
      assert.match(card.sketch.getAttribute('aria-label'), new RegExp('^' + timeframe.label + ': the last \\d+ finished candles with EMA 50, EMA 200 and the swing highs and lows$'));
      assert.ok(card.sketch.querySelectorAll('circle.ms-swing').length >= 4, timeframe.label + ': the swings are drawn');
    }
    assert.ok(view.summary.startsWith(chartMarket + ' \u00b7 '), 'the summary names the market: ' + view.summary);
    assert.match(view.feed, /^Feed current \u00b7 read \d\d:\d\d EAT$/);
    assert.match(view.note, /^The newest M5 candle started \d+ (s|min) ago, but no recent live tick is arriving\. Cards show the last observed price until ticks resume\.$/);
    assert.equal(view.noteWarns, false);

    /* Read by this browser: four series of 600 candles for this market, and the Shelricktech cloud is not asked. */
    assert.deepEqual(stateRequests(app).sort(), STATE_TIMEFRAMES.map((timeframe) => [codeOf(chartMarket), timeframe.seconds]).sort());
    assert.equal(historyCalls(app).length, 0);

    /* The live bias is visible but is informational only: it is a vote tally, with no order button. */
    const section = app.doc.getElementById('view-state');
    assert.equal(section.querySelectorAll('#msBias .badge.buy, #msBias .badge.sell, #msBias .badge.gray').length, 1, 'one informational BUY/SELL/WAIT bias badge');
    assert.equal(section.querySelectorAll('.btn.buy, .btn.sell, .btn.lean-up, .btn.lean-dn').length, 0, 'no order button');
    assert.deepEqual([...section.querySelectorAll('button')].map((button) => button.textContent), ['Read again']);
    assert.ok(app.visibleText(section).includes('transparent timeframe vote, not an instruction to trade'));
    assert.ok(app.doc.getElementById('msBias').textContent.includes('WAIT') || /\b(BUY|SELL)\b/.test(app.doc.getElementById('msBias').textContent));
    assert.equal(app.doc.getElementById('msMeasured').textContent, STATE_MEASURED_TEXT);
    assert.deepEqual(app.problems, []);
  } finally { await app.close(); }
});

test('the main live chart includes the four timeframe market-state view and follows its selected market', async () => {
  const app = await bootApp({ world: { ticks: true, candleRows: swingingMarket() } });
  try {
    const clock = pageClock(app);
    clock.settle();
    await app.enter();
    await app.open('trade');
    const symbol = app.doc.getElementById('chartSymbol').value;
    const panel = app.doc.getElementById('chartMarketState');
    /* The read-only lock (src/releasepolicy.js) checks every added element. jsdom's selector engine needs 7 to 10 s for
       that here, the edge of the usual 8 s limit; Chromium's longest stall on any page was 0.15 s (24 Dec 2026). */
    await app.waitFor(() => app.doc.querySelectorAll('#chartMsGrid [data-chart-ms-tf] svg.ms-sketch').length === 4, 'four timeframe tiles with candle readings on the live chart', 30000);
    assert.equal(app.doc.querySelectorAll('#chartMsGrid [data-chart-ms-tf]').length, 4);
    assert.deepEqual([...app.doc.querySelectorAll('#chartMsGrid [data-chart-ms-tf]')].map((tile) => tile.dataset.chartMsTf), ['h4', 'h1', 'm15', 'm5']);
    assert.match(app.doc.getElementById('chartMsBias').textContent, /WAIT|BUY|SELL/);
    assert.match(panel.textContent, /not profit probability/);
    assert.equal(panel.querySelectorAll('.btn.buy, .btn.sell, [data-order-action], #placeOrderBtn, #orderAmount').length, 0, 'bias is informational and contains no order controls; expand buttons only show timeframe detail');
    assert.equal(app.doc.getElementById('msSym').value, symbol, 'the chart market is the panel market');
    const smc = app.doc.getElementById('chartSmc');
    await app.waitFor(() => smc.querySelectorAll('[data-smc-setup]').length === 3, 'the three SMC checklist cards');
    assert.deepEqual([...smc.querySelectorAll('[data-smc-setup]')].map((card) => card.dataset.smcSetup), ['break-retest', 'liquidity-mss', 'fvg-retest']);
    assert.match(smc.textContent, /H1\/H4 (BUY|SELL|WAIT)/);
    assert.match(smc.textContent, /does not validate those, calculate levels, give a win-rate estimate, or place orders/);
    assert.equal(smc.querySelectorAll('button, .btn.buy, .btn.sell').length, 0, 'SMC results do not become executable controls');
    assert.doesNotMatch(smc.textContent, /\bLIVE\b/, 'closed-candle setup results are never called live');

    const code = codeOf(symbol);
    await app.waitFor(() => app.sockets.some((entry) => entry.sent.some((message) => message.style === 'ticks' && message.ticks_history === code)), 'the chart market tick subscription');
    const stream = app.sockets.find((entry) => entry.sent.some((message) => message.style === 'ticks' && message.ticks_history === code));
    const quote = 2.12345, epoch = Math.floor(clock.now());
    stream.socket.onmessage({ data: JSON.stringify({ msg_type: 'tick', tick: { symbol: code, quote, epoch } }) });
    await new Promise((resolve) => setTimeout(resolve, 20));
    for (const tile of app.doc.querySelectorAll('#chartMsGrid [data-chart-ms-tf]')) {
      assert.equal(tile.dataset.chartMsLive, 'true', tile.dataset.chartMsTf + ' candle is live only for a matching forming candle');
      assert.match(tile.textContent, /LIVE tick at .* EAT/);
      assert.ok(tile.querySelector('.ms-live-price'), tile.dataset.chartMsTf + ' chart draws the live tick');
    }
    assert.match(app.doc.getElementById('chartMsNote').textContent, /Deriv tick received/);

    const select = app.doc.getElementById('chartSymbol');
    select.value = 'NAS100';
    select.dispatchEvent(new app.window.Event('change', { bubbles: true }));
    assert.match(panel.textContent, /Four-timeframe candles are not available for NAS100/);
    assert.equal(panel.querySelectorAll('#chartMsGrid [data-chart-ms-tf]').length, 0, 'never leave another market\'s timeframes on the chart');
    assert.match(smc.textContent, /SMC checklist is available only where intraday Deriv candle history is available/);
    assert.equal(smc.querySelectorAll('[data-smc-setup]').length, 0, 'no stale SMC setup is carried onto an unsupported chart');
    select.value = 'EUR/USD';
    select.dispatchEvent(new app.window.Event('change', { bubbles: true }));
    await app.waitFor(() => app.doc.getElementById('msSym').value === 'EUR/USD' && app.doc.querySelectorAll('#chartMsGrid [data-chart-ms-tf]').length === 4, 'the four-timeframe view follows the new chart symbol');
    assert.deepEqual(app.problems, []);
  } finally { await app.close(); }
});

test('Market state recalculates all four forming candles from each real-time selected-market tick', async () => {
  const app = await bootApp({ world: { ticks: true, candleRows: swingingMarket() } });
  try {
    const clock = pageClock(app);
    clock.settle();
    await app.enter();
    await app.open('state');
    await app.waitFor(() => stateSettled(app), 'four timeframes read');
    const symbol = stateView(app).market, code = codeOf(symbol);
    const stream = app.sockets.find((entry) => entry.sent.some((message) => message.style === 'ticks' && message.ticks_history === code));
    assert.ok(stream, 'selected market has an explicit live tick subscription');
    const quote = 2.12345, epoch = Math.floor(clock.now());
    stream.socket.onmessage({ data: JSON.stringify({ msg_type: 'tick', tick: { symbol: code, quote, epoch } }) });
    await new Promise((resolve) => setTimeout(resolve, 20));
    const view = stateView(app);
    assert.match(view.feed, /^Live tick · \d\d:\d\d EAT$/);
    const bias=app.doc.getElementById('msBias');
    assert.ok(['BUY','SELL','WAIT'].includes(bias.dataset.bias));
    assert.match(bias.textContent,/Strength: (Strong|Moderate|Limited|Weak) · \d+\/100 timeframe alignment/);
    for (const card of view.cards) {
      assert.match(card.asOf, /live tick at .* EAT · \d+ finished \+ forming/);
      assert.match(card.text, /close 2\.12345:/, card.timeframe + ' uses the latest tick as the current candle close');
      assert.ok(card.sketch.querySelector('.ms-live-price'), card.timeframe + ' draws the current market price on the graph');
      assert.equal(card.sketch.querySelector('.ms-live-label').textContent, 'LIVE 2.12345');
      assert.match(card.text,/Live price/);
      assert.match(card.sketch.getAttribute('aria-label'), /forming candle with EMA 50, EMA 200 and the swing highs and lows; live price 2\.12345$/);
    }
    assert.match(view.note, /^Live quotes update each forming candle/);
    assert.deepEqual(app.problems, []);
  } finally { await app.close(); }
});

test('Market state: a state changes at most once per candle of its timeframe, and only what may have changed is read again', async () => {
  const app = await bootApp({ world: { candleRows: swingingMarket() } });
  try {
    const clock = pageClock(app);
    clock.settle();
    await app.enter();
    await app.open('state');
    await app.waitFor(() => stateSettled(app), 'four timeframes read');
    const market = stateView(app).market, before = clock.now();
    const perWidth = () => Object.fromEntries(STATE_TIMEFRAMES.map((timeframe) => [timeframe.label, stateRequests(app).filter(([, width]) => width === timeframe.seconds).length]));
    const first = stateView(app), sentFirst = perWidth();
    assert.deepEqual(sentFirst, { M5: 1, M15: 1, H1: 1, H4: 1 });

    /* The clock of the page keeps running; before the next 5-minute close nothing is read and no state changes.
       Only the age of the newest candle is said anew, every second. */
    const ageOf = (note) => { const [, count, unit] = /^The newest M5 candle started (\d+) (s|min) ago/.exec(note); return Number(count) * (unit === 'min' ? 60 : 1); };
    const ageBefore = ageOf(first.note);
    clock.advance(60);
    app.runIntervals(1000);
    await new Promise((r) => setTimeout(r, 60));
    assert.deepEqual(perWidth(), sentFirst);
    assert.deepEqual(stateView(app).cards.map((card) => card.asOf), first.cards.map((card) => card.asOf));
    assert.ok(ageOf(stateView(app).note) >= ageBefore + 30, 'the note follows the clock: ' + first.note + ' -> ' + stateView(app).note);
    assert.match(stateView(app).feed, /^Feed current \u00b7 read \d\d:\d\d EAT$/);

    /* A few seconds after the close: the 5-minute series is read again, and a longer one only if its own candle closed too. */
    const close = (Math.floor(clock.now() / 300) + 1) * 300;
    clock.advance(close + 8 - clock.now());
    app.runIntervals(1000);
    await app.waitFor(() => perWidth().M5 === 2 && stateSettled(app), 'the look after the 5-minute close');
    const after = clock.now(), sentAfter = perWidth();
    for (const timeframe of STATE_TIMEFRAMES) {
      const closed = Math.floor(after / timeframe.seconds) > Math.floor(before / timeframe.seconds);
      assert.equal(sentAfter[timeframe.label] - sentFirst[timeframe.label], closed ? 1 : 0, timeframe.label + (closed ? ': its candle closed, it is read again' : ': no candle of it closed, it is left alone'));
      const card = stateView(app).cards.find((entry) => entry.timeframe === timeframe.key);
      assert.equal(card.asOf, 'as of ' + eatMoment(Math.floor(after / timeframe.seconds) * timeframe.seconds, after) + ' EAT \u00b7 ' + (STATE_CANDLES - 1) + ' finished candles', timeframe.label);
    }
    assert.equal(stateView(app).market, market);

    /* One more close, five minutes on. By now every copy of a series that the page kept has run out, so a
       request is sent for each series it reads: again the 5-minute one, and a longer one only after its own close. */
    clock.advance(300);
    app.runIntervals(1000);
    await app.waitFor(() => perWidth().M5 === 3 && stateSettled(app), 'the look after the second 5-minute close');
    const later = clock.now(), sentLater = perWidth();
    for (const timeframe of STATE_TIMEFRAMES) {
      const closed = Math.floor(later / timeframe.seconds) > Math.floor(after / timeframe.seconds);
      assert.equal(sentLater[timeframe.label] - sentAfter[timeframe.label], closed ? 1 : 0, timeframe.label + ' at the second close');
    }
    assert.ok(sentLater.H4 <= 2 && sentLater.H1 <= 2, 'in ten minutes at most one 1-hour and one 4-hour candle can have closed');

    /* Another market: its four series are read, and the states of the first one are gone while they are. */
    const other = DERIV_SYMBOLS.find((symbol) => symbol !== market);
    const select = app.doc.getElementById('msSym');
    select.value = other;
    select.dispatchEvent(new app.window.Event('change'));
    assert.equal(stateView(app).cards.filter((card) => card.state === 'ok').length, 0, 'no state of the market before stays on screen');
    assert.equal(stateView(app).summary, 'Reading ' + other + '\u2026');
    await app.waitFor(() => stateSettled(app), 'the other market read');
    assert.ok(stateView(app).summary.startsWith(other + ' \u00b7 '));
    assert.deepEqual(stateRequests(app).filter(([code]) => code === codeOf(other)).map(([, width]) => width).sort((a, b) => a - b), STATE_TIMEFRAMES.map((timeframe) => timeframe.seconds));
    assert.equal(historyCalls(app).length, 0);
    assert.deepEqual(app.problems, []);
  } finally { await app.close(); }
});

test('Market state: a timeframe that cannot be read has no state, and nothing is said about the whole', async () => {
  const app = await bootApp({ world: { candleRows: swingingMarket({ without: [14400] }) } });
  try {
    pageClock(app).settle();
    await app.enter();
    await app.open('state');
    await app.waitFor(() => stateSettled(app), 'three timeframes read, one refused');
    const view = stateView(app), h4 = view.cards[0];
    assert.equal(h4.timeframe, 'h4');
    assert.equal(h4.state, 'unavailable');
    assert.match(h4.text, /^H44 hoursNo stateThe candles could not be read\. \(.+\) Nothing is estimated\. EMA 20\/50 strategy: HOLD \(0\) · unavailable\.$/);
    assert.equal(h4.sketch, null);
    assert.deepEqual(h4.badges, []);
    assert.deepEqual(view.cards.slice(1).map((card) => card.state), ['ok', 'ok', 'ok']);
    assert.equal(view.summary, view.market + ' \u00b7 No summary: H4 has no state.');
    /* This browser got nothing for that series, so the Shelricktech cloud was asked for it, and for it alone:
       600 candles across closed hours, as this browser had asked Deriv. */
    assert.deepEqual(historyCalls(app).map((request) => request.body), [{ sym: view.market, granularity: 14400, count: STATE_CANDLES, across_closures: true }]);
    assert.deepEqual(app.problems.filter((line) => !/Failed to load resource|502/.test(line)), []);
  } finally { await app.close(); }
});

test('Market state on a closed market: every state is the one at its last close, the page says so, and only the 5-minute series is asked again', async () => {
  /* Closed for two days, the way Deriv shows a closed market: no candle has started since. A request
     without a start would get the candles of the last 600 candle widths of time, which on the 5-minute
     chart is 50 hours and holds under two hours of trading here: no state. (A moment that is no
     5-minute boundary, so the candle it lies in is the newest on every timeframe.) */
  const twoDaysAgo = nowSec() - 2 * 86400 - 1234, frozenAt = twoDaysAgo % 300 === 0 ? twoDaysAgo + 1 : twoDaysAgo;
  const app = await bootApp({ world: { candleRows: swingingMarket(), closedHours: (epoch) => epoch >= frozenAt } });
  try {
    const clock = pageClock(app);
    clock.settle();
    await app.enter();
    await app.open('state');
    await app.waitFor(() => stateSettled(app), 'four timeframes read');
    const now = clock.now(), view = stateView(app);
    assert.equal(view.feed, 'Market closed or feed paused');
    assert.equal(view.noteWarns, true);
    assert.equal(view.note, 'The newest M5 candle of ' + view.market + ' started 2 days ago, so the market is closed or the feed has paused. Each state below is as of the close named on its card, not the state now.');
    for (const [index, timeframe] of STATE_SHOWN.entries()) {
      assert.equal(view.cards[index].state, 'ok');
      const close = Math.floor(frozenAt / timeframe.seconds) * timeframe.seconds;
      assert.equal(view.cards[index].asOf, 'as of ' + eatMoment(close, now) + ' EAT \u00b7 ' + (STATE_CANDLES - 1) + ' finished candles', timeframe.label + ': the close before the market shut, with its date');
      assert.match(view.cards[index].asOf, /^as of \d{1,2} [A-Z][a-z]{2} \d\d:\d\d EAT/);
    }
    /* The next 5-minute close on the page's clock: the feed is asked whether it has moved, with one request. */
    const sent = () => stateRequests(app).map(([, width]) => width);
    assert.deepEqual(sent().sort((a, b) => a - b), STATE_TIMEFRAMES.map((timeframe) => timeframe.seconds));
    clock.advance((Math.floor(clock.now() / 300) + 1) * 300 + 8 - clock.now());
    app.runIntervals(1000);
    await app.waitFor(() => sent().length === 5 && stateSettled(app), 'the look after the 5-minute close');
    assert.deepEqual(sent().slice(4), [300], 'the newest 5-minute candle has not moved: the longer series are not read again');
    /* And at the close after that, when every copy the page kept has run out: still one request. */
    clock.advance(300);
    app.runIntervals(1000);
    await app.waitFor(() => sent().length >= 6 && stateSettled(app), 'the look after the second 5-minute close');
    assert.deepEqual(sent().slice(4), [300, 300]);
    assert.equal(stateView(app).feed, 'Market closed or feed paused');
    assert.deepEqual(stateView(app).cards.map((card) => withoutDate(card.asOf)), view.cards.map((card) => withoutDate(card.asOf)), 'the states are still the ones of the last close');
    assert.deepEqual(app.problems, []);
  } finally { await app.close(); }
});

/* The market was closed for 54 hours and opened again six hours ago: a Monday morning. Of the last 600
   candle widths of time the 5-minute chart then holds six hours of candles and the 15-minute chart 96
   hours: 72 and 384 candles, both under the 400 a state needs. */
function weekendBehind() {
  const reopened = nowSec() - 6 * 3600, shut = reopened - 54 * 3600;
  return (epoch) => epoch >= shut && epoch < reopened;
}
const STATE_REQUEST = { adjust_start_time: 1, count: STATE_CANDLES, end: 'latest', start: 1, style: 'candles' };

test('Market state after a weekend: the closed hours hold no candles, and every timeframe is still read from 600 of them', async () => {
  const app = await bootApp({ world: { candleRows: swingingMarket(), closedHours: weekendBehind() } });
  try {
    const clock = pageClock(app);
    clock.settle();
    await app.enter();
    await app.open('state');
    await app.waitFor(() => stateSettled(app), 'four timeframes read');
    const now = clock.now(), view = stateView(app);
    assert.deepEqual(view.cards.map((card) => [card.timeframe, card.state]), [['h4', 'ok'], ['h1', 'ok'], ['m15', 'ok'], ['m5', 'ok']]);
    for (const card of view.cards) assert.ok(card.asOf.endsWith(' \u00b7 ' + (STATE_CANDLES - 1) + ' finished candles'), card.timeframe + ': ' + card.asOf);
    /* The market is open: the two short timeframes are as of the close just past. */
    for (const timeframe of STATE_TIMEFRAMES.slice(0, 2)) {
      const card = view.cards.find((entry) => entry.timeframe === timeframe.key);
      assert.equal(card.asOf, 'as of ' + eatMoment(Math.floor(now / timeframe.seconds) * timeframe.seconds, now) + ' EAT \u00b7 ' + (STATE_CANDLES - 1) + ' finished candles', timeframe.label);
    }
    assert.match(view.feed, /^Feed current \u00b7 read \d\d:\d\d EAT$/);
    assert.ok(!view.summary.includes('No summary'), view.summary);

    /* Each of the four requests names the start of the feed's history, so Deriv counts candles and not hours. */
    const sent = app.sockets.flatMap((socket) => socket.sent).filter((message) => message.count === STATE_CANDLES);
    assert.deepEqual(sent.map(({ req_id: _id, ticks_history: _code, granularity: _width, ...rest }) => rest), STATE_TIMEFRAMES.map(() => STATE_REQUEST));
    assert.deepEqual(sent.map((message) => message.granularity).sort((a, b) => a - b), STATE_TIMEFRAMES.map((timeframe) => timeframe.seconds));
    assert.equal(historyCalls(app).length, 0, 'this browser read them itself');
    assert.deepEqual(app.problems, []);
  } finally { await app.close(); }
});

test('Market state after a weekend, read through the Shelricktech cloud: the cloud asks Deriv across the closed hours as well', async () => {
  const app = await bootApp({ world: { browserDeriv: 'down', candleRows: swingingMarket(), closedHours: weekendBehind() } });
  try {
    pageClock(app).settle();
    await app.enter();
    await app.open('state');
    await app.waitFor(() => stateSettled(app), 'four timeframes read through the cloud');
    const view = stateView(app);
    assert.deepEqual(view.cards.map((card) => [card.timeframe, card.state]), [['h4', 'ok'], ['h1', 'ok'], ['m15', 'ok'], ['m5', 'ok']]);
    for (const card of view.cards) {
      assert.ok(card.asOf.endsWith(' \u00b7 ' + (STATE_CANDLES - 1) + ' finished candles'), card.timeframe + ': ' + card.asOf);
      assert.ok(card.text.includes('Deriv public candles, read through the Shelricktech API'), card.timeframe);
    }
    /* The page tells the cloud which kind of series it wants, and the cloud asks Deriv for that kind. */
    assert.deepEqual(historyCalls(app).map((request) => request.body).sort((a, b) => a.granularity - b.granularity),
      STATE_TIMEFRAMES.map((timeframe) => ({ sym: view.market, granularity: timeframe.seconds, count: STATE_CANDLES, across_closures: true })));
    const asked = app.cloudAsked.filter((payload) => payload.count === STATE_CANDLES);
    assert.deepEqual(asked.map(({ req_id: _id, ticks_history: _code, granularity: _width, ...rest }) => rest), STATE_TIMEFRAMES.map(() => STATE_REQUEST));
    /* Every other request of the cloud is as it was: no start. */
    for (const payload of app.cloudAsked.filter((entry) => entry.count !== STATE_CANDLES && !isGateContext(entry.granularity, entry.count))) assert.equal(payload.start, undefined, payload.ticks_history + ' ' + payload.granularity);
    /* ...except the signal gates' 15m context of a reading, which is read across closures as well. */
    for (const payload of app.cloudAsked.filter((entry) => isGateContext(entry.granularity, entry.count))) assert.equal(payload.adjust_start_time, 1);
  } finally { await app.close(); }
});

test('Market state in the PC app: the same view, with the candles read through the PC\'s own server', async () => {
  const app = await bootApp({ origin: PC_ORIGIN, pcServer: true, world: { candleRows: swingingMarket() } });
  try {
    const clock = pageClock(app);
    clock.settle();
    await app.enter();
    await app.open('state');
    await app.waitFor(() => stateSettled(app), 'four timeframes read');
    const now = clock.now(), view = stateView(app);
    assert.deepEqual(view.cards.map((card) => [card.timeframe, card.state]), [['h4', 'ok'], ['h1', 'ok'], ['m15', 'ok'], ['m5', 'ok']]);
    for (const [index, timeframe] of STATE_SHOWN.entries()) {
      assert.equal(view.cards[index].asOf, 'as of ' + eatMoment(Math.floor(now / timeframe.seconds) * timeframe.seconds, now) + ' EAT \u00b7 ' + (STATE_CANDLES - 1) + ' finished candles', timeframe.label);
      assert.ok(view.cards[index].text.includes('Deriv public candles, read through the Shelricktech API'), timeframe.label);
    }
    assert.deepEqual(historyCalls(app).map((request) => [request.body.sym, request.body.granularity, request.body.count, request.status]).sort((a, b) => a[1] - b[1]),
      STATE_TIMEFRAMES.map((timeframe) => [view.market, timeframe.seconds, STATE_CANDLES, 200]));
    assert.deepEqual(stateRequests(app), [], 'the PC app does not open its own candle connection for this view');
    assert.match(view.feed, /^Feed current \u00b7 read \d\d:\d\d EAT$/);

    /* After the next 5-minute close the PC is asked for the 5-minute series, and for nothing else until that
       series shows the new candle. (The PC's server keeps a copy of a series for a minute of its own clock, which
       this test does not move: what it answers here is the copy, whose newest candle is the one that has just closed.) */
    clock.advance((Math.floor(clock.now() / 300) + 1) * 300 + 8 - clock.now());
    app.runIntervals(1000);
    await app.waitFor(() => historyCalls(app).length > STATE_TIMEFRAMES.length && stateSettled(app), 'the look after the 5-minute close');
    assert.deepEqual(historyCalls(app).slice(STATE_TIMEFRAMES.length).map((request) => [request.body.sym, request.body.granularity, request.status]), [[view.market, 300, 200]]);
    assert.deepEqual(stateView(app).cards.map((card) => card.state), ['ok', 'ok', 'ok', 'ok']);
    assert.deepEqual(app.problems, []);
  } finally { await app.close(); }
});

test('Market state after a weekend in the PC app: the PC\'s server asks for the candles across the closed hours as well', async () => {
  const app = await bootApp({ origin: PC_ORIGIN, pcServer: true, world: { candleRows: swingingMarket(), closedHours: weekendBehind() } });
  try {
    pageClock(app).settle();
    await app.enter();
    await app.open('state');
    await app.waitFor(() => stateSettled(app), 'four timeframes read through the PC\'s server');
    const view = stateView(app);
    assert.deepEqual(view.cards.map((card) => [card.timeframe, card.state]), [['h4', 'ok'], ['h1', 'ok'], ['m15', 'ok'], ['m5', 'ok']]);
    for (const card of view.cards) {
      assert.ok(card.asOf.endsWith(' \u00b7 ' + (STATE_CANDLES - 1) + ' finished candles'), card.timeframe + ': ' + card.asOf);
      assert.ok(card.text.includes('Deriv public candles, read through the Shelricktech API'), card.timeframe);
    }
    assert.ok(!view.summary.includes('No summary'), view.summary);
    /* The page tells the PC's server which kind of series it wants, and the server asks its feed for that kind. */
    assert.deepEqual(historyCalls(app).map((request) => request.body).sort((a, b) => a.granularity - b.granularity),
      STATE_TIMEFRAMES.map((timeframe) => ({ sym: view.market, granularity: timeframe.seconds, count: STATE_CANDLES, across_closures: true })));
    assert.deepEqual(app.pcAsked.filter((request) => request.count === STATE_CANDLES).sort((a, b) => a.granularity - b.granularity),
      STATE_TIMEFRAMES.map((timeframe) => ({ symbol: view.market, granularity: timeframe.seconds, count: STATE_CANDLES, acrossClosures: true })));
    /* Every other request of the PC's server is as it was: no start. */
    for (const request of app.pcAsked.filter((entry) => entry.count !== STATE_CANDLES && !isGateContext(entry.granularity, entry.count))) assert.equal(request.acrossClosures, false, request.symbol + ' ' + request.granularity);
    for (const request of app.pcAsked.filter((entry) => isGateContext(entry.granularity, entry.count))) assert.equal(request.acrossClosures, true, request.symbol + ': the gate context');
    assert.deepEqual(stateRequests(app), [], 'the PC app does not open its own candle connection for this view');
    assert.deepEqual(app.problems, []);
  } finally { await app.close(); }
});

test('Market state offers the markets that have intraday candles here; with an index on the chart it opens on gold', async () => {
  const app = await bootApp({ world: { candleRows: swingingMarket() } });
  try {
    pageClock(app).settle();
    await app.enter();
    const chart = app.doc.getElementById('chartSymbol');
    chart.value = INDEX_SYMBOLS[0];
    chart.dispatchEvent(new app.window.Event('change'));
    await app.open('state');
    await app.waitFor(() => stateSettled(app), 'four timeframes read');
    const offered = [...app.doc.querySelectorAll('#msSym option')].map((option) => option.value);
    assert.deepEqual(offered, DERIV_SYMBOLS);
    for (const symbol of INDEX_SYMBOLS) assert.ok(!offered.includes(symbol), symbol + ' is not offered');
    assert.equal(stateView(app).market, 'XAU/USD');
    assert.ok(stateView(app).summary.startsWith('XAU/USD \u00b7 '));
    assert.ok(app.visibleText(app.doc.getElementById('view-state')).includes('Index markets are not offered here: this app has no intraday candles for them.'));
    assert.deepEqual(app.problems, []);
  } finally { await app.close(); }
});

test('Market state: when the feed has not shown the candle after a close yet, the view asks again within the minute, not at the next close', async () => {
  const app = await bootApp({ world: { candleRows: swingingMarket() } });
  try {
    const clock = pageClock(app);
    clock.settle();
    await app.enter();
    await app.open('state');
    await app.waitFor(() => stateSettled(app), 'four timeframes read');
    const m5 = () => stateView(app).cards.find((card) => card.timeframe === 'm5');
    const asOf = (close) => 'as of ' + eatMoment(close, clock.now()) + ' EAT \u00b7 ' + (STATE_CANDLES - 1) + ' finished candles';
    const close = (Math.floor(clock.now() / 300) + 1) * 300;
    assert.equal(m5().asOf, asOf(close - 300));

    /* Eight seconds after the close the feed is twenty seconds behind: its newest candle is still the one that has just closed. */
    app.state.candleAgeSec = 20;
    clock.advance(close + 8 - clock.now());
    const sentBefore = stateRequests(app).length;
    app.runIntervals(1000);
    await app.waitFor(() => stateRequests(app).length > sentBefore && stateSettled(app), 'the look after the close');
    assert.equal(m5().asOf, asOf(close - 300), 'nothing newer has been shown, so the state is still the one of the close before');
    assert.match(stateView(app).feed, /^Feed current/);

    /* The feed catches up. The view does not wait five minutes for it: it looks again every half minute until the candle is there. */
    app.state.candleAgeSec = 0;
    let looks = 0;
    while (m5().asOf !== asOf(close) && looks < 4) {
      looks++;
      clock.advance(31);
      app.runIntervals(1000);
      await new Promise((r) => setTimeout(r, 120));
      await app.waitFor(() => stateSettled(app), 'the next look');
    }
    assert.equal(m5().asOf, asOf(close), 'the state of the close that had just happened');
    assert.ok(looks <= 3, 'within about a minute and a half, took ' + looks + ' looks');
    assert.ok(clock.now() < close + 150, 'long before the next 5-minute close');
    assert.deepEqual(app.problems, []);
  } finally { await app.close(); }
});

test('Market state: when a later look fails, the states read before stay, marked as such, and the feed is not called current', async () => {
  const app = await bootApp({ world: { candleRows: swingingMarket() } });
  try {
    const clock = pageClock(app);
    clock.settle();
    await app.enter();
    await app.open('state');
    await app.waitFor(() => stateSettled(app), 'four timeframes read');
    const first = stateView(app);
    assert.match(first.feed, /^Feed current/);

    /* Neither this browser nor the Shelricktech cloud reaches Deriv any more; seven minutes later every copy the page kept has run out. */
    app.state.browserDeriv = 'down';
    app.state.cloudDeriv = 'down';
    clock.advance(420);
    app.click(app.doc.getElementById('msBtn'));
    await app.waitFor(() => stateView(app).cards.every((card) => /last look failed/.test(card.asOf)) && stateSettled(app), 'the failed look');
    const after = stateView(app);
    assert.deepEqual(after.cards.map((card) => [card.timeframe, card.state, card.trend, card.structure, card.volatility]), first.cards.map((card) => [card.timeframe, card.state, card.trend, card.structure, card.volatility]), 'every state is the one read before');
    for (const [index, card] of after.cards.entries()) assert.equal(withoutDate(card.asOf), withoutDate(first.cards[index].asOf) + ' \u00b7 last look failed');
    assert.match(after.feed, /^Last look failed \u00b7 read \d\d:\d\d EAT$/);
    /* Seven minutes on, the newest candle read is old. That is said with its age; that the market is closed is not
       concluded from it, because the look that would have shown a newer candle is the one that failed. */
    assert.match(after.note, /^The newest M5 candle that was read started \d+ min ago\. The last look failed for H4, H1, M15, M5: the state shown there is the one read before, as of the close named on its card\.$/);
    assert.doesNotMatch(after.note, /closed|paused/);
    assert.equal(after.summary, first.summary, 'the summary is the one of the states on screen');

    /* The feed is back: the next look after a 5-minute close reads all four again, and the mark is gone. */
    app.state.browserDeriv = 'ok';
    app.state.cloudDeriv = 'ok';
    clock.advance((Math.floor(clock.now() / 300) + 1) * 300 + 8 - clock.now());
    app.runIntervals(1000);
    await app.waitFor(() => stateView(app).cards.every((card) => card.state === 'ok' && !/last look failed/.test(card.asOf)) && /^Feed current/.test(stateView(app).feed), 'the look after the feed came back');
    assert.doesNotMatch(stateView(app).note, /failed/);
  } finally { await app.close(); }
});

test('Market state in the PC app: a fourth full look within one minute is refused by the PC\'s server, and the cards say why in words', async () => {
  /* The limit the PC's server has when nothing is configured: twelve candle requests a minute for a
     remote peer, and a loopback allowance of its own for the PC's own panels (LOCAL_HISTORY_RATE_PER_MIN,
     120 by default). The look below is metered with both set to the small remote number, so the refusal
     the cards have to describe is the one a server under pressure really sends. */
  const perMinute = configFromEnv({}).backtestRatePerMin;
  assert.equal(perMinute, 12);
  assert.equal(configFromEnv({}).localHistoryRatePerMin, 120, 'the PC\'s own pages are not held to the remote budget');
  const app = await bootApp({ origin: PC_ORIGIN, pcServer: true, pcConfig: { backtestRatePerMin: perMinute, localHistoryRatePerMin: perMinute }, world: { candleRows: swingingMarket() } });
  try {
    pageClock(app).settle();
    await app.enter();
    await app.open('state');
    await app.waitFor(() => stateSettled(app), 'four timeframes read');
    const select = app.doc.getElementById('msSym');
    const choose = async (symbol) => {
      select.value = symbol;
      select.dispatchEvent(new app.window.Event('change'));
      await app.waitFor(() => stateSettled(app) && stateView(app).market === symbol && !/^Reading/.test(stateView(app).summary), symbol + ' read');
    };
    const others = DERIV_SYMBOLS.filter((symbol) => symbol !== stateView(app).market);
    /* Three full looks are twelve requests: all answered. */
    await choose(others[0]);
    await choose(others[1]);
    assert.deepEqual(stateView(app).cards.map((card) => card.state), ['ok', 'ok', 'ok', 'ok']);
    assert.deepEqual(historyCalls(app).map((request) => request.status), Array(12).fill(200));
    /* The fourth is refused. No state of the market before is shown in its place, and nothing is estimated. */
    await choose(others[2]);
    assert.deepEqual(historyCalls(app).slice(12).map((request) => request.status), [429, 429, 429, 429]);
    const refused = stateView(app);
    assert.deepEqual(refused.cards.map((card) => card.state), ['unavailable', 'unavailable', 'unavailable', 'unavailable']);
    for (const card of refused.cards) assert.ok(card.text.endsWith('No stateThe candles could not be read. (too many candle requests within one minute; it is read again after the next 5-minute close) Nothing is estimated. EMA 20/50 strategy: HOLD (0) · unavailable.'), card.text);
    assert.equal(refused.summary, others[2] + ' \u00b7 No summary: H4, H1, M15 and M5 have no state.');
    assert.equal(refused.feed, 'No candles');
    assert.deepEqual(app.problems.filter((line) => !/Failed to load resource|429/.test(line)), []);
  } finally { await app.close(); }
});

/* The Market State Intelligence Centre is the default Market state view (src/marketstate); the classic view is one switch away. */
const centreRows = (app) => [...app.doc.querySelectorAll('#msCentreRoot .ms2-matrix tbody tr')];
const centreSettled = (app) => { const rows = centreRows(app); return rows.length === 7 && rows.every((row) => !/LOADING/.test(row.textContent)) && !/Requesting candles/.test(app.doc.getElementById('msCentreRoot').textContent); };
const centreCandleRequests = (app, code) => app.sockets.flatMap((socket) => socket.sent).filter((message) => message.style === 'candles' && message.ticks_history === code).map((message) => [message.granularity, message.count]);
test('Market State Intelligence Centre on the website: seven timeframes from six browser candle series, 2H built from 1H, classic view one switch away', async () => {
  const app = await bootApp({ world: { candleRows: swingingMarket() }, marketStateMode: null });
  try {
    const clock = pageClock(app);
    clock.settle();
    await app.enter();
    await app.open('state');
    await app.waitFor(() => centreSettled(app), 'seven timeframes analysed');
    const host = app.doc.getElementById('msCentreHost'), section = app.doc.getElementById('view-state');
    assert.equal(host.hidden, false);
    assert.ok(section.classList.contains('ms-off'), 'the classic view is not shown at the same time');
    assert.equal(app.doc.getElementById('topTitle').textContent, 'Market Overview');
    assert.deepEqual(centreRows(app).map((row) => row.querySelector('.ms2-tfbtn').textContent), ['1D', '4H', '2H', '1H', '15M', '5M', '1M']);
    const market = app.doc.querySelector('#msCentreRoot select').value;
    const sent = centreCandleRequests(app, codeOf(market));
    assert.deepEqual([...new Set(sent.map((r) => r[0]))].sort((a, b) => a - b), [60, 300, 900, 3600, 14400, 86400], 'six native series; no 2H request');
    assert.equal(sent.length, 6, 'one request per series');
    assert.equal(historyCalls(app).length, 0, 'read by this browser; the cloud is not asked');
    assert.deepEqual(stateRequests(app).filter((r) => r[1] !== 3600), [], 'the classic view reads nothing while the centre is shown');
    for (const row of centreRows(app)) assert.doesNotMatch(row.textContent, /UNAVAILABLE —/, row.dataset.msTf);
    assert.match(app.doc.querySelector('#msCentreRoot [data-ms-state]').dataset.msState, /^(BULLISH|BEARISH|RANGING|VOLATILE|TRANSITIONAL)$/);
    for (const b of app.doc.querySelectorAll('#msCentreHost button')) assert.doesNotMatch(b.textContent, /\b(buy|sell|place|execute|submit|order)\b/i);

    /* the classic four-timeframe view, unchanged */
    app.click(app.doc.querySelector('#msCentreHost [data-ms-mode="classic"]'));
    await app.waitFor(() => stateSettled(app), 'classic view read');
    assert.equal(section.classList.contains('ms-off'), false);
    assert.equal(app.doc.getElementById('msCentreRoot').hidden, true);
    assert.deepEqual([...section.querySelectorAll('button')].map((button) => button.textContent), ['Read again']);
    assert.equal(JSON.parse(app.window.localStorage.getItem('shelricktech-market-state-v1')).mode, 'classic', 'the choice is remembered');
    assert.deepEqual(app.problems, []);
  } finally { await app.close(); }
});

test('Market State Intelligence Centre in the PC app: the six series come through the PC\'s own server, no browser candle connection', async () => {
  const app = await bootApp({ origin: PC_ORIGIN, pcServer: true, world: { candleRows: swingingMarket() }, marketStateMode: null });
  try {
    const clock = pageClock(app);
    clock.settle();
    await app.enter();
    await app.open('state');
    await app.waitFor(() => centreSettled(app), 'seven timeframes analysed');
    const market = app.doc.querySelector('#msCentreRoot select').value;
    assert.deepEqual(historyCalls(app).map((request) => [request.body.sym, request.body.granularity, request.body.across_closures, request.status]).sort((a, b) => a[1] - b[1]),
      [60, 300, 900, 3600, 14400, 86400].map((g) => [market, g, true, 200]));
    assert.deepEqual(app.sockets.flatMap((socket) => socket.sent).filter((message) => message.style === 'candles'), [], 'the PC app opens no candle connection of its own');
    assert.ok(app.doc.getElementById('msCentreRoot').textContent.includes('read through the Shelricktech API') || app.doc.getElementById('msCentreRoot').textContent.includes('Deriv'), 'the source is named');
    assert.deepEqual(app.problems, []);
  } finally { await app.close(); }
});

/* Regression: the Sniper Entry page is now the analysis-only Command Centre; it must not
   inherit execution/account gates. (The legacy #sniperDashboard is no longer mounted there.) */
const cc=(app)=>app.doc.querySelector('#sniperCommandRoot [data-command-centre="sniper"]');
const ccNav=(app,name)=>[...app.doc.querySelectorAll('#sniperCommandRoot .scc-nav button')].find(b=>b.textContent.includes(name));
test('Sniper Command Centre: hosted guest analyzes from public candles, with no execution control', async () => {
  const app=await bootApp();
  try {
    await app.enter();await app.open('automation');
    assert.equal(app.doc.querySelectorAll('.nav-item.active[data-view="automation"]').length,1);
    await app.waitFor(()=>cc(app),'Command Centre mounted');
    const centre=cc(app);
    assert.match(centre.textContent,/Sniper Command Centre/);
    assert.match(centre.textContent,/ANALYSIS ONLY/);
    assert.match(centre.textContent,/No broker execution/);
    /* a real scan of the selected markets completes: no row is left queued/scanning */
    await app.waitFor(()=>{const rows=[...cc(app).querySelectorAll('.scc-table tbody tr')];return rows.length>0&&rows.every(tr=>!/QUEUED|SCANNING/.test(tr.textContent));},'public-candle scan completed');
    const badges=[...cc(app).querySelectorAll('.scc-table tbody tr .scc-badge')].map(b=>b.textContent.trim());
    assert.ok(badges.length>0&&badges.every(b=>['BUY','SELL','WAIT','UNAVAILABLE','EXPIRED'].includes(b)),'every scanned market has a decided signal state: '+badges.join(','));
    assert.match(cc(app).textContent,/NO ACCOUNT/,'a hosted guest never sees a broker account mode');
    assert.match(cc(app).textContent,/Not verified/);
    const view=app.doc.getElementById('view-automation');
    for(const id of ['sniperExecToggle','autoProfitCloseChk','sniperDemoExecute','sniperDemoReview'])assert.equal(app.doc.getElementById(id),null,id);
    assert.equal(view.querySelectorAll('[data-execution-action],[data-readonly-execution],[data-close-mt5-ticket]').length,0);
    assert.equal(cc(app).querySelectorAll('[data-execution-action]').length,0);
    assert.deepEqual(app.problems.filter(line=>!/Failed to load resource|404|429|503/.test(line)),[]);
  } finally {await app.close();}
});

test('Sniper Command Centre: unavailable providers are shown honestly and the scanner stays retryable, not frozen', async () => {
  const app=await bootApp({world:{browserDeriv:'down',cloudDeriv:'down',yahoo:'down'}});
  try {
    await app.enter();await app.open('automation');
    await app.waitFor(()=>cc(app),'Command Centre mounted');
    /* honest unavailable state: no live quotes, and the market-data summary says so */
    await app.waitFor(()=>/current quotes/.test(cc(app).textContent)&&!/SCANNING/.test(cc(app).querySelector('.scc-context')?.textContent||''),'scan finished with providers down');
    assert.match(cc(app).textContent,/0 \/ \d+ current quotes/,'no quote is invented when providers are down');
    /* per-instrument diagnostics name the failure instead of freezing */
    app.click(ccNav(app,'Market Scanner'));
    await app.waitFor(()=>cc(app).querySelectorAll('.scc-diagnostics li').length>0,'scanner diagnostics reported');
    assert.match(cc(app).querySelector('.scc-diagnostics').textContent,/UNAVAILABLE|failed|unavailable|timed out|down/i);
    const scanNow=[...cc(app).querySelectorAll('button')].find(b=>b.textContent.trim()==='Scan now');
    assert.ok(scanNow&&scanNow.disabled===false,'Scan now stays available after failures');
    app.click(scanNow);
    await app.waitFor(()=>{const b=[...cc(app).querySelectorAll('button')].find(x=>x.textContent.trim()==='Scan now');return b&&b.disabled===false&&cc(app).querySelectorAll('.scc-diagnostics li').length>0;},'retry settles and stays available');
    assert.match(cc(app).textContent,/current quotes|UNAVAILABLE/);
    assert.deepEqual(app.problems.filter(line=>!/Failed to load resource|404|429|503/.test(line)),[]);
  } finally {await app.close();}
});

/* ------------------------------------------------------------------ sign-in broker connection (18 Dec redesign)
   The real page, PC-local origin, a broker-shaped stand-in for the local MT5 bridge. Every status on the
   sign-in screen must come from the bridge's replies; nothing is CONNECTED before it verifies. */
const signInBridge = ({ mode = 'demo', login = null } = {}) => { const base = exnessBridge({}); const frames = []; return Object.assign((frame, page) => {
  frames.push(frame);
  if (frame.type === 'login' && login) return login(frame);
  const reply = base(frame, page);
  if (reply && (reply.type === 'logged' || reply.type === 'account') && mode === 'real') {
    return { ...reply, environment: 'real', trade_mode: 2, demo: false, session: { ...reply.session, environment: 'real' } };
  }
  if (reply && reply.type === 'symbols') return { type: 'symbols', symbols: [{ symbol: 'XAUUSDm' }, { symbol: 'EURUSDm' }, { symbol: 'US30m' }], count: 3 };
  return reply;
}, { frames }); };
async function signInExness(app, { mode = 'demo', consent = true, password = 'typed-by-the-test' } = {}) {
  const doc = app.doc;
  app.click(doc.getElementById('authTabMt5'));
  app.click(doc.getElementById(mode === 'real' ? 'authModeReal' : 'authModeDemo'));
  doc.getElementById('exnessLogin').value = '10000001';
  doc.getElementById('exnessServer').value = mode === 'real' ? 'Exness-MT5Real8' : 'Exness-MT5Trial8';
  doc.getElementById('exnessPass').value = password;
  if (consent) { const box = doc.getElementById('exnessSessionConsent'); box.checked = true; box.dispatchEvent(new app.window.Event('change', { bubbles: true })); }
  doc.getElementById('exnessForm').dispatchEvent(new app.window.Event('submit', { bubbles: true, cancelable: true }));
}
const statusOf = (app, key) => app.doc.querySelector('#authStatusPanel [data-status="' + key + '"]')?.textContent || '';
const verifyRow = (app, label) => { const dts = [...app.doc.querySelectorAll('#authVerifyRows dt')]; const dt = dts.find(d => d.textContent === label); return dt ? dt.nextElementSibling.textContent : null; };

test('sign-in: Exness DEMO verification shows broker facts, then Continue enters the workspace', async () => {
  const bridgeApi = signInBridge();
  const app = await bootApp({ origin: PC_ORIGIN, pcApi: liveScanApi, bridgeApi });
  try {
    const doc = app.doc;
    assert.equal(doc.getElementById('authExnessState').textContent, 'CONNECT BROKER');
    assert.equal(doc.getElementById('authDerivState').textContent, 'CONNECT BROKER', 'each broker has its own state');
    assert.equal(doc.getElementById('authContinueBtn').disabled, true);
    await app.waitFor(() => /^ONLINE/.test(statusOf(app, 'bridge')), 'the bridge health probe (no credentials)');
    assert.ok(bridgeApi.frames.every(f => f.type === 'ping'), 'opening the screen sends only a health ping');
    await signInExness(app);
    await app.waitFor(() => doc.getElementById('authExnessState').textContent === 'CONNECTED · VERIFIED', 'the verified Exness card');
    const login = bridgeApi.frames.find(f => f.type === 'login');
    assert.equal(login.environment, 'demo'); assert.equal(login.server, 'Exness-MT5Trial8');
    assert.equal(doc.getElementById('exnessPass').value, '', 'the password is cleared at once');
    assert.match(verifyRow(app, 'Account mode'), /^DEMO \(broker-reported\)/);
    assert.equal(verifyRow(app, 'MT5 account'), '••••0001');
    assert.equal(verifyRow(app, 'Server'), 'Exness-MT5Trial8');
    assert.equal(verifyRow(app, 'Free margin'), '1,000.00 USD');
    await app.waitFor(() => verifyRow(app, 'Instruments') === '3 visible in MT5', 'the instrument catalogue from the terminal');
    assert.equal(statusOf(app, 'terminal'), 'CONNECTED to Exness-MT5Trial8');
    assert.equal(statusOf(app, 'auth'), 'EXNESS DEMO · VERIFIED');
    assert.match(statusOf(app, 'sync'), /ago\)$/);
    assert.equal(statusOf(app, 'cloud'), 'NOT USED — this is the PC-local app');
    assert.equal(doc.getElementById('authConsent').dataset.state, 'USED');
    assert.equal(doc.getElementById('authActions').classList.contains('hidden'), false, 'Continue is on screen');
    assert.equal(doc.getElementById('authContinueBtn').disabled, false);
    assert.ok(!doc.getElementById('appShell').classList.contains('ready'), 'verification does not enter by itself');
    const audit = doc.getElementById('authAuditLog').textContent;
    assert.match(audit, /CONSENT_GIVEN/); assert.match(audit, /EXNESS_VERIFIED/);
    assert.doesNotMatch(audit, /typed-by-the-test|10000001/, 'no password or full account number in the audit log');
    app.click(doc.getElementById('authContinueBtn'));
    await app.waitFor(() => doc.getElementById('appShell').classList.contains('ready'), 'the workspace');
  } finally { await app.close(); }
});

test('sign-in: a REAL account is identified as REAL; DEMO selected against a REAL account is refused, never switched', async () => {
  const real = await bootApp({ origin: PC_ORIGIN, pcApi: liveScanApi, bridgeApi: signInBridge({ mode: 'real' }) });
  try {
    await signInExness(real, { mode: 'real' });
    await real.waitFor(() => real.doc.getElementById('authExnessState').textContent === 'CONNECTED · VERIFIED', 'the REAL card');
    assert.match(verifyRow(real, 'Account mode'), /^REAL/);
    assert.equal(statusOf(real, 'auth'), 'EXNESS REAL · VERIFIED');
    assert.equal(real.doc.getElementById('authModeReal').getAttribute('aria-checked'), 'true');
  } finally { await real.close(); }
  const mixed = await bootApp({ origin: PC_ORIGIN, pcApi: liveScanApi, bridgeApi: signInBridge({ mode: 'real' }) });
  try {
    await signInExness(mixed, { mode: 'demo' });
    await mixed.waitFor(() => mixed.doc.getElementById('authErr').style.display === 'block', 'the refusal');
    assert.notEqual(mixed.doc.getElementById('authExnessState').textContent, 'CONNECTED · VERIFIED');
    assert.equal(mixed.doc.getElementById('authContinueBtn').disabled, true);
    assert.equal(mixed.doc.getElementById('authModeDemo').getAttribute('aria-checked'), 'true', 'the selection is not switched to REAL');
  } finally { await mixed.close(); }
});

for (const [name, code, message, recovery] of [
  ['bad credentials', 'AUTHORIZATION_FAILED', 'MT5 rejected the account or password.', /investor password is view-only/],
  ['bad server', 'SERVER_MISMATCH', 'The terminal reports a different server.', /exact server name/],
  ['terminal disconnected', 'TERMINAL_UNAVAILABLE', 'MetaTrader 5 terminal is not running.', /Open MetaTrader 5/],
]) {
  test('sign-in: ' + name + ' is reported with a recovery step and no CONNECTED state', async () => {
    const app = await bootApp({ origin: PC_ORIGIN, pcApi: liveScanApi, bridgeApi: signInBridge({ login: () => ({ type: 'error', code, message, step: 'login' }) }) });
    try {
      await signInExness(app);
      await app.waitFor(() => app.doc.getElementById('authErr').style.display === 'block', 'the failure');
      assert.equal(app.doc.getElementById('authExnessState').textContent, 'NOT CONNECTED');
      assert.match(app.doc.getElementById('authRecovery').textContent, recovery);
      assert.match(app.doc.getElementById('authErr').textContent, new RegExp(message.replace('.', '\\.')), 'the bridge message itself stays visible');
      assert.ok(app.doc.getElementById('authErr').textContent.length < 200, 'short on the card');
      assert.match(app.doc.getElementById('mt5AuthResult').textContent, /never sends or authorizes an order/, 'the full text is under Connection details');
      assert.equal(app.doc.getElementById('authContinueBtn').disabled, true);
      assert.equal(app.doc.getElementById('exnessPass').value, '');
      assert.notEqual(statusOf(app, 'auth').includes('VERIFIED'), true);
    } finally { await app.close(); }
  });
}

test('sign-in: bridge not running → LOCAL MT5 BRIDGE OFFLINE and the start instructions', async () => {
  /* Nothing listens on the bridge port: every WebSocket fails to open (the Deriv feed is down too in this page). */
  const app = await bootApp({ origin: PC_ORIGIN, pcApi: liveScanApi, world: { browserDeriv: 'down' } });
  try {
    await signInExness(app);
    await app.waitFor(() => app.doc.getElementById('authErr').style.display === 'block', 'the failure', 20000);
    assert.equal(statusOf(app, 'bridge'), 'OFFLINE');
    assert.equal(statusOf(app, 'terminal'), 'UNKNOWN — bridge offline');
    assert.match(app.doc.getElementById('authRecovery').textContent, /START_ALL_LOCAL/);
    assert.equal(app.doc.getElementById('authContinueBtn').disabled, true);
    assert.notEqual(app.doc.getElementById('authExnessState').textContent, 'CONNECTED · VERIFIED');
  } finally { await app.close(); }
});

test('sign-in: a bridge that was not ready when the page opened is found by itself, without Refresh', async () => {
  let ready = false; const base = signInBridge();
  const bridgeApi = (frame, page) => frame.type === 'ping' && !ready ? { type: 'error', message: 'still starting' } : base(frame, page);
  const app = await bootApp({ origin: PC_ORIGIN, pcApi: liveScanApi, bridgeApi });
  try {
    const doc = app.doc, pill = doc.getElementById('authNetPill'), hint = doc.getElementById('authBridgeHint');
    await app.waitFor(() => pill.dataset.tone === 'err', 'the bridge problem');
    assert.equal(hint.classList.contains('hidden'), false, 'the one next step is shown');
    ready = true;
    await app.waitFor(() => pill.textContent === 'MT5 bridge ready', 'the automatic re-check', 15000);
    assert.match(statusOf(app, 'bridge'), /^ONLINE/); assert.equal(hint.classList.contains('hidden'), true);
  } finally { await app.close(); }
});

test('sign-in: the first DEMO/REAL choice keeps what was typed; a switch still clears it', async () => {
  const app = await bootApp({ origin: PC_ORIGIN, pcApi: liveScanApi, bridgeApi: signInBridge() });
  try {
    const doc = app.doc, ids = ['exnessLogin', 'exnessServer', 'exnessPass'], typed = ['10000001', 'Exness-MT5Trial8', 'typed-by-the-test'];
    const values = () => ids.map((id) => doc.getElementById(id).value);
    ids.forEach((id, i) => { doc.getElementById(id).value = typed[i]; });
    app.click(doc.getElementById('authModeDemo'));
    assert.deepEqual(values(), typed);
    app.click(doc.getElementById('authModeReal'));
    assert.deepEqual(values(), ['', '', ''], 'DEMO details are never reused for REAL');
  } finally { await app.close(); }
});

test('sign-in: no login is sent without consent, after the 4-minute window, or after revoke', async () => {
  const bridgeApi = signInBridge();
  const app = await bootApp({ origin: PC_ORIGIN, pcApi: liveScanApi, bridgeApi });
  try {
    const doc = app.doc, logins = () => bridgeApi.frames.filter(f => f.type === 'login').length;
    await signInExness(app, { consent: false });
    await app.waitFor(() => doc.getElementById('authErr').style.display === 'block', 'the consent refusal');
    assert.match(doc.getElementById('authErr').textContent, /authorization first/);
    assert.equal(logins(), 0);
    /* Tick: 4:00 countdown starts; after four minutes it expires on its own. */
    const box = doc.getElementById('exnessSessionConsent');
    box.checked = true; box.dispatchEvent(new app.window.Event('change', { bubbles: true }));
    assert.equal(doc.getElementById('authConsent').dataset.state, 'ACTIVE');
    assert.equal(doc.getElementById('authConsentTimer').textContent, '4:00');
    app.advanceClock(90_000); app.runIntervals(1000);
    assert.equal(doc.getElementById('authConsentTimer').textContent, '2:30');
    app.advanceClock(150_001); app.runIntervals(1000);
    assert.equal(doc.getElementById('authConsent').dataset.state, 'EXPIRED');
    assert.equal(box.checked, false, 'the box is cleared when the window ends');
    doc.getElementById('exnessPass').value = 'again';
    doc.getElementById('exnessForm').dispatchEvent(new app.window.Event('submit', { bubbles: true, cancelable: true }));
    await new Promise(r => setTimeout(r, 30));
    assert.match(doc.getElementById('authErr').textContent, /expired/);
    assert.equal(logins(), 0);
    /* Revoke ends a fresh window immediately. */
    box.checked = true; box.dispatchEvent(new app.window.Event('change', { bubbles: true }));
    app.click(doc.getElementById('authConsentRevoke'));
    assert.equal(doc.getElementById('authConsent').dataset.state, 'REVOKED');
    doc.getElementById('exnessForm').dispatchEvent(new app.window.Event('submit', { bubbles: true, cancelable: true }));
    await new Promise(r => setTimeout(r, 30));
    assert.equal(logins(), 0);
    assert.match(doc.getElementById('authAuditLog').textContent, /CONSENT_REVOKED[\s\S]*CONSENT_EXPIRED/);
  } finally { await app.close(); }
});

test('sign-in: revoking after verification disconnects; changing DEMO/REAL disconnects; a new page starts unverified', async () => {
  const app = await bootApp({ origin: PC_ORIGIN, pcApi: liveScanApi, bridgeApi: signInBridge() });
  try {
    const doc = app.doc;
    await signInExness(app);
    await app.waitFor(() => doc.getElementById('authExnessState').textContent === 'CONNECTED · VERIFIED', 'the verified card');
    app.click(doc.getElementById('authConsentRevoke'));
    await app.waitFor(() => doc.getElementById('authExnessState').textContent === 'CONNECT BROKER', 'disconnected by revoke');
    assert.equal(doc.getElementById('authContinueBtn').disabled, true);
    await signInExness(app);
    await app.waitFor(() => doc.getElementById('authExnessState').textContent === 'CONNECTED · VERIFIED', 'verified again').catch(e => { throw new Error(e.message + ' err=' + doc.getElementById('authErr').textContent + ' consent=' + doc.getElementById('authConsent').dataset.state + ' state=' + doc.getElementById('authExnessState').textContent); });
    app.click(doc.getElementById('authModeReal'));
    await app.waitFor(() => doc.getElementById('authExnessState').textContent === 'CONNECT BROKER', 'a mode change is a disconnect, not a switch');
    assert.equal(doc.getElementById('authContinueBtn').disabled, true);
  } finally { await app.close(); }
  const fresh = await bootApp({ origin: PC_ORIGIN, pcApi: liveScanApi, bridgeApi: signInBridge() });
  try {
    assert.equal(fresh.doc.getElementById('authExnessState').textContent, 'CONNECT BROKER', 'a refresh never restores a CONNECTED state without the bridge');
    assert.equal(fresh.doc.getElementById('authConsent').dataset.state, 'NONE');
  } finally { await fresh.close(); }
});

test('sign-in on Cloudflare: honest PC-only Exness status, Deriv selected, no bridge contact', async () => {
  const app = await bootApp({ origin: HOSTED_ORIGIN });
  try {
    const doc = app.doc;
    await app.waitFor(() => doc.getElementById('authExnessState').textContent === 'PC-LOCAL ONLY', 'the hosted status');
    assert.match(statusOf(app, 'bridge'), /^NOT REACHABLE FROM CLOUD — open 127\.0\.0\.1:8788\/app/);
    assert.equal(statusOf(app, 'terminal'), 'NOT VISIBLE FROM CLOUD');
    assert.match(statusOf(app, 'cloud'), /^ONLINE/);
    assert.equal(doc.getElementById('authTabDeriv').getAttribute('aria-selected'), 'true');
    assert.equal(doc.getElementById('authDerivState').textContent, 'CONNECT BROKER');
    assert.equal(doc.getElementById('exnessLogin').disabled, true);
    assert.match(doc.getElementById('authEnvLine').textContent, /Cloudflare page/);
    assert.ok(!app.sockets.some(s => /:878[78]/.test(s.url)), 'no socket to a PC bridge');
  } finally { await app.close(); }
});

test('PC app, Sniper table and detail: a WAIT reading offers no entry, stop or target', async () => {
  /* /api/signals/scan keeps the structural levels it measured for a direction the signal gates
     withheld (server/lib/gateddecision.js), and the Sniper table used to print them beside the
     WAIT badge as if they were a plan. A WAIT is a reading, not a setup: no level is shown. */
  const waitWithLevels = (symbol) => ({
    latest_candle_time: nowSec(), symbol, signal: 'WAIT', bias: 'bullish', confidence: 45, data_ok: true,
    entry: 1.085, stop_loss: 1.083, tp1: 1.089, tp2: 1.091, rrr: 2,
    structural_stop: 1.083, structural_target: 1.089,
    tf: 'MTF 1m/5m/1h', model: 'technical', source: 'Deriv public candles',
    wait_reason: 'GATE_BLOCKED', wait_detail: 'BUY withheld by the signal gates: RR below minimum.',
    votes: '1m and 5m with 1h written by the test',
    gates: {
      engine: 'signal-gates-v1', actionable: false, actionability: 'BLOCKED', verdict: 'WAIT', confluence_verdict: 'BUY',
      headline: 'WAIT — BUY blocked', reasons: ['RR_BELOW_MIN'], failed: [{ gate: 'rr', code: 'RR_BELOW_MIN', detail: 'RR below minimum.' }],
      context_frame: '15m', min_rr: 1.5
    }
  });
  const pcApi = (path, body) => {
    if (path === '/api/health') return { status: 200, body: { ok: true } };
    if (path === '/api/signals/scan') return { status: 200, body: { results: body.symbols.map((symbol) => waitWithLevels(symbol)) } };
    return null;
  };
  const app = await bootApp({ origin: PC_ORIGIN, pcApi });
  try {
    await app.enter();
    await app.open('sniper');
    const doc = app.doc;
    app.click(doc.getElementById('sniperPickerToggle'));
    const rowOf = (symbol) => { const box = doc.querySelector('[data-sniper-watch="' + symbol + '"]'); return box ? box.closest('tr') : null; };
    const cells = (symbol) => [...rowOf(symbol).children].map((td) => td.textContent);
    await app.waitFor(() => rowOf('EUR/USD') && cells('EUR/USD')[2] === 'WAIT', 'the selected-markets table lists EUR/USD with its WAIT reading');
    /* Columns: Notify, Market, Signal, Confidence, Timeframe, Entry, SL, TP1, Source, View. */
    assert.equal(cells('EUR/USD')[2], 'WAIT');
    assert.equal(cells('EUR/USD')[5], '—', 'no entry reference beside a WAIT');
    assert.equal(cells('EUR/USD')[6], '—', 'no stop beside a WAIT');
    assert.equal(cells('EUR/USD')[7], '—', 'no target beside a WAIT');

    app.click(doc.querySelector('[data-sniper-view="EUR/USD"]'));
    const detail = doc.getElementById('sniperSelectedDetail');
    await app.waitFor(() => /no entry, stop or target is shown/.test(detail.textContent), 'the detail says why the tiles are empty');
    const tiles = [...detail.querySelectorAll('.az-tile')].map((tile) => [tile.querySelector('.k').textContent, tile.querySelector('.v').textContent]);
    assert.deepEqual(tiles.map(([k]) => k), ['ENTRY REFERENCE', 'STOP LOSS', 'TP1', 'TP2 / EXIT']);
    assert.deepEqual(tiles.map(([, v]) => v), ['—', '—', '—', '—'], 'the detail tiles carry no plan');
    assert.deepEqual(app.problems, []);
  } finally { await app.close(); }
});
