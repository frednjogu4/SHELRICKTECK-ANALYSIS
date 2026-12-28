import { safeText } from '../../server/lib/bridgediagnostics.js';

const errors: { message: string; at: number }[] = [];
let listening = false;
export function noteFrontendError(value: unknown): void {
  const message = safeText(typeof value === 'string' ? value : (value as Error)?.message || value).slice(0, 160);
  if (!message || errors.some((e) => e.message === message)) return;
  errors.push({ message, at: Date.now() }); while (errors.length > 8) errors.shift();
}
export function frontendErrors(): readonly { message: string; at: number }[] { return errors.slice(); }
export function startChartGPTObserver(win: Window = globalThis.window): void {
  if (listening || !win?.addEventListener) return; listening = true;
  win.addEventListener('error', (e) => noteFrontendError(e.message || 'Frontend script error'));
  win.addEventListener('unhandledrejection', (e) => noteFrontendError('Unhandled promise rejection: ' + String(e.reason?.message || e.reason || 'unknown')));
}
