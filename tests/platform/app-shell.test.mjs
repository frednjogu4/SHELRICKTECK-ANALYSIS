/*
 * App shell — generic frontend stability checks.
 *
 * Scope: page-level behaviour only (startup guard, <noscript>, connectivity
 * notices, service-worker registration errors, navigation semantics, keeping
 * client-held AI keys away from the Cloudflare host, and which pages may ask
 * the PC bridge's app server for its settings).
 *
 * The hosted-mode test boots the real application bundle in jsdom on a
 * *.workers.dev address and wires its fetch() to the real Worker code with
 * upstream providers that always FAIL. WebSocket is a stub that never
 * connects. No market data, balance or connection success is fabricated, no
 * broker is contacted, and no assertion looks at an analysis result.
 */
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { JSDOM, VirtualConsole } from 'jsdom';
import { initConnectivityNotices, registerServiceWorker, removeAiKeyHeaders } from '../../src/resilience.js';
import { createReadOnlyWorker } from '../../cloudflare/worker.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const indexHtml = readFileSync(join(root, 'index.html'), 'utf8');
const MODULE_TAG = '<script type="module" src="/src/main.js"></script>';

/* ---------------------------------------------------------------- resilience.js */

test('removeAiKeyHeaders strips every x-ai-* header and nothing else', () => {
  const headers = {
    'content-type': 'application/json', 'x-aurum-user': 'local',
    'x-ai-claude': 'k1', 'X-AI-OpenAI': 'k2', 'x-ai-perplexity': 'k3', 'x-ai-future-engine': 'k4', 'x-airline': 'keep'
  };
  const result = removeAiKeyHeaders(headers);
  assert.equal(result, headers, 'the same object is returned');
  assert.deepEqual(headers, { 'content-type': 'application/json', 'x-aurum-user': 'local', 'x-airline': 'keep' });
  assert.equal(removeAiKeyHeaders(null), null);
  assert.equal(removeAiKeyHeaders(undefined), undefined);
  assert.deepEqual(removeAiKeyHeaders({}), {});
});

test('connectivity notices report the device state and never claim a feed or broker is connected', () => {
  const win = new EventTarget();
  win.navigator = { onLine: true };
  const toasts = [];
  assert.equal(initConnectivityNotices({ toast: (...args) => toasts.push(args), win }), true);
  assert.equal(toasts.length, 0, 'nothing is shown while the device is online');

  win.dispatchEvent(new Event('offline'));
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0][0], 'You are offline');
  assert.equal(toasts[0][2], 'warn');

  win.dispatchEvent(new Event('online'));
  assert.equal(toasts.length, 2);
  assert.equal(toasts[1][2], 'ok');
  for (const [title, message] of toasts) {
    assert.doesNotMatch(title + ' ' + message, /\b(broker|account|deriv|exness|mt5)\b/i, 'device connectivity is not a broker status');
    assert.doesNotMatch(title + ' ' + message, /\b(feed|data) (is )?(connected|live)\b/i, 'no data-feed success is claimed');
  }
});

test('a page that starts offline says so once', () => {
  const win = new EventTarget();
  win.navigator = { onLine: false };
  const toasts = [];
  initConnectivityNotices({ toast: (...args) => toasts.push(args), win });
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0][0], 'You are offline');
});

test('connectivity notices need a window and a toast function', () => {
  assert.equal(initConnectivityNotices({ toast: null, win: new EventTarget() }), false);
  assert.equal(initConnectivityNotices({ toast: () => {}, win: null }), false);
});

test('a failed service-worker registration is reported, not swallowed', async () => {
  const warnings = [];
  const nav = { serviceWorker: { register: async () => { throw new Error('bad MIME type'); } } };
  const result = await registerServiceWorker({ nav, loc: { protocol: 'https:' }, warn: (...args) => warnings.push(args) });
  assert.equal(result, null);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0][0], /Service worker registration failed/);
  assert.equal(warnings[0][1], 'bad MIME type');
});

test('the service worker is registered at /sw.js on http(s) only', async () => {
  const registered = [];
  const nav = { serviceWorker: { register: async (url) => { registered.push(url); return { scope: '/' }; } } };
  const registration = await registerServiceWorker({ nav, loc: { protocol: 'https:' }, warn: () => assert.fail('no warning expected') });
  assert.deepEqual(registration, { scope: '/' });
  assert.deepEqual(registered, ['/sw.js']);

  assert.equal(registerServiceWorker({ nav, loc: { protocol: 'file:' } }), null);
  assert.equal(registerServiceWorker({ nav: {}, loc: { protocol: 'https:' } }), null);
  assert.equal(registered.length, 1);
});

/* ---------------------------------------------------------------- index.html */

