#!/usr/bin/env node
// OFFLINE SYNTHETIC EXERCISE. Does not load .env, MT5, credentials, saved settings,
// user history, a live socket, the API app, or an executable broker adapter.
import { readFile } from 'node:fs/promises';
import { runMt5PaperSimulation } from './lib/mt5-paper-simulation.mjs';

if (process.argv.length !== 2) {
  console.error('Usage: npm run simulate:mt5 — fixed synthetic fixture only; no account/terminal options.');
  process.exitCode = 1;
} else {
  try {
    const fixture = JSON.parse(await readFile(new URL('./fixtures/mt5-paper-session.json', import.meta.url), 'utf8'));
    const report = await runMt5PaperSimulation(fixture);
    console.log(JSON.stringify(report, null, 2));
  } catch {
    console.error('The offline synthetic exercise could not complete. No broker transport exists in this command.');
    process.exitCode = 1;
  }
}
