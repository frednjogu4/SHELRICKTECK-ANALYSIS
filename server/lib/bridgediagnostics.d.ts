export const REDACTED: string;
export const DIAGNOSTIC_CODES: Readonly<Record<string, { description: string; recovery: string; intervention: 'temporary' | 'owner' }>>;
export interface Diagnostic {
  code: string;
  description: string;
  timestamp: string;
  component: string;
  diagnostic_id: string;
  recovery: string;
  intervention: 'temporary' | 'owner';
  temporary: boolean;
  evidence?: Record<string, unknown>;
}
export function registerSecrets(...values: unknown[]): void;
export function runtimeSecretValues(): string[];
export function maskAccount(value: unknown): string;
export function safeServer(value: unknown, visible?: boolean): string | null;
export function safeText(value: unknown, secrets?: readonly unknown[]): string;
export function redact(value: unknown, secrets?: readonly unknown[], options?: { maxLength?: number; omitSecrets?: boolean }): any;
export function environmentSecrets(env?: Record<string, unknown>): string[];
export function canonicalCode(code: unknown): string;
export function correlation(value?: unknown): string;
export function diagnostic(code?: unknown, component?: string, reference?: unknown, options?: { description?: unknown; recovery?: unknown; now?: number; evidence?: unknown }): Diagnostic;
export function sanitizeDiagnostic(value: unknown, fallback?: string, component?: string, secrets?: readonly unknown[]): Diagnostic | null;
export function providerMessage(value: unknown): string;
