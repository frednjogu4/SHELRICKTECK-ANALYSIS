export interface BuildIdentity {
  readonly status: 'AVAILABLE' | 'UNAVAILABLE';
  readonly id: string | null;
  readonly version: string | null;
  readonly git: string | null;
  readonly builtAt: string | null;
  readonly timestampBasis: string;
}
export declare function projectBuildIdentity(value: unknown): BuildIdentity;
