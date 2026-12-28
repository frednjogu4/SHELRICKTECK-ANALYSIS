import {createSniperSimulationRuntime} from './snipersimulationruntime.js';
import {createPaperReplayStore} from './lib/paperreplaystore.js';
import {createPaperReplayService} from './lib/paperreplay.js';
import {isTradingKilled} from './lib/killswitch.js';
import {createSniperSignalRuntime} from './snipersignalruntime.js';
/* Shelricktech local API entrypoint:  npm run api   (default http://127.0.0.1:4100) */

import { fileURLToPath, pathToFileURL } from 'url';
import { createServer } from 'http';
import { join, dirname } from 'path';
import express from 'express';
import { existsSync } from 'fs';
import { createStore } from './lib/store.js';
import {listenAddress} from './lib/listenaddress.js';
import { createApp, configFromEnv } from './app.js';
import { stopPositionMonitor } from './lib/automation.js';
import { createDerivConn } from './lib/derivconn.js';
import { attachDerivWs } from './derivproxy.js';
import { waAutoFeed } from './lib/wa.js';
import { parseRss, biasFor, RSS_SOURCES } from './lib/news.js';
import { log } from './lib/log.js';
import { isHostedRuntime } from './lib/hostedguard.js';
import { attachSniperWs, createSniperWatchForPc } from './ws_sniper.js';