test('Exness ticket drives a mode-matched preview and explicitly confirmed manual order', () => {
  const entry = readFileSync(join(root, 'src', 'main.js'), 'utf8');
  const start = entry.indexOf('async function placeMt5ManualOrder(');
  const end = entry.indexOf('async function placeOrder(){', start);
  assert.ok(start >= 0 && end > start, 'MT5 manual order handler exists');
  const mt5Handler = entry.slice(start, end);
  assert.match(mt5Handler, /previewBridgeOrder/);
  assert.match(mt5Handler, /placeBridgeOrder/);
  assert.match(mt5Handler, /manualConfirmed:true/);
  assert.match(mt5Handler, /askConfirm\(/);
  assert.match(mt5Handler, /REAL MONEY/);
  assert.doesNotMatch(entry, /const mt5ReadOnly=state\.broker\?\.type==='mt5'/);
  const bridgeClient = readFileSync(join(root, 'src', 'bridge.js'), 'utf8');
  // The engine flag follows the release: an analysis-only release must not even arm the client engine.
  const releasePolicy = JSON.parse(readFileSync(join(root, 'server', 'lib', 'release_policy.json'), 'utf8'));
  assert.match(bridgeClient, releasePolicy.executionAvailable === true ? /const MT5_MANUAL_ORDER_EXECUTION_ENABLED = true/ : /const MT5_MANUAL_ORDER_EXECUTION_ENABLED = false/);
});

test('live MT5 positions refresh periodically and refresh immediately when the app becomes active', () => {
  const entry = readFileSync(join(root, 'src', 'main.js'), 'utf8');
  assert.match(entry, /const MT5_SNAPSHOT_REFRESH_MS\s*=\s*15000/);
  assert.match(entry, /setInterval\(scheduleMt5SnapshotRefresh,MT5_SNAPSHOT_REFRESH_MS\)/);
  assert.match(entry, /window\.addEventListener\('focus',scheduleMt5SnapshotRefresh\)/);
  assert.match(entry, /window\.addEventListener\('pageshow',scheduleMt5SnapshotRefresh\)/);
  assert.match(entry, /document\.addEventListener\('visibilitychange',[\s\S]*?visibilityState==='visible'[\s\S]*?scheduleMt5SnapshotRefresh/);
  assert.match(entry, /case 'portfolio': renderPortfolio\(\); scheduleMt5SnapshotRefresh\(\); break/);
  assert.match(entry, /epoch!==mt5SnapshotEpoch/);
  assert.match(entry, /auto-refresh every '\+Math\.round\(MT5_SNAPSHOT_REFRESH_MS\/1000\)/);
});

test('index.html keeps one valid manifest link, a <noscript> notice and the module entry', () => {
  assert.equal((indexHtml.match(/<link rel="manifest"/g) || []).length, 1);
  assert.doesNotMatch(indexHtml, /<meta name="manifest"/, 'a <meta> element cannot link a manifest');
  assert.match(indexHtml, /<noscript>[\s\S]*JavaScript[\s\S]*<\/noscript>/);
  assert.equal(indexHtml.split(MODULE_TAG).length - 1, 1, 'the module entry tag is present exactly once and unchanged');
  assert.ok(indexHtml.indexOf('id=\'startupNotice\'') < indexHtml.indexOf(MODULE_TAG) && indexHtml.includes("bar.id='startupNotice'"), 'the startup guard is defined before the application module');
});

test('the page Content-Security-Policy keeps its restrictive baseline', () => {
  const match = indexHtml.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/);
  assert.ok(match, 'CSP meta tag present');
  const policy = match[1];
  assert.match(policy, /default-src 'self'/);
  assert.match(policy, /object-src 'none'/);
  assert.match(policy, /base-uri 'self'/);
  assert.doesNotMatch(policy, /'unsafe-eval'/);
  const directive = (name) => (policy.split(';').map((part) => part.trim()).find((part) => part.startsWith(name + ' ')) || '').split(/\s+/).slice(1);
  for (const name of ['script-src', 'connect-src', 'frame-src']) {
    for (const source of directive(name)) {
      assert.notEqual(source, '*', `${name} must not allow every origin`);
      assert.doesNotMatch(source, /^(https?|wss?):$/, `${name} must not allow a whole scheme`);
      assert.doesNotMatch(source, /^(http|ws):\/\//, `${name} must not allow plaintext origins`);
    }
  }
});

function guardScript() {
  const before = indexHtml.slice(0, indexHtml.indexOf(MODULE_TAG));
  const start = before.lastIndexOf('<script>');
  assert.ok(start > 0, 'startup guard script found');
  return before.slice(start);
}

function loadGuard({ started }) {
  const timers = [];
  const dom = new JSDOM('<!doctype html><html><body><p>static page</p>' + guardScript() + '</body></html>', {
    runScripts: 'dangerously',
    url: 'https://aurum-test.workers.dev/',
    beforeParse(window) {
      window.setTimeout = (fn, delay) => { timers.push({ fn, delay }); return timers.length; };
    }
  });
  return new Promise((resolveLoaded) => {
    dom.window.addEventListener('load', () => {
      if (started) dom.window.__aurumAppStarted = true;
      resolveLoaded({ dom, timers });
    });
  });
}

test('startup guard: a page whose application never started shows one reload notice', async () => {
  const { dom, timers } = await loadGuard({ started: false });
  const doc = dom.window.document;
  assert.equal(timers.length, 1, 'the check is scheduled after load');
  assert.ok(timers[0].delay >= 1000, 'the application gets time to start first');
  assert.equal(doc.getElementById('startupNotice'), null, 'nothing is shown before the check runs');

  timers[0].fn();
  const notice = doc.getElementById('startupNotice');
  assert.ok(notice, 'the notice is shown');
  assert.equal(notice.getAttribute('role'), 'alert');
  assert.match(notice.textContent, /did not start correctly/);
  const button = notice.querySelector('button');
  assert.ok(button, 'a reload control is offered');
  assert.equal(button.type, 'button');
  assert.equal(typeof button.onclick, 'function');

  timers[0].fn();
  assert.equal(doc.querySelectorAll('#startupNotice').length, 1, 'the notice is never duplicated');
  dom.window.close();
});

test('startup guard: a page whose application started shows nothing', async () => {
  const { dom, timers } = await loadGuard({ started: true });
  timers[0].fn();
  assert.equal(dom.window.document.getElementById('startupNotice'), null);
  dom.window.close();
});

/* ---------------------------------------------------------------- hosted mode, real bundle */

const HOSTED_ORIGIN = 'https://aurum-test.workers.dev';
const TEST_KEYS = { claude: 'TEST-CLAUDE-KEY-VALUE', openai: 'TEST-OPENAI-KEY-VALUE', perplexity: 'TEST-PPLX-KEY-VALUE' };
let bundleCode = '';

before(async () => {
  const bundle = await build({
    // Test-only access to the real async chart task, never included in a build.
    stdin: { contents: readFileSync(join(root,'src','main.js'),'utf8') + '\nwindow.__goldChartTest={refresh:refreshGoldChart,state:()=>({busy:goldChartBusy,reload:goldChartReload,rows:goldChartRows.length,error:goldChartError})};window.__goldAsyncTest={analysis:gate=>{goldDerivFallback=()=>gate;state.settings.goldSource="deriv";return runGoldAnalysis();},news:()=>refreshGoldNews(true),state:()=>({analysisBusy:goldAnalysisBusy,newsBusy:goldNewsBusy,hasAnalysis:!!state.goldAnalysis,newsAt:goldNewsAt})};window.__marketStateTest={refresh:()=>{msView.sym="EUR/USD";return msLoad({force:true});},state:()=>({busy:msView.busy,readings:Object.keys(msView.readings).length})};', resolveDir: join(root,'src'), sourcefile:'main.js' },
    bundle: true, write: false, format: 'iife',
    absWorkingDir: root, define: { 'import.meta.env': '{}', 'process.env.NODE_ENV': '"production"' }, logLevel: 'silent'
  });
  bundleCode = bundle.outputFiles[0].text;
});

/* Boots the real application bundle in jsdom. By default the page is served
   from a Cloudflare host and its same-origin requests are answered by the real
   Worker code; { origin, offlineApi: true } boots it as the PC-local app with
   no API server reachable. */
/* `localConfig`, when given, answers GET /local-config on the page's own
   origin with { status, body }: an object is sent as JSON, a string as plain
   text. It stands in for the PC bridge's app server, which is not the API, so
   it answers even when `offlineApi` is set. */
async function bootHostedApp({ origin = HOSTED_ORIGIN, hash = '', canvasStub = false, offlineApi = false, localConfig = null, savedSession = null, historyReply = null, newsReply = null, healthReply = null } = {}) {
  const worker = createReadOnlyWorker({
    requestImpl: async () => { throw new Error('stub provider is offline'); },
    fetchImpl: async () => { throw new Error('stub provider is offline'); },
    log: () => {}
  });
  const allow = { limit: async () => ({ success: true }) };
  const env = { AURUM_SIGNAL_LIMITER: allow, AURUM_MARKET_LIMITER: allow, ASSETS: { fetch: async () => new Response('shell') } };

  const problems = [];
  const requests = [];
  const sockets = [];
  const socketLog = [];
  let closing = false;
  const consoleLines = new VirtualConsole();
  consoleLines.on('jsdomError', (error) => problems.push('jsdomError: ' + ((error.detail && error.detail.stack) || error.message)));
  consoleLines.on('error', (...args) => problems.push('console.error: ' + args.join(' ')));

  /* Function replacement: a string replacement would expand `$&`-style sequences inside the bundle. */
  const html = indexHtml.replace(MODULE_TAG, () => '<script>' + bundleCode + '</' + 'script>');
  assert.ok(!html.includes(MODULE_TAG), 'module tag replaced by the bundle');

  const dom = new JSDOM(html, {
    runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole: consoleLines, url: origin + '/' + hash,
    beforeParse(window) {
      window.matchMedia = (query) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
      window.Element.prototype.scrollIntoView = function () {};
      window.scrollTo = function () {};
      /* jsdom has no canvas. Pages that draw charts get an inert 2D context (draws nothing, measures 0). */
      if (canvasStub) {
        const inert = new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => 0 : k === 'then' ? undefined : inert), apply: () => inert, set: () => true });
        window.HTMLCanvasElement.prototype.getContext = function () { return inert; };
        window.HTMLCanvasElement.prototype.toDataURL = function () { return 'data:,'; };
      }
      window.localStorage.setItem('aurum_aikeys', JSON.stringify(TEST_KEYS));
      if(savedSession)window.localStorage.setItem('aurum_session',JSON.stringify(savedSession));
      /* A socket that never connects by itself: no feed, no ticks, no
         authorisation. A test may open it and hand it a message through
         socketLog to exercise the page's own handlers. */
      window.WebSocket = function (url) {
        sockets.push(String(url));
        const entry = { url: String(url), socket: this, sent: [] };
        socketLog.push(entry);
        this.readyState = 0;
        this.send = (data) => { entry.sent.push(String(data)); };
        this.close = () => { this.readyState = 3; };
        this.addEventListener = () => {};
        this.removeEventListener = () => {};
      };
      /* Same-origin requests are answered by the real Worker code; anything else has no network. */
      window.fetch = async (input, init = {}) => {
        const url = new URL(String(input), origin);
        const headers = {};
        for (const [name, value] of Object.entries(init.headers || {})) headers[name.toLowerCase()] = String(value);
        const record = { path: url.pathname, origin: url.origin, method: init.method || 'GET', headers, status: null };
        requests.push(record);
        if (localConfig && url.origin === origin && url.pathname === '/local-config') {
          const answer = await localConfig();
          const asText = typeof answer.body === 'string';
          record.status = answer.status;
          if (closing) return new Promise(() => {});
          return new Response(asText ? answer.body : JSON.stringify(answer.body), {
            status: answer.status, headers: { 'content-type': asText ? 'text/plain; charset=utf-8' : 'application/json' }
          });
        }
        // Deliberately allow this reply to complete even after close, to prove
        // the application (not a mock withholding responses) owns disposal.
        if(healthReply && url.origin===origin && url.pathname==='/api/health'){
          const response=await healthReply();record.status=response.status;return response;
        }
        if(newsReply && url.origin===origin && url.pathname==='/api/news/feed')return newsReply();
        if(historyReply && url.origin===origin && url.pathname==='/api/history/candles')return historyReply();
        if (offlineApi || url.origin !== origin) throw new TypeError('network is disabled in tests');
        const response = await worker.fetch(new Request(url, { method: record.method, headers: { ...headers, origin }, body: init.body }), env);
        record.status = response.status;
        /* Once the test is tearing the page down, leave late requests pending
           so application code never resumes against a closed document. */
        if (closing) return new Promise(() => {});
        return response;
      };
    }
  });
  const { window } = dom;
  const doc = window.document;
  const click = (el) => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  const waitFor = async (condition, label, timeoutMs = 5000) => {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      if (condition()) return;
      if (Date.now() > deadline) throw new Error('timed out waiting for: ' + label + '\n' + problems.join('\n'));
      await new Promise((r) => setTimeout(r, 25));
    }
  };
  /* Teardown: stop answering requests, let already-resumed application code
     finish its current microtasks, then close the window (which cancels the
     page's timers). */
  const close = async () => {
    closing = true;
    await new Promise((r) => setTimeout(r, 50));
    window.close();
  };
  return { window, doc, click, waitFor, close, requests, sockets, socketLog, problems };
}

