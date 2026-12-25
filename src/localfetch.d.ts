export function localSessionReady(): Promise<unknown>;
export function setLocalSessionReady(promise: Promise<unknown>): void;
export function localFetch(path: string, options?: RequestInit): Promise<Response>;
