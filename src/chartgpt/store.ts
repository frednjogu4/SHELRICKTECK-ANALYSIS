import { boundedText } from '../../server/lib/chartgpt/text.js';
import type { BrowserContext, ChartGPTDeps, ChartGPTSnapshot, Conversation, Diagnostics, Health, Message } from './types.ts';

export const HISTORY_KEY = 'shelricktech-chartgpt-v1';
export const MAX_CONVERSATIONS = 10;
export const MAX_MESSAGES = 50;
export const MAX_MESSAGE = 4000;
const ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/;
const clean = (value: unknown, max = MAX_MESSAGE): string => boundedText(value, max);
const unique = () => globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
const blank = (now: number): Conversation => ({ id: unique(), title: 'New conversation', messages: [], updatedAt: now });
const titleOf = (value: string) => value.replace(/\s+/g, ' ').slice(0, 48) || 'New conversation';
const obj = (v: unknown): Record<string, unknown> => v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {};
const fitHistory = (history: { role: 'user' | 'assistant'; content: string }[], message: string, context: BrowserContext) => {
  const size = () => typeof TextEncoder === 'function' ? new TextEncoder().encode(JSON.stringify({ message, history, context })).length : JSON.stringify({ message, history, context }).length;
  while (history.length && size() > 60000) history.shift(); return history;
};
const messageOf = (v: unknown): Message | null => {
  const x = obj(v); if (!ID.test(String(x.id || '')) || !['user','assistant'].includes(String(x.role)) || !clean(x.content)) return null;
  const role = x.role === 'assistant' ? 'assistant' : 'user';
  return { id: String(x.id), role, content: clean(x.content), at: typeof x.at === 'number' && Number.isFinite(x.at) ? x.at : 0, ...(Array.isArray(x.tools) ? { tools: x.tools.filter((t): t is string => typeof t === 'string' && /^[a-z_]{1,64}$/.test(t)).slice(0, 9) } : {}), ...(x.truncated === true ? { truncated: true } : {}) };
};
function readHistory(storage: ChartGPTDeps['storage']): { conversations: Conversation[]; activeId: string; storageAvailable: boolean } {
  if (!storage) return { conversations: [], activeId: '', storageAvailable: false };
  try {
    const raw = storage.getItem(HISTORY_KEY); if (!raw) return { conversations: [], activeId: '', storageAvailable: true };
    const data = JSON.parse(raw) as Record<string, unknown>; if (data.schema !== 'chartgpt-history-v1' || !Array.isArray(data.conversations)) return { conversations: [], activeId: '', storageAvailable: true };
    const ids = new Set<string>();
    const conversations = data.conversations.slice(0, MAX_CONVERSATIONS).flatMap((v) => {
      const x = obj(v); if (!ID.test(String(x.id || '')) || ids.has(String(x.id)) || !Array.isArray(x.messages)) return [];
      ids.add(String(x.id));
      const messages = x.messages.slice(-MAX_MESSAGES).map(messageOf).filter((m): m is Message => Boolean(m));
      return [{ id: String(x.id), title: clean(x.title, 48) || (messages[0] ? titleOf(messages[0].content) : 'New conversation'), messages, updatedAt: typeof x.updatedAt === 'number' && Number.isFinite(x.updatedAt) ? x.updatedAt : 0 }];
    });
    const activeId = typeof data.activeId === 'string' && ids.has(data.activeId) ? data.activeId : conversations[0]?.id || '';
    return { conversations, activeId, storageAvailable: true };
  } catch { return { conversations: [], activeId: '', storageAvailable: false }; }
}
function healthOf(raw: unknown): Health | null {
  const x = obj(raw), auth = obj(x.authorization), provider = obj(x.provider);
  if (x.schema !== 'chartgpt-health-v1' || x.ok !== true || typeof x.runtime !== 'string' || typeof x.available !== 'boolean' || typeof x.configured !== 'boolean') return null;
  return { ok: true, runtime: x.runtime.slice(0, 40), available: x.available, configured: x.configured, model: typeof x.model === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/.test(x.model) ? x.model : null, modelValid: x.modelValid !== false, authorization: { required: auth.required === true, configured: auth.configured !== false, authorized: auth.authorized === true }, provider: { status: typeof provider.status === 'string' ? provider.status.slice(0, 40) : 'not_checked', checkedAt: typeof provider.checkedAt === 'string' ? provider.checkedAt.slice(0, 40) : null } };
}
function diagnosticsOf(raw: unknown): Diagnostics | null {
  const x = obj(raw); if (x.schema !== 'chartgpt-diagnostics-v1' || !Array.isArray(x.findings) || typeof x.observedAt !== 'string') return null;
  const findings = x.findings.slice(0, 40).flatMap((f) => { const y = obj(f); if (!['critical','warning','info'].includes(String(y.severity)) || typeof y.id !== 'string' || !ID.test(y.id)) return []; return [{ id: y.id, severity: y.severity as 'critical' | 'warning' | 'info', component: clean(y.component, 80), issue: clean(y.issue, 240), evidence: clean(y.evidence, 400), remediation: clean(y.remediation, 400), verification: clean(y.verification, 400), source: clean(y.source, 32) }]; });
  return { schema: 'chartgpt-diagnostics-v1', observedAt: x.observedAt.slice(0, 40), runtime: typeof x.runtime === 'string' ? x.runtime.slice(0, 40) : 'unknown', findings };
}