test('hosted mode: the app starts cleanly against the Worker even when every upstream provider is down', async () => {
  const app = await bootHostedApp();
  try {
    await app.waitFor(() => app.window.__aurumAppStarted === true, 'application start marker');
    await app.waitFor(() => app.requests.some((r) => r.path === '/api/health' && r.status === 200), 'health check');
    assert.equal(app.doc.getElementById('startupNotice'), null);
    assert.ok(!app.doc.querySelector('#authScreen').classList.contains('hidden'), 'the connect screen is shown');
    assert.deepEqual(app.problems, [], 'no uncaught error and no console.error during startup');

    assert.ok(app.requests.length > 0);
    for (const request of app.requests) {
      assert.equal(request.origin, HOSTED_ORIGIN, `startup request to ${request.origin}${request.path} must be same-origin`);
    }
    for (const request of app.requests.filter((r) => /^\/api\/(deriv|risk|ctl)(\/|$)/.test(r.path))) {
      assert.equal(request.status, 403, `${request.method} ${request.path} is refused by the Worker`);
    }
    assert.deepEqual(app.sockets, [], 'no socket is opened before the user chooses to enter the app');
  } finally {
    await app.close();
  }
});

test('hosted mode: AI keys saved on the device are never sent to the Cloudflare host', async () => {
  const app = await bootHostedApp();
  try {
    await app.waitFor(() => app.window.__aurumAppStarted === true, 'application start marker');
    app.click(app.doc.querySelector('#guestBtn'));
    await app.waitFor(() => app.doc.querySelector('#appShell').classList.contains('ready'), 'app shell');

    app.doc.querySelector('#aiClaudeKey').value=TEST_KEYS.claude;
    app.doc.querySelector('#aiOpenaiKey').value=TEST_KEYS.openai;
    app.doc.querySelector('#aiPerpKey').value=TEST_KEYS.perplexity;
    app.click(app.doc.querySelector('#aiKeysSave'));
    assert.equal(app.window.localStorage.getItem('aurum_aikeys'),null);
    app.click(app.doc.querySelector('.nav-item[data-view="news"]'));
    await app.waitFor(() => app.doc.querySelector('#view-news').classList.contains('active'), 'news view');
    app.click(app.doc.querySelector('#newsBriefBtn'));
    await app.waitFor(() => app.requests.some((r) => r.path === '/api/news/expectations' && r.status !== null), 'the keyed request');

    const keyed = app.requests.find((r) => r.path === '/api/news/expectations');
    assert.equal(keyed.method, 'POST');
    assert.equal(keyed.headers['content-type'], 'application/json');
    const serialized = JSON.stringify(app.requests);
    for (const value of Object.values(TEST_KEYS)) {
      assert.doesNotMatch(serialized, new RegExp(value), 'a device-held AI key left the browser');
    }
    for (const request of app.requests) {
      assert.deepEqual(Object.keys(request.headers).filter((name) => name.startsWith('x-ai-')), [], `${request.method} ${request.path}`);
    }

    /* The unavailable route is reported to the user instead of failing silently. */
    await app.waitFor(() => /AI news briefs are unavailable on this hosted copy/.test(app.doc.querySelector('#newsAiBody').textContent), 'visible error state');
    assert.deepEqual(app.problems, []);
  } finally {
    await app.close();
  }
});

test('hosted Node: news never sends device keys, and the public-host API strips keys from other analysis requests', async () => {
  const app = await bootHostedApp({ origin:'https://audit.onrender.com', healthReply:()=>new Response(JSON.stringify({runtime:'render-readonly'}),{headers:{'content-type':'application/json'}}) });
  try {
    await app.waitFor(() => app.window.__aurumAppStarted === true, 'application start marker');
    app.click(app.doc.querySelector('#guestBtn'));
    await app.waitFor(() => app.doc.querySelector('#appShell').classList.contains('ready'), 'app shell');
    app.click(app.doc.querySelector('.nav-item[data-view="news"]'));
    await app.waitFor(() => /AI news briefs are unavailable on this hosted copy/.test(app.doc.querySelector('#newsAiBody').textContent), 'hosted notice');
    app.click(app.doc.querySelector('#newsBriefBtn'));
    app.doc.querySelector('#aiClaudeKey').value=TEST_KEYS.claude;
    app.doc.querySelector('#aiOpenaiKey').value=TEST_KEYS.openai;
    app.doc.querySelector('#aiPerpKey').value=TEST_KEYS.perplexity;
    app.click(app.doc.querySelector('#aiKeysSave'));
    await app.doc.querySelector('#newsBriefBtn').onclick();
    assert.equal(app.requests.some(r=>r.path==='/api/news/expectations'),false,'hosted Node is never asked to use AI');
    assert.match(app.doc.querySelector('#newsAiBody').textContent,/public news feed is keyless/);
    app.click(app.doc.querySelector('.nav-item[data-view="backtest"]'));
    await app.waitFor(() => app.requests.some(r=>r.path==='/api/orb/combined'), 'other analysis route');
    const orb=app.requests.find(r=>r.path==='/api/orb/combined');
    assert.deepEqual(Object.keys(orb.headers).filter(n=>n.startsWith('x-ai-')),[]);
    assert.deepEqual(app.problems,[]);
  } finally { await app.close(); }
});