import { waSend as waSendSafe } from './lib/wa.js';

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMain) {
  /* Render and Railway reach the process from outside the container, so a hosted copy (always read-only,
     lib/hostedguard.js) listens publicly. A PC never sets those variables and stays on loopback. */
  const hosted=isHostedRuntime(process.env);
  const binding = listenAddress(process.env,{cloud:hosted});
  const config = {...configFromEnv(),port:binding.port};
  const store = createStore(join(dirname(fileURLToPath(import.meta.url)), 'data', 'store.json'));

  /* server-side Deriv session: token from env only (fail-fast state,
     never crashes the platform — public data/analysis stay keyless) */
  const derivConn = createDerivConn(process.env, { allowUnconfigured: true }); // no credentials => public-only market data, account features locked
  /* WhatsApp automatic news-signal feed (server-side, every 15 min, only when
     WA_AUTO_SHARE=true and credentials are set — otherwise this is a no-op). */
  setInterval(() => {
    waAutoFeed(async () => {
      const items = [];
      for (const src of RSS_SOURCES) {
        if (items.length >= 12) break;
        try {
          const r = await fetch(src.url, { signal: AbortSignal.timeout(8000), headers: { 'user-agent': 'Mozilla/5.0 (compatible; aurum-news)' } });
          if (!r.ok) continue;
          for (const it of parseRss(await r.text())) {
            if (items.length >= 12) break;
            items.push({ title: it.title, link: it.link, source: src.name, published: it.published, bias: biasFor(it.title) });
          }
        } catch (e) { /* next source */ }
      }
      return items;
    }, waSendSafe).catch(() => {});
  }, 15 * 60 * 1000).unref();

  let signalService=null;
  try { signalService=createSniperSignalRuntime(); }
  catch { log.error('sniper.signals',{event:'storage_unavailable',notice:'Scanner disabled; original database retained. No execution enabled.'}); }
  let paperService=null;
  try { paperService=createPaperReplayService({store:createPaperReplayStore(join(dirname(fileURLToPath(import.meta.url)),'data','paper-replay.sqlite')),isStopped:isTradingKilled}); }
  catch { log.error('paper.replay',{event:'storage_unavailable',notice:'Synthetic replay unavailable; no broker execution enabled.'}); }
  let simulationService=null;
  try { simulationService=createSniperSimulationRuntime({signalService}); }
  catch { log.error('sniper.simulation',{event:'service_unavailable',notice:'Simulation unavailable; no broker execution enabled.'}); }
  let sniperWatch=null;
  try { sniperWatch=createSniperWatchForPc({root:join(dirname(fileURLToPath(import.meta.url)),'..'),isStopped:isTradingKilled}); }
  catch { log.error('sniper.watch',{event:'service_unavailable',notice:'Market scan and paper account unavailable; journals retained.'}); }
  config.sniperSocket=Boolean(sniperWatch);
  const app = createApp({ store, config, derivConn, signalService, paperService, simulationService, sniperExecution: sniperWatch?.execution || null, sniperWatch });

  /* single-port production hosting: serve the built PWA from the API
     process (Render/Railway/etc). /api and the Deriv WS stay as-is. */
  const distDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist');
  if (existsSync(distDir)) {
    app.use(express.static(distDir, {
      setHeaders(res, filePath) {
        /* the single-file PWA ships fresh UI with every deploy — never let
           a browser keep serving a stale app shell, service worker, or build manifest */
        const fp = String(filePath).replace(/\\/g, '/');
        if (fp.endsWith('/build.json') || fp.endsWith('/sw.js')) {
          res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        } else if (fp.endsWith('.html') || fp.endsWith('.webmanifest')) {
          res.setHeader('Cache-Control', 'no-cache');
        }
      }
    }));
    app.use((req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') return next();
      if (req.path.startsWith('/api/')) return next();
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(join(distDir, 'index.html'));
    });
    console.log('[Shelricktech] serving dist/ (UI + API on one port)');
  } else {
    console.log('[Shelricktech] dist/ not built — API only (run `npm run build` for the UI)');
  }

  const httpServer = createServer(app);
  attachDerivWs(httpServer, derivConn, config);
  if(sniperWatch)attachSniperWs(httpServer, sniperWatch, config);
  let shuttingDown=false;
  const shutdown=async(exitCode=0)=>{
    if(shuttingDown)return;shuttingDown=true;
    setTimeout(()=>process.exit(exitCode),5000).unref();
    derivConn.stop();
    try{app.locals.operatingMode?.close();}catch{/* durable operating settings retained */}
    try{app.locals.marketIntelligence?.stop();}catch{/* scan history is already on disk */}
    try{app.locals.sniperIntelligence?.close();}catch{/* audit journal retained */}
    try{stopPositionMonitor();}catch{/* automation monitor already stopped */}
    try{sniperWatch?.stop();simulationService?.close();await signalService?.close();paperService?.close();store.flush();}catch{/* preserve on-disk evidence */}
    httpServer.close(()=>process.exit(exitCode));
  };
  process.once('SIGINT',()=>void shutdown());process.once('SIGTERM',()=>void shutdown());
  const fatal=()=>{log.error('aurum.api',{event:'fatal_http_or_runtime_error',detailsSuppressed:true});void shutdown(1);};
  httpServer.once('error',fatal);
  process.once('unhandledRejection',fatal);process.once('uncaughtException',fatal);

  // The current render.yaml runs this server with `npm start`; the hybrid launcher is not wired (docs/render-proposals/).
  const listenHost = hosted ? '0.0.0.0' : process.env.HOST || '127.0.0.1';
  httpServer.listen(config.port, listenHost, () => {
    // Optional background work must not delay or compete with the public listener.
    derivConn.start();
    /* Operating configuration is durable and starts safe backend services independently of any dashboard. */
    try { if (app.locals.operatingMode) app.locals.operatingMode.start(); else signalService?.start(); }
    catch { try { if (isTradingKilled() === false) signalService?.start(); } catch {} log.error('operating.mode',{event:'startup_failed',notice:'Individual safe services are started independently.'}); }
    const eng = [config.apiKey && 'claude', config.openaiKey && 'chatgpt', config.perplexityKey && 'perplexity'].filter(Boolean);
    console.log(`[Shelricktech] listening on http://${listenHost}:${config.port}`);
    console.log(`[Shelricktech] feed=deriv-public engines=${eng.length ? eng.join('+') : 'none (technical mode)'} budget=$${config.dailyBudgetUsd}/day`);
    const h = derivConn.health();
    if (h.publicOnly) {
      log.info('deriv.conn', { event: 'public_only', missing: h.missing, hint: 'Public-only mode: no Deriv account credentials set, so live public market data works keyless and read-only account monitoring stays off. Set DERIV_APP_ID + DERIV_API_TOKEN (read scope) in .env.local only for optional account monitoring. Broker transactions remain disabled (see .env.example).' });
    } else if (h.state === 'not_configured') {
      log.warn('deriv.conn', { event: 'not_configured', missing: h.missing, hint: 'Optional read-only account monitoring is not configured; public analysis remains keyless. Broker transactions remain disabled (see .env.example).'  });
    } else {
      console.log(`[Shelricktech] deriv=${h.environment} trading=${h.tradingEnabled ? 'ON' : 'OFF(default)'} endpoint=${h.endpoint}`);
    }
  });
}