export class ChartGPTStore {
  private readonly listeners = new Set<() => void>();
  private snapshot: ChartGPTSnapshot;
  private timer: unknown = null;
  private inFlight: AbortController | null = null;
  private doctorFlight: AbortController | null = null;
  private generation = 0;
  private disposed = false;
  private started = false;
  private readonly deps: ChartGPTDeps;
  constructor(deps: ChartGPTDeps) {
    this.deps = deps;
    const stored = readHistory(deps.storage);
    const initial = stored.conversations.length ? stored.conversations : [blank(deps.now())];
    this.snapshot = { conversations: initial, activeId: stored.activeId || initial[0]?.id || '', health: null, healthState: 'checking', healthError: '', probeBusy: false, loading: false, error: '', doctorBusy: false, doctor: null, doctorError: '', storageAvailable: stored.storageAvailable, notice: '' };
  }
  readonly subscribe = (fn: () => void): (() => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  readonly getSnapshot = (): ChartGPTSnapshot => this.snapshot;
  private update(patch: Partial<ChartGPTSnapshot>): void { if (this.disposed) return; this.snapshot = { ...this.snapshot, ...patch }; for (const fn of this.listeners) fn(); }
  private persist(): void {
    if (!this.deps.storage) return;
    try { this.deps.storage.setItem(HISTORY_KEY, JSON.stringify({ schema: 'chartgpt-history-v1', activeId: this.snapshot.activeId, conversations: this.snapshot.conversations })); }
    catch { this.update({ storageAvailable: false }); }
  }
  start(): void { if (this.started || this.disposed) return; this.started = true; void this.refreshHealth(); const set = this.deps.setInterval || ((fn: () => void, ms: number) => setInterval(fn, ms)); this.timer = set(() => { void this.refreshHealth(); }, 60000); }
  stop(): void { if (this.timer !== null) { const clear = this.deps.clearInterval || ((id: unknown) => clearInterval(id as ReturnType<typeof setInterval>)); clear(this.timer); this.timer = null; } this.started = false; }
  dispose(): void { this.stop(); this.inFlight?.abort(); this.doctorFlight?.abort(); this.disposed = true; this.listeners.clear(); }
  active(): Conversation | null { return this.snapshot.conversations.find((c) => c.id === this.snapshot.activeId) || null; }
  select(id: string): void { if (this.snapshot.conversations.some((c) => c.id === id)) { this.update({ activeId: id, error: '' }); this.persist(); } }
  newConversation(): void { const current = this.active(); if (current && !current.messages.length) { this.update({ error: '' }); return; } const c = blank(this.deps.now()); const list = [c, ...this.snapshot.conversations].slice(0, MAX_CONVERSATIONS); this.update({ conversations: list, activeId: c.id, error: '' }); this.persist(); }
  clear(): void { const old = this.active(); if (!old) return; if (this.inFlight) { this.generation++; this.inFlight.abort(); } const others = this.snapshot.conversations.filter((x) => x.id !== old.id); const empty = others.find((x) => !x.messages.length); const c = empty || blank(this.deps.now()); const list = [c, ...others.filter((x) => x.id !== c.id)]; this.update({ conversations: list, activeId: c.id, error: '', loading: false, notice: 'Conversation cleared.' }); this.persist(); }
  private replace(id: string, fn: (c: Conversation) => Conversation): void { this.update({ conversations: this.snapshot.conversations.map((c) => c.id === id ? fn(c) : c) }); this.persist(); }
  private async json(path: string, init: RequestInit = {}): Promise<{ status: number; data: Record<string, unknown> }> {
    const controller = new AbortController(); let timedOut = false;
    const forward = () => controller.abort(); if (init.signal?.aborted) forward(); else init.signal?.addEventListener('abort', forward, { once: true });
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, 35000);
    try {
      const response = await this.deps.request(path, { credentials: 'same-origin', cache: 'no-store', ...init, signal: controller.signal, headers: { ...(init.headers || {}), ...(init.method === 'POST' ? { 'content-type': 'application/json' } : {}) } });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) { const detail = clean(obj(data).detail, 240); const error = new Error(detail || `Request failed (${response.status}).`); Object.assign(error, { code: typeof obj(data).error === 'string' ? obj(data).error : 'request_failed', status: response.status }); throw error; }
      return { status: response.status, data: obj(data) };
    } catch (error) { if (timedOut && !init.signal?.aborted) throw new Error('The request timed out. Please retry.'); throw error; }
    finally { clearTimeout(timer); init.signal?.removeEventListener('abort', forward); }
  }
  async refreshHealth(): Promise<void> {
    try { const { data } = await this.json('/api/chartgpt/health'); let health = healthOf(data); if (!health) throw new Error('The ChartGPT backend returned an invalid health response.'); const previous = this.snapshot.health; if (health.configured && health.available && health.provider.status === 'not_checked' && previous && ['connected','error'].includes(previous.provider.status) && previous.provider.checkedAt && this.deps.now() - Date.parse(previous.provider.checkedAt) < 300000) health = { ...health, provider: previous.provider }; this.update({ health, healthState: 'online', healthError: '' }); }
    catch (error) { const message = clean((error as Error)?.message, 240) || 'ChartGPT backend is unreachable.'; this.update({ healthState: 'offline', healthError: message }); }
  }
  async probe(): Promise<void> {
    if (this.snapshot.probeBusy) return;
    this.update({ probeBusy: true, healthError: '' });
    try { const { data } = await this.json('/api/chartgpt/health', { method: 'POST', body: '{}' }); const health = healthOf(data); if (!health) throw new Error('The provider connectivity response was invalid.'); this.update({ health, healthState: 'online', probeBusy: false }); }
    catch (error) { const message = clean((error as Error)?.message, 240) || 'OpenAI connectivity could not be verified.'; const h = this.snapshot.health; this.update({ probeBusy: false, healthError: message, ...(h?.configured && h.available ? { health: { ...h, provider: { status: 'error', checkedAt: new Date(this.deps.now()).toISOString() } } } : {}) }); }
  }
  async send(raw: string): Promise<void> {
    const text = clean(raw); if (!text || this.snapshot.loading) return;
    let current = this.active(); if (!current) { this.newConversation(); current = this.active(); }
    if (!current) return;
    const convId = current.id, user: Message = { id: unique(), role: 'user', content: text, at: this.deps.now() };
    const history = current.messages.slice(-12).map((m) => ({ role: m.role, content: m.content }));
    this.replace(convId, (c) => ({ ...c, title: c.messages.length ? c.title : titleOf(text), updatedAt: user.at, messages: [...c.messages, user].slice(-MAX_MESSAGES) }));
    const controller = new AbortController(); this.inFlight = controller; const gen = ++this.generation;
    this.update({ loading: true, error: '', notice: '' });
    try {
      const context = this.deps.context();
      const { data } = await this.json('/api/chartgpt/chat', { method: 'POST', body: JSON.stringify({ message: text, history: fitHistory(history, text, context), context }), signal: controller.signal });
      if (typeof data.message !== 'string' || !clean(data.message, 12000)) throw new Error('ChartGPT returned an invalid response. Please retry.');
      const answer: Message = { id: typeof data.id === 'string' && ID.test(data.id) ? data.id : unique(), role: 'assistant', content: clean(data.message, 12000), at: this.deps.now(), ...(Array.isArray(data.tools) ? { tools: data.tools.filter((t): t is string => typeof t === 'string' && /^[a-z_]{1,64}$/.test(t)).slice(0, 9) } : {}), ...(data.truncated === true ? { truncated: true } : {}) };
      this.replace(convId, (c) => ({ ...c, updatedAt: answer.at, messages: [...c.messages, answer].slice(-MAX_MESSAGES) }));
      if (gen === this.generation) { const h = this.snapshot.health; this.update({ loading: false, ...(h?.configured && h.available ? { health: { ...h, provider: { status: 'connected', checkedAt: new Date(answer.at).toISOString() } } } : {}) }); }
    } catch (error) {
      if (controller.signal.aborted) { if (gen === this.generation) this.update({ loading: false, notice: 'Response cancelled.' }); return; }
      const message = clean((error as Error)?.message, 240) || 'ChartGPT could not complete the request. Please retry.';
      if (gen === this.generation) { const h = this.snapshot.health; const code = (error as { code?: string })?.code || ''; this.update({ loading: false, error: message, ...(h?.configured && h.available && ['invalid_api_key','invalid_model','provider_unavailable','provider_timeout','invalid_provider_response','provider_rate_limited'].includes(code) ? { health: { ...h, provider: { status: 'error', checkedAt: new Date(this.deps.now()).toISOString() } } } : {}) }); }
    } finally { if (this.inFlight === controller) this.inFlight = null; }
  }
  cancel(): void { this.inFlight?.abort(); }
  async diagnose(): Promise<void> {
    if (this.snapshot.doctorBusy) return;
    const controller = new AbortController(); this.doctorFlight = controller; this.update({ doctorBusy: true, doctorError: '' });
    try { const { data } = await this.json('/api/chartgpt/diagnostics', { method: 'POST', body: JSON.stringify({ context: this.deps.context() }), signal: controller.signal }); const doctor = diagnosticsOf(data); if (!doctor) throw new Error('System Doctor returned an invalid diagnostic response.'); this.update({ doctor, doctorBusy: false }); }
    catch (error) { if (controller.signal.aborted) { this.update({ doctorBusy: false }); return; } this.update({ doctorBusy: false, doctorError: clean((error as Error)?.message, 240) || 'System Doctor could not read diagnostics.' }); }
    finally { if (this.doctorFlight === controller) this.doctorFlight = null; }
  }
  context(): BrowserContext { return this.deps.context(); }
}