test('a custom hosted domain is detected from health and never sends AI news keys; an unknown remote fails closed', async () => {
  for (const [runtime,expected] of [['render-readonly',/unavailable on this hosted copy/],['',/could not verify a PC-local API/]]) {
    const app=await bootHostedApp({origin:'https://public.example.test',healthReply:()=>runtime?new Response(JSON.stringify({runtime}),{headers:{'content-type':'application/json'}}):new Response('{}',{status:503})});
    try {
      await app.waitFor(()=>app.window.__aurumAppStarted===true,'application start marker');
      await app.waitFor(()=>expected.test(app.doc.querySelector('#newsAiBody').textContent),'custom hosted notice');
      app.click(app.doc.querySelector('#guestBtn'));
      await app.waitFor(()=>app.doc.querySelector('#appShell').classList.contains('ready'),'app shell');
      app.doc.querySelector('#aiClaudeKey').value=TEST_KEYS.claude;
      app.click(app.doc.querySelector('#aiKeysSave'));
      await app.doc.querySelector('#newsBriefBtn').onclick();
      assert.equal(app.requests.some(r=>r.path==='/api/news/expectations'),false);
      assert.deepEqual(app.requests.flatMap(r=>Object.keys(r.headers)).filter(n=>n.startsWith('x-ai-')),[]);
      assert.deepEqual(app.problems,[]);
    } finally { await app.close(); }
  }
});

test('hosted mode: navigation marks the current view and the menu button reports its state', async () => {
  const app = await bootHostedApp();
  try {
    await app.waitFor(() => app.window.__aurumAppStarted === true, 'application start marker');
    app.click(app.doc.querySelector('#guestBtn'));
    await app.waitFor(() => app.doc.querySelector('#appShell').classList.contains('ready'), 'app shell');

    app.click(app.doc.querySelector('.nav-item[data-view="settings"]'));
    const current = app.doc.querySelectorAll('.nav-item[aria-current="page"]');
    assert.equal(current.length, 1, 'exactly one navigation item is current');
    assert.equal(current[0].dataset.view, 'settings');
    assert.ok(current[0].classList.contains('active'));

    const menu = app.doc.querySelector('#hamburger');
    assert.equal(menu.getAttribute('aria-controls'), 'sidebar');
    assert.equal(menu.getAttribute('aria-expanded'), 'false');
    app.click(menu);
    assert.equal(menu.getAttribute('aria-expanded'), 'true');
    assert.ok(app.doc.querySelector('#sidebar').classList.contains('open'));
    app.click(app.doc.querySelector('#scrim'));
    assert.equal(menu.getAttribute('aria-expanded'), 'false');
    assert.deepEqual(app.problems, []);
  } finally {
    await app.close();
  }
});

test('hosted mode: losing and regaining the network connection is announced in the live region', async () => {
  const app = await bootHostedApp();
  try {
    await app.waitFor(() => app.window.__aurumAppStarted === true, 'application start marker');
    const region = app.doc.querySelector('#toasts');
    assert.equal(region.getAttribute('aria-live'), 'polite');
    assert.doesNotMatch(region.textContent, /offline/i);

    app.window.dispatchEvent(new app.window.Event('offline'));
    assert.match(region.textContent, /You are offline/);
    app.window.dispatchEvent(new app.window.Event('online'));
    assert.match(region.textContent, /Network connection restored/);
    assert.deepEqual(app.problems, []);
  } finally {
    await app.close();
  }
});

/* ------------------------------------------------------------ hosted live prices */

const PUBLIC_FEED = 'wss://api.derivws.com/trading/v1/options/ws/public';
/* The only request fields a read-only price subscription may carry. */
const PUBLIC_TICK_FIELDS = ['count', 'end', 'passthrough', 'req_id', 'style', 'subscribe', 'ticks_history'];

test('hosted mode: the viewer subscribes the built-in watchlist on the public feed and says "live" only after a real tick', async () => {
  const { INSTRUMENTS } = await import('../../server/lib/symbols.js');
  const expectedCodes = INSTRUMENTS.filter((instrument) => instrument.deriv).map((instrument) => instrument.deriv).sort();
  assert.ok(expectedCodes.length > 0);

  const app = await bootHostedApp();
  try {
    await app.waitFor(() => app.window.__aurumAppStarted === true, 'application start marker');
    app.click(app.doc.querySelector('#guestBtn'));
    await app.waitFor(() => app.socketLog.length === 1, 'the public price socket');
    const feed = app.socketLog[0];
    const label = () => app.doc.querySelector('#feedText').textContent;
    const dot = () => app.doc.querySelector('#feedDot').className;

    assert.equal(feed.url, PUBLIC_FEED);
    assert.match(label(), /connecting/);
    assert.equal(feed.sent.length, 0, 'nothing is sent before the socket is open');

    /* The socket opens: the page subscribes, but an open socket is not data. */
    feed.socket.readyState = 1;
    feed.socket.onopen();
    const sent = feed.sent.map((raw) => JSON.parse(raw));
    assert.deepEqual(sent.map((message) => message.ticks_history).sort(), expectedCodes, 'one subscription per built-in instrument that has a public feed');
    for (const message of sent) {
      assert.equal(message.subscribe, 1);
      for (const field of Object.keys(message)) assert.ok(PUBLIC_TICK_FIELDS.includes(field), `unexpected field "${field}" in a public price subscription`);
    }
    assert.equal(label(), 'Deriv feed · connecting…', 'an open socket alone is not reported as live');
    assert.equal(dot(), 'dot off', 'not shown as live before any tick');

    /* One tick message (placeholder value: this checks wiring, not prices). */
    const instrument = INSTRUMENTS.find((entry) => entry.deriv);
    const placeholder = 1.23456;
    const visibleText = () => {
      const copy = app.doc.body.cloneNode(true);
      copy.querySelectorAll('script, style, noscript').forEach((el) => el.remove());
      return copy.textContent;
    };
    const shown = placeholder.toFixed(instrument.d);
    assert.ok(!visibleText().includes(shown), 'no price on screen before a tick arrives');
    feed.socket.onmessage({ data: JSON.stringify({ tick: { symbol: instrument.deriv, quote: placeholder, epoch: Math.floor(Date.now() / 1000) } }) });
    assert.equal(label(), 'Deriv public feed · receiving ticks');
    assert.equal(dot(), 'dot live');
    assert.ok(visibleText().includes(shown), `the quote for ${instrument.s} is rendered on screen`);

    /* Entering the workspace also starts the first scan, which reads candle
       history over a connection of its own (src/derivhistory.js). The price
       stream stays one shared socket, and there is never a socket per request. */
    assert.equal(app.socketLog[0], feed, 'the price stream is the first connection');
    assert.ok(app.socketLog.length <= 2, 'one price stream and at most one candle-history connection');
    for (const entry of app.socketLog) assert.equal(entry.url, PUBLIC_FEED, 'both connections go to the Deriv public feed');
    for (const entry of app.socketLog.slice(1)) assert.deepEqual(entry.sent, [], 'a candle connection that never opened has sent nothing');
    assert.deepEqual(app.problems, []);
  } finally {
    await app.close();
  }
});

test('hosted mode: the top bar names the cloud viewer and the disabled broker proxy is not probed', async () => {
  const app = await bootHostedApp();
  try {
    await app.waitFor(() => app.window.__aurumAppStarted === true, 'application start marker');
    await app.waitFor(() => app.requests.some((r) => r.path === '/api/health' && r.status === 200), 'health check');
    assert.equal(app.doc.querySelector('#derivText').textContent, 'Cloud · view only');
    assert.match(app.doc.querySelector('#derivPill').title, /only in the PC app/);
    assert.equal(app.doc.querySelector('#aboutMode').textContent, 'Cloud viewer · read-only');
    assert.equal(app.doc.querySelector('#aboutTrading').textContent, 'Not available here · use the PC app');
    assert.deepEqual(app.requests.filter((r) => r.path.startsWith('/api/deriv')), [], 'no request to the broker proxy namespace');
    assert.deepEqual(app.problems, []);
  } finally {
    await app.close();
  }
});

