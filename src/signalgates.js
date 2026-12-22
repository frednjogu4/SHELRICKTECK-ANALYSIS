/* The signal gates live in server/lib/signalgates.js so the browser, the PC server, the Cloudflare
 * Worker and the bridge signal route run ONE implementation (audit SIG-01, 21 Dec 2026). This file
 * re-exports it unchanged for the browser modules that import './signalgates.js'. */
export * from '../server/lib/signalgates.js';
