export type HealthState = 'HEALTHY' | 'DEGRADED' | 'UNAVAILABLE' | 'DISCONNECTED' | 'STALE' | 'INVALID_DATA' | 'CONFIGURATION_REQUIRED' | 'DISABLED';
export type ProposalState = 'PENDING' | 'VALIDATED' | 'REJECTED' | 'EXPIRED';
export interface ComponentHealth { component: string; status: HealthState; code: string | null; errorCode: string | null; explanation: string; lastCheckedAt: number; lastSuccessAt: number | null; remediation: string; provider?: string | null; connection?: string | null; instrument?: string | null; coverage?: boolean | string[] | null; dataTimestamp?: number | null; freshness?: string; }
export interface HealthOptions { at?: number; lastSuccessAt?: number | null; dataTimestamp?: number | null; provider?: string | null; connection?: string | null; instrument?: string | null; coverage?: boolean | string[] | null; explanation?: string; remediation?: string; freshness?: string; }
export const HEALTH_STATES: readonly HealthState[];
export const PROPOSAL_STATES: readonly ProposalState[];
export function safeCode(value: unknown, fallback?: string | null): string | null;
export function health(component: string, status: string, code?: string | null, options?: HealthOptions): ComponentHealth;
export function aggregateHealth(component: string, dependencies: Record<string, ComponentHealth | null | undefined>, at?: number): ComponentHealth;
export function providerFailure(error: unknown, fallback?: string): string;
export function fromLegacy(component: string, value: unknown, at?: number, detail?: string | null): ComponentHealth;