test('hosted mode: nothing on screen tells the cloud user to start a local server or connect a bridge in this tab', async () => {
  const app = await bootHostedApp();
  try {
    await app.waitFor(() => app.window.__aurumAppStarted === true, 'application start marker');
    app.click(app.doc.querySelector('#guestBtn'));
    await app.waitFor(() => app.requests.some((r) => r.path === '/api/signals/scan' && r.status !== null), 'a scan request answered by the Worker');
    await new Promise((r) => setTimeout(r, 100));
    /* Visible text only: the inlined bundle itself contains the PC wording. */
    const visible = app.doc.body.cloneNode(true);
    visible.querySelectorAll('script, style, noscript').forEach((el) => el.remove());
    const text = visible.textContent;
    assert.ok(!text.includes('npm run api'), 'no "npm run api" instruction');
    assert.ok(!text.includes('not connected in this tab'), 'no "bridge is not connected in this tab" message');
    assert.deepEqual(app.problems, []);
  } finally {
    await app.close();
  }
});

/* ------------------------------------------------------------ PC-local app */

test('PC-local mode: same watchlist subscriptions as the cloud viewer, the proxy pill still reports the proxy, full-workspace labels', async () => {
  const { INSTRUMENTS } = await import('../../server/lib/symbols.js');
  const expectedCodes = INSTRUMENTS.filter((instrument) => instrument.deriv).map((instrument) => instrument.deriv).sort();

  const app = await bootHostedApp({ origin: 'http://127.0.0.1:8788', offlineApi: true });
  try {
    await app.waitFor(() => app.window.__aurumAppStarted === true, 'application start marker');
    await app.waitFor(() => app.doc.querySelector('#derivText').textContent === 'proxy · offline', 'proxy pill (no API server in this test, and the pill says so)');
    assert.equal(app.doc.querySelector('#aboutMode').textContent, 'Full workspace');
    assert.equal(app.doc.querySelector('#aboutTrading').textContent, 'Through the broker you connect in this app');

    app.click(app.doc.querySelector('#guestBtn'));
    /* Deriv sockets only: the sign-in screen's credential-free bridge health ping goes to the PC app's own host. */
    const derivLog = () => app.socketLog.filter((entry) => !/^ws:\/\/(127\.0\.0\.1|localhost|\[::1\]):878[78]\b/.test(String(entry.url)));
    await app.waitFor(() => derivLog().length === 1, 'the public price socket');
    const feed = derivLog()[0];
    assert.equal(feed.url, PUBLIC_FEED);
    feed.socket.readyState = 1;
    feed.socket.onopen();
    assert.deepEqual(feed.sent.map((raw) => JSON.parse(raw).ticks_history).sort(), expectedCodes, 'the same subscriptions as the cloud viewer');
    assert.equal(app.doc.querySelector('#feedText').textContent, 'Deriv feed · connecting…', 'an open socket alone is not reported as live');
    const instrument = INSTRUMENTS.find((entry) => entry.deriv);
    feed.socket.onmessage({ data: JSON.stringify({ tick: { symbol: instrument.deriv, quote: 1.23456, epoch: Math.floor(Date.now() / 1000) } }) });
    assert.equal(app.doc.querySelector('#feedText').textContent, 'Deriv live feed', 'live once a valid tick has arrived');
  } finally {
    await app.close();
  }
});

/* ---------------------------------------------------------------- bridge settings from the PC's own app server */

/* The page opened at http://127.0.0.1:8788 may ask the app server that served
   it for the bridge token and the Exness server name (GET /local-config), so
   the user need not copy them from bridge_token.txt. Every value below is
   written by the test; no bridge, broker or account is involved. */
const PC_APP = 'http://127.0.0.1:8788';
const HANDED_OVER = { bridgeToken: 'token-written-by-this-test', exnessServer: 'Server-Written-By-This-Test' };
const settingsRequests = (app) => app.requests.filter((request) => request.path === '/local-config');
const bridgeFields = (app) => ({
  token: app.doc.querySelector('#mt5Token').value,
  kept: app.window.sessionStorage.getItem('aurum_local_api_token'),
  servers: ['exnessServer', 'mt5Server'].map((id) => app.doc.getElementById(id).value)
});
const UNTOUCHED = { token: '', kept: null, servers: ['', ''] };
const started = async (app) => {
  await app.waitFor(() => app.window.__aurumAppStarted === true, 'application start marker');
  /* The request, if the page makes one, leaves while the script starts.
     Give its answer time to be used before looking at the fields. */
  await new Promise((r) => setTimeout(r, 100));
};

test('PC app on this PC: the bridge token offered by its own app server fills the empty field, for this tab only', async () => {
  const app = await bootHostedApp({ origin: PC_APP, offlineApi: true, localConfig: () => ({ status: 200, body: HANDED_OVER }) });
  try {
    await app.waitFor(() => app.doc.querySelector('#mt5Token').value !== '', 'the bridge token field');
    assert.deepEqual(bridgeFields(app), {
      token: HANDED_OVER.bridgeToken, kept: HANDED_OVER.bridgeToken, servers: [HANDED_OVER.exnessServer, HANDED_OVER.exnessServer]
    });
    assert.equal(app.window.localStorage.getItem('aurum_local_api_token'), null, 'not kept beyond the tab session');
    const asked = settingsRequests(app);
    assert.equal(asked.length, 1, 'asked once');
    assert.equal(asked[0].method, 'GET');
    assert.equal(asked[0].origin, PC_APP, 'asked of the server that served the page');
  } finally {
    await app.close();
  }
});

test('PC app on this PC: inspection waits for automatic local configuration without manual token entry', async () => {
  let releaseConfig = () => {};
  const configGate = new Promise((resolve) => { releaseConfig = resolve; });
  const app = await bootHostedApp({ origin: PC_APP, offlineApi: true, localConfig: async () => {
    await configGate;
    return { status: 200, body: HANDED_OVER };
  } });
  try {
    await app.waitFor(() => app.window.__aurumAppStarted === true, 'application start marker');
    await app.waitFor(() => settingsRequests(app).length === 1, 'pending local-config request');
    await new Promise((resolve) => setTimeout(resolve, 100));
    const signInField = app.doc.querySelector('#mt5AuthBridgeToken');
    const result = app.doc.querySelector('[data-identity="result"]');
    assert.equal(signInField.value, '', 'no manual sign-in token is needed');
    const before = app.socketLog.length;
    app.click(app.doc.querySelector('[data-identity="inspect"]'));
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(app.socketLog.length, before, 'no diagnostic socket opens while automatic configuration is pending');
    assert.doesNotMatch(result.textContent, /Automatic local configuration did not provide/);

    releaseConfig();
    await app.waitFor(() => app.doc.querySelector('#mt5Token').value === HANDED_OVER.bridgeToken, 'automatic token hydration');
    await app.waitFor(() => app.socketLog.length === before + 1, 'isolated identity socket');
    const entry = app.socketLog[before];
    assert.equal(entry.url, 'ws://127.0.0.1:8788');
    entry.socket.readyState = 1;
    entry.socket.onopen();
    assert.deepEqual(JSON.parse(entry.sent[0]), { id: 'identity-auth', type: 'auth', token: HANDED_OVER.bridgeToken });
    entry.socket.onmessage({ data: JSON.stringify({ id: 'identity-auth', type: 'auth_ok' }) });
    assert.deepEqual(JSON.parse(entry.sent[1]), { id: 'identity-read', type: 'diagnostics', token: HANDED_OVER.bridgeToken });
    entry.socket.onmessage({ data: JSON.stringify({ id: 'identity-read', type: 'diagnostics', diagnostics: {
      binding: { bound: true, account_masked: '••••6789', server: 'Exness-Mock' }, password: 'NEVER_RETURN_ME'
    } }) });
    await app.waitFor(() => result.textContent.includes('••••6789'), 'masked identity result');
    assert.equal(signInField.value, HANDED_OVER.bridgeToken, 'the sign-in field shows the automatic token (as dots)');
    assert.doesNotMatch(result.textContent, /token-written-by-this-test|NEVER_RETURN_ME/);
  } finally {
    releaseConfig();
    await app.close();
  }
});

