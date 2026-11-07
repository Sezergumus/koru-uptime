// Defines durable aggregate and maintenance contracts independently of SQLite.
export type CoverageKind =
  | 'UP'
  | 'DEGRADED'
  | 'DOWN'
  | 'UNKNOWN'
  | 'UNOBSERVED'
  | 'PAUSED'
  | 'MAINTENANCE'
  | 'ARCHIVED';

export type Histogram = {
  version: 1;
  counts: [number, number][];
  overflowCount: number;
  overflowMax: number | null;
};

export type Aggregate = {
  counts: { UP: number; DEGRADED: number; DOWN: number };
  seconds: Record<CoverageKind, number>;
  latencyCount: number;
  latencySum: number;
  latencyMin: number | null;
  latencyMax: number | null;
  p95: number | null;
  p95Approximate: boolean;
  histogram: Histogram;
};

export type Rollup = Aggregate & { bucketStart: number };
export type Retention = {
  rawHours: number;
  hourlyDays: number;
  dailyDays: number;
};
export type MaintenanceOptions = {
  at?: number;
  maxRows?: number;
  retention?: Partial<Retention>;
};
export type MaintenanceResult = {
  phase:
    | 'coverage'
    | 'hourly'
    | 'daily'
    | 'retention'
    | 'vacuum'
    | 'checkpoint';
  rows: number;
  completed: boolean;
  checkpoint?: 'done' | 'busy' | 'deferred';
};