test('PC app on this PC: an answer without a token fills in the server name only', async () => {
  const app = await bootHostedApp({ origin: PC_APP, offlineApi: true, localConfig: () => ({ status: 200, body: { bridgeToken: '', exnessServer: HANDED_OVER.exnessServer } }) });
  try {
    await app.waitFor(() => app.doc.getElementById('mt5Server').value !== '', 'the server field');
    await started(app);
    assert.deepEqual(bridgeFields(app), { token: '', kept: null, servers: [HANDED_OVER.exnessServer, HANDED_OVER.exnessServer] });
  } finally {
    await app.close();
  }
});

test('PC app on this PC: an answer that is not usable changes nothing and is not reported as an error', async () => {
  const answers = [
    ['the bridge without this route answers every unknown path with its status text', { status: 200, body: 'AURUM bridge is UP' }],
    ['a refusal is not used, whatever it carries', { status: 403, body: HANDED_OVER }],
    ['an empty answer', { status: 200, body: {} }]
  ];
  for (const [label, answer] of answers) {
    const app = await bootHostedApp({ origin: PC_APP, offlineApi: true, localConfig: () => answer });
    try {
      await started(app);
      assert.equal(settingsRequests(app).length, 1, label + ': asked once, not repeated');
      assert.deepEqual(bridgeFields(app), UNTOUCHED, label);
      assert.deepEqual(app.problems.filter((line) => /local-config|JSON|Unexpected token/i.test(line)), [], label);
    } finally {
      await app.close();
    }
  }
});

test('PC app on this PC: a bridge that is still starting is retried automatically and the page says so', async () => {
  let calls = 0;
  const app = await bootHostedApp({ origin: PC_APP, offlineApi: true, localConfig: () => (++calls === 1 ? { status: 502, body: {} } : { status: 200, body: HANDED_OVER }) });
  try {
    await started(app);
    assert.match(app.doc.querySelector('#mt5TokenAutoStatus').textContent, /not answering yet — retrying automatically/);
    assert.equal(app.doc.querySelector('#mt5TokenAutoRetry').classList.contains('hidden'), false, 'a manual retry is offered too');
    await app.waitFor(() => app.doc.querySelector('#mt5AuthBridgeToken').value === HANDED_OVER.bridgeToken, 'filled on the automatic retry', 5000);
    assert.equal(settingsRequests(app).length, 2);
    assert.match(app.doc.querySelector('#mt5TokenAutoStatus').textContent, /Filled automatically from this PC/);
  } finally {
    await app.close();
  }
});

test('PC app on this PC: a refused or empty answer is explained, not retried in a loop', async () => {
  const app = await bootHostedApp({ origin: PC_APP, offlineApi: true, localConfig: () => ({ status: 200, body: { bridgeToken: '' } }) });
  try {
    await started(app);
    assert.match(app.doc.querySelector('#mt5TokenAutoStatus').textContent, /did not hand over a token\. Restart with START_ALL_LOCAL\.bat/);
    await new Promise((r) => setTimeout(r, 2300));
    assert.equal(settingsRequests(app).length, 1);
  } finally {
    await app.close();
  }
});

test('only the page on this PC asks for the bridge settings: not the cloud site, not a phone on the home network, not another port', async () => {
  const elsewhere = [
    ['the Cloudflare site', HOSTED_ORIGIN, false],
    ['the PC app opened from a phone through the PC\'s network address', 'http://192.168.1.20:8788', true],
    ['the local API port', 'http://127.0.0.1:4100', true]
  ];
  for (const [label, origin, offlineApi] of elsewhere) {
    /* The stand-in would hand the token over; the page must not ask. */
    const app = await bootHostedApp({ origin, offlineApi, localConfig: () => ({ status: 200, body: HANDED_OVER }) });
    try {
      await started(app);
      assert.equal(settingsRequests(app).length, 0, label + ': no request for the settings');
      assert.deepEqual(bridgeFields(app), UNTOUCHED, label);
    } finally {
      await app.close();
    }
  }
});


test('saved guest session restores only after all Sniper state initializes; production execution stays disabled', async()=>{
 const app=await bootHostedApp({savedSession:{name:'Read-only guest',mode:'live'}});
 try{
  await app.waitFor(()=>app.window.__aurumAppStarted===true,'startup marker');
  await app.waitFor(()=>app.doc.querySelector('#appShell').classList.contains('ready'),'restored guest shell');
  assert.deepEqual(app.problems,[]);
  for(const id of ['placeOrderBtn','tmConfirm','closeAllBtn'])assert.equal(app.doc.getElementById(id).disabled,true,id);
  for(const id of ['sniperExecToggle','sniperDemoExecute','autoProfitCloseChk'])assert.equal(app.doc.getElementById(id),null,id+' was removed with the old Sniper Entry deck');
  assert.match(app.doc.querySelector('#sharedSystemStatus').textContent,/Execution UNAVAILABLE/);
 }finally{await app.close();}
});

for(const outcome of ['success','error','replaced']){
 test('Gold chart history finishing after '+outcome+' disposal never renders or queues a reload',async()=>{
  let reply,requested=false,historyRequests=0;
  const gate=new Promise(resolve=>{reply=resolve;});
  const app=await bootHostedApp({origin:"http://127.0.0.1:8788",offlineApi:true,historyReply:()=>{requested=true;historyRequests++;return gate;}});
  let closed=false;
  try{
   await app.waitFor(()=>app.window.__aurumAppStarted===true,'startup');
   const chart=app.window.__goldChartTest;
   const pending=chart.refresh(true);
   await app.waitFor(()=>requested,'held chart history request');
   await chart.refresh(true); // queue the reload while the first request is busy
   assert.equal(chart.state().reload,true);
   const host=app.doc.getElementById('goldChart');
   if(outcome==='replaced')host.replaceWith(host.cloneNode(true));
   else{await app.close();closed=true;}
   reply(Response.json(outcome==='error'?{error:'fixture_history_failure'}:{candles:[
    {time:100,open:10,high:12,low:9,close:11},
    {time:400,open:11,high:13,low:10,close:12}
   ]},{status:outcome==='error'?503:200}));
   await assert.doesNotReject(pending);
   await new Promise(resolve=>setTimeout(resolve,25));
   assert.deepEqual(JSON.parse(JSON.stringify(chart.state())),{busy:false,reload:false,rows:0,error:''},'disposed results never enter chart state');
   assert.equal(historyRequests,1,'disposed view cannot start queued history reload (independent startup requests are not chart reloads)');
   assert.deepEqual(app.problems,[]);
  }finally{if(!closed)await app.close();}
 });
}

test('Gold chart still reports history errors while its view is mounted',async()=>{
 const app=await bootHostedApp({origin:"http://127.0.0.1:8788",offlineApi:true,historyReply:()=>Response.json({error:'fixture_history_failure'},{status:503})});
 try{
  await app.waitFor(()=>app.window.__aurumAppStarted===true,'startup');
  await app.window.__goldChartTest.refresh(true);
  assert.equal(app.window.__goldChartTest.state().busy,false);
  assert.match(app.doc.getElementById('goldChart').textContent,/fixture_history_failure/);
  assert.deepEqual(app.problems,[]);
 }finally{await app.close();}
});

for(const outcome of ['success','error','replaced']){
 test('Market State history finishing after '+outcome+' disposal cannot render or request later timeframes',async()=>{
  let reply,requests=0;
  const gate=new Promise(resolve=>{reply=resolve;});
  const app=await bootHostedApp({origin:'http://127.0.0.1:8788',offlineApi:true,historyReply:()=>{requests++;return gate;}});
  let closed=false;
  try{
   await app.waitFor(()=>app.window.__aurumAppStarted===true,'startup');
   const task=app.window.__marketStateTest;
   const pending=task.refresh();
   await app.waitFor(()=>requests===1,'first timeframe history request');
   const host=app.doc.getElementById('msGrid');
   if(outcome==='replaced')host.replaceWith(host.cloneNode(true));
   else{await app.close();closed=true;}
   reply(Response.json(outcome==='error'?{error:'fixture_state_failure'}:{candles:[
    {time:100,open:10,high:12,low:9,close:11},
    {time:400,open:11,high:13,low:10,close:12}
   ]},{status:outcome==='error'?503:200}));
   await assert.doesNotReject(pending);
   assert.equal(requests,1,'no later timeframe request after disposal');
   assert.deepEqual(JSON.parse(JSON.stringify(task.state())),{busy:false,readings:0},'disposed results do not enter shared Market State');
   assert.deepEqual(app.problems,[]);
  }finally{if(!closed)await app.close();}
 });
}

for(const outcome of ['success','error','replaced']){
 test('Gold analysis completion after '+outcome+' disposal never applies data, renders or notifies',async()=>{
  let resolve,reject;const gate=new Promise((a,b)=>{resolve=a;reject=b;});
  const app=await bootHostedApp({origin:'http://127.0.0.1:8788',offlineApi:true});let closed=false;
  try{
   await app.waitFor(()=>app.window.__aurumAppStarted===true,'startup');const hook=app.window.__goldAsyncTest;
   const work=hook.analysis(gate),result=work.then(()=>null,error=>error);
   assert.equal(hook.state().analysisBusy,true);
   if(outcome==='replaced'){const host=app.doc.getElementById('view-gold');host.replaceWith(host.cloneNode(true));}
   else{await app.close();closed=true;}
   if(outcome==='error')reject(new Error('held Gold analysis failure'));else resolve({symbol:'XAU/USD',signal:'WAIT',source:'test-only disposal fixture'});
   assert.equal(await result,null,'the real task must own disposal instead of querying the dead document');
   assert.equal(hook.state().analysisBusy,false);assert.equal(hook.state().hasAnalysis,false,'no disposed result enters application state');assert.deepEqual(app.problems,[]);
  }finally{if(!closed)await app.close();}
 });
}
for(const outcome of ['success','error','replaced']){
 test('Gold news completion after '+outcome+' disposal never renders or timestamps a stale view',async()=>{
  let reply,requested=false;const gate=new Promise(resolve=>reply=resolve);
  const app=await bootHostedApp({origin:'http://127.0.0.1:8788',offlineApi:true,newsReply:()=>{requested=true;return gate;}});let closed=false;
  try{
   await app.waitFor(()=>app.window.__aurumAppStarted===true,'startup');const hook=app.window.__goldAsyncTest;
   const work=hook.news(),result=work.then(()=>null,error=>error);await app.waitFor(()=>requested,'held news request');
   if(outcome==='replaced'){const host=app.doc.getElementById('view-gold');host.replaceWith(host.cloneNode(true));}
   else{await app.close();closed=true;}
   reply(Response.json(outcome==='error'?{error:'held news failure'}:{items:[]},{status:outcome==='error'?503:200}));
   assert.equal(await result,null,'news rendering must not touch a disposed document');
   assert.equal(hook.state().newsBusy,false);assert.equal(hook.state().newsAt,0,'disposed view must not claim a fresh news read');assert.deepEqual(app.problems,[]);
  }finally{if(!closed)await app.close();}
 });
}

/* ---------------------------------------------------------------- sections (src/navmodel.js) */

test('hosted mode: every page sits in its section, with breadcrumb, sub-navigation and a #/view address', async () => {
  const { NAV_GROUPS, NAV_LABELS } = await import('../../src/navmodel.js');
  const app = await bootHostedApp({ canvasStub: true });
  try {
    await app.waitFor(() => app.window.__aurumAppStarted === true, 'application start marker');
    app.click(app.doc.querySelector('#guestBtn'));
    await app.waitFor(() => app.doc.querySelector('#appShell').classList.contains('ready'), 'app shell');
    const doc = app.doc;
    assert.ok(doc.getElementById('viewSubnav').hidden, 'the single-page overview has no sub-navigation');
    assert.ok(doc.getElementById('topSection').hidden);
    for (const group of NAV_GROUPS) {
      for (const view of group.views) {
        app.click(doc.querySelector(`.nav-item[data-view="${view}"]`));
        assert.ok(doc.getElementById('view-' + view).classList.contains('active'), view + ' opens');
        assert.equal(app.window.location.hash, '#/' + view, view + ' address');
        const groupEl = doc.querySelector(`#mainNav [data-nav-group="${group.id}"]`);
        assert.ok(groupEl.classList.contains('has-current'), view + ' marks its section');
        assert.equal(doc.querySelectorAll('#mainNav .nav-group.has-current').length, 1);
        if (group.views.length > 1) {
          assert.equal(doc.getElementById('topSection').textContent, group.label.replace('&amp;', '&'));
          assert.equal(doc.getElementById('topSection').hidden, false);
          const bar = doc.getElementById('viewSubnav');
          assert.equal(bar.hidden, false);
          const own = [...bar.querySelectorAll('a:not(.related)')].map((a) => a.dataset.subnavView);
          assert.deepEqual(own, [...group.views], view + ' sub-navigation lists its section');
          const current = bar.querySelectorAll('a[aria-current="page"]');
          assert.equal(current.length, 1);
          assert.equal(current[0].dataset.subnavView, view);
          assert.equal(current[0].textContent, NAV_LABELS[view]);
          assert.equal(bar.querySelectorAll('button').length, 0, 'sub-navigation is links, not action buttons');
        }
      }
    }
    /* a sub-navigation link opens the page; a cross-link is labelled and opens the other section */
    app.click(doc.querySelector('.nav-item[data-view="positions"]'));
    app.click(doc.querySelector('#viewSubnav a[data-subnav-view="pending"]'));
    assert.ok(doc.getElementById('view-pending').classList.contains('active'));
    const rel = doc.querySelector('#viewSubnav a.related[data-subnav-view="settings"]');
    assert.ok(rel && /History & System/.test(rel.title));
    app.click(rel);
    assert.ok(doc.getElementById('view-settings').classList.contains('active'));
    assert.ok(doc.querySelector('#mainNav [data-nav-group="system"]').classList.contains('has-current'));
    /* the website's menu leaves the PC account section out; the platform areas stay */
    assert.equal(doc.querySelector('#mainNav [data-nav-group="pc"]').hidden, true, 'no PC account section in the website menu');
    assert.equal(doc.querySelector('#mobPortfolioBtn').hidden, true);
    assert.equal(doc.querySelectorAll('#mainNav .nav-group:not([hidden]) .nav-item').length, 15); // 16 before ChartGPT was removed
    assert.deepEqual(app.problems, []);
  } finally {
    await app.close();
  }
});

test('hosted mode: sections collapse and stay collapsed, but the open page\'s section never hides', async () => {
  const app = await bootHostedApp();
  try {
    await app.waitFor(() => app.window.__aurumAppStarted === true, 'application start marker');
    app.click(app.doc.querySelector('#guestBtn'));
    await app.waitFor(() => app.doc.querySelector('#appShell').classList.contains('ready'), 'app shell');
    const doc = app.doc;
    const head = doc.querySelector('[data-nav-group-toggle="research"]');
    assert.equal(head.getAttribute('aria-expanded'), 'true');
    app.click(head);
    assert.equal(head.getAttribute('aria-expanded'), 'false');
    assert.ok(doc.querySelector('[data-nav-group="research"]').classList.contains('collapsed'));
    assert.deepEqual(JSON.parse(app.window.localStorage.getItem('aurum_nav_closed')), ['pc', 'research']);
    /* opening a page of a collapsed section shows it while that page is open */
    app.click(doc.querySelector('.nav-item[data-view="gold"]'));
    assert.equal(head.getAttribute('aria-expanded'), 'true');
    app.click(head); /* the open page's section does not collapse */
    assert.equal(head.getAttribute('aria-expanded'), 'true');
    app.click(doc.querySelector('.nav-item[data-view="settings"]'));
    assert.equal(head.getAttribute('aria-expanded'), 'false', 'remembered collapse returns when another page is open');
    app.click(head);
    assert.equal(head.getAttribute('aria-expanded'), 'true');
    assert.deepEqual(JSON.parse(app.window.localStorage.getItem('aurum_nav_closed')), ['pc']);
    assert.deepEqual(app.problems, []);
  } finally {
    await app.close();
  }
});

test('PC app: the PC account section is offered, closed until it is opened, and opens for a page inside it', async () => {
  const app = await bootHostedApp({ origin: 'http://127.0.0.1:8788', offlineApi: true });
  try {
    await app.waitFor(() => app.window.__aurumAppStarted === true, 'application start marker');
    app.click(app.doc.querySelector('#guestBtn'));
    await app.waitFor(() => app.doc.querySelector('#appShell').classList.contains('ready'), 'app shell');
    const doc = app.doc, group = doc.querySelector('#mainNav [data-nav-group="pc"]'), head = group.querySelector('[data-nav-group-toggle]');
    assert.equal(group.hidden, false);
    assert.equal(doc.querySelector('#mobPortfolioBtn').hidden, false);
    assert.ok(group.classList.contains('collapsed'));
    assert.equal(head.getAttribute('aria-expanded'), 'false');
    app.click(head);
    assert.equal(head.getAttribute('aria-expanded'), 'true');
    app.click(head);
    app.click(doc.querySelector('.nav-item[data-view="learn"]'));
    assert.equal(head.getAttribute('aria-expanded'), 'true', 'the open page is always visible in the menu');
    assert.deepEqual(app.problems, []);
  } finally {
    await app.close();
  }
});

test('Analysis History and System Health are real pages: own route, mounted content, empty and not-available states', async () => {
  const app = await bootHostedApp({ hash: '#/records' });
  try {
    await app.waitFor(() => app.window.__aurumAppStarted === true, 'application start marker');
    app.click(app.doc.querySelector('#guestBtn'));
    const doc = app.doc;
    await app.waitFor(() => doc.querySelector('#analysisHistoryRoot h1'), 'Analysis History');
    assert.ok(doc.getElementById('view-records').classList.contains('active'));
    assert.match(doc.querySelector('#analysisHistoryRoot').textContent, /No analyses recorded yet/);
    assert.equal(doc.querySelector('#analysisHistoryRoot [role="alert"]'), null, 'the website has no PC signal service and reports no failure of one');
    /* a record another page stores appears after Refresh */
    app.window.localStorage.setItem('shelricktech-signal-analyzer-history-v1', JSON.stringify([{ id: 'device:EUR/USD:H1:1', at: Date.now() - 60000, symbol: 'EUR/USD', timeframe: 'H1', direction: 'BULLISH', status: 'ANALYSIS COMPLETE', stale: false }]));
    app.click([...doc.querySelectorAll('#analysisHistoryRoot button')].find((b) => b.textContent === 'Refresh'));
    await app.waitFor(() => doc.querySelectorAll('#analysisHistoryRoot tbody tr').length === 1, 'the stored record');
    app.click(doc.querySelector('.nav-item[data-view="health"]'));
    await app.waitFor(() => doc.querySelector('#systemHealthRoot [data-health="api"]'), 'System Health');
    assert.equal(app.window.location.hash, '#/health');
    const states = Object.fromEntries([...doc.querySelectorAll('#systemHealthRoot [data-health]')].map((r) => [r.dataset.health, r.dataset.state]));
    assert.equal(states.mt5, 'NOT_AVAILABLE');
    assert.equal(states.database, 'NOT_AVAILABLE');
    assert.equal(states.execution, 'DISABLED');
    assert.ok(doc.querySelector('#systemHealthRoot [data-health-headline]').textContent.length > 0);
    assert.deepEqual(app.problems, []);
  } finally {
    await app.close();
  }
});

test('hosted mode: a #/view deep link opens that page and Back returns to the previous page', async () => {
  const app = await bootHostedApp({ hash: '#/history' });
  try {
    await app.waitFor(() => app.window.__aurumAppStarted === true, 'application start marker');
    app.click(app.doc.querySelector('#guestBtn'));
    await app.waitFor(() => app.doc.getElementById('view-history').classList.contains('active'), 'deep-linked page');
    const doc = app.doc, win = app.window;
    assert.equal(doc.getElementById('topSection').textContent, 'PC account');
    app.click(doc.querySelector('.nav-item[data-view="news"]'));
    assert.equal(win.location.hash, '#/news');
    win.history.back();
    await app.waitFor(() => doc.getElementById('view-history').classList.contains('active'), 'Back to Trade History');
    assert.equal(doc.querySelector('.nav-item[aria-current="page"]').dataset.view, 'history');
    win.history.forward();
    await app.waitFor(() => doc.getElementById('view-news').classList.contains('active'), 'Forward to News');
    /* an unknown or malformed address is not a route */
    win.location.hash = '#/nothing';
    await new Promise((r) => setTimeout(r, 60));
    assert.ok(doc.getElementById('view-news').classList.contains('active'));
    win.location.hash = '#settingsGeneral';
    await new Promise((r) => setTimeout(r, 60));
    assert.ok(doc.getElementById('view-news').classList.contains('active'), 'an in-page anchor is not a page change');
    assert.deepEqual(app.problems, []);
  } finally {
    await app.close();
  }
});

/* Owner request (20 Dec 2026): the bridge token is built in and never typed on this PC. */
/* Owner report (20 Dec 2026): "should be auto filled after running the bat; I didn't have to fill it". */
test('PC app on this PC: the sign-in token field is filled automatically and says so', async () => {
  const app = await bootHostedApp({ origin: PC_APP, offlineApi: true, localConfig: () => ({ status: 200, body: HANDED_OVER }) });
  try {
    await app.waitFor(() => app.doc.querySelector('#mt5Token').value === HANDED_OVER.bridgeToken, 'automatic token');
    const signIn = app.doc.querySelector('#mt5AuthBridgeToken');
    assert.equal(signIn.value, HANDED_OVER.bridgeToken, 'the sign-in field is filled (shown as dots)');
    assert.equal(signIn.type, 'password');
    assert.match(signIn.placeholder, /automatically from this PC/);
    assert.equal(signIn.getAttribute('data-auto-token'), '1');
    assert.match(app.doc.querySelector('label[for="mt5AuthBridgeToken"]').textContent, /filled automatically on this PC — nothing to type/);
    assert.equal(app.doc.querySelector('#mt5TokenAutoStatus').textContent, '\u2713 Filled automatically from this PC \u2014 nothing to type.');
    assert.ok(app.doc.querySelector('#mt5TokenAutoRetry').classList.contains('hidden'));
    assert.doesNotMatch(app.doc.body.textContent, new RegExp(HANDED_OVER.bridgeToken));
    /* Choosing DEMO / REAL clears the sign-in fields; the token comes straight back. */
    const mode = app.doc.querySelector('[data-mt5-account-mode]');
    mode.value = mode.value === 'demo' ? 'real' : 'demo';
    mode.dispatchEvent(new app.window.Event('change', { bubbles: true }));
    await app.waitFor(() => signIn.value === HANDED_OVER.bridgeToken, 'token refilled after the mode change');
    assert.equal(settingsRequests(app).length, 1, 'refilled from this tab, not asked again');
  } finally {
    await app.close();
  }
});

test('PC app on this PC: when the first automatic read did not give a token, it is read again right before connecting', async () => {
  let calls = 0;
  const app = await bootHostedApp({ origin: PC_APP, offlineApi: true, localConfig: () => (++calls === 1 ? { status: 503, body: {} } : { status: 200, body: HANDED_OVER }) });
  try {
    await started(app);
    assert.equal(settingsRequests(app).length, 1, 'asked once at start');
    assert.equal(app.doc.querySelector('#mt5Token').value, '', 'no token yet');
    app.click(app.doc.querySelector('#bridgeTestBtn'));
    await app.waitFor(() => app.doc.querySelector('#mt5Token').value === HANDED_OVER.bridgeToken, 'token read again before connecting');
    assert.equal(settingsRequests(app).length, 2, 'one more read, only because the field was empty');
    assert.equal(app.doc.querySelector('#mt5AuthBridgeToken').value, HANDED_OVER.bridgeToken, 'filled, nothing to type');
  } finally {
    await app.close();
  }
});
