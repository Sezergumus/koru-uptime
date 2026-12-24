// Turns monitors into the 90-day rows that the Koru mark draws, for private and public pages alike.
import { DAY_SECONDS, dayStateOf } from './daily-health.ts';
import { classifyDailyBucketState } from './formatters.ts';
import type { ClientMonitor, PublicStatusSnapshot } from './types.ts';

export const KORU_DAYS = 90;

export type KoruCell = ReturnType<typeof dayStateOf>;
export type KoruState = 'up' | 'degraded' | 'down' | 'maintenance' | 'idle';
export type KoruRow = {
  readonly key: string;
  readonly name: string;
  readonly checkedAt: number | null;
  readonly cells: readonly KoruCell[];
};
export type AffectedMonitor = {
  readonly key: string;
  readonly name: string;
  readonly state: 'DOWN' | 'DEGRADED';
  readonly detail?: string;
};

function toCells(
  days: readonly { readonly bucketStart: number; readonly state: KoruCell }[],
  todayState: KoruCell,
  today: number,
): KoruCell[] {
  const cells: KoruCell[] = Array.from(
    { length: KORU_DAYS },
    () => 'UNOBSERVED',
  );
  cells[KORU_DAYS - 1] = todayState;
  for (const day of days) {
    const index = KORU_DAYS - 1 - (today - day.bucketStart) / DAY_SECONDS;
    if (index >= 0 && index < KORU_DAYS) {
      cells[index] = day.state;
    }
  }
  return cells;
}

export function rowsFromMonitors(
  monitors: readonly ClientMonitor[],
  today: number,
): KoruRow[] {
  return monitors.map((m) => ({
    key: m.key,
    name: m.name,
    checkedAt: m.lastCheckedAt,
    cells: toCells(
      m.dailyRollups.map((b) => ({
        bucketStart: b.bucketStart,
        state: classifyDailyBucketState(b),
      })),
      dayStateOf(m, today, today),
      today,
    ),
  }));
}

export function rowsFromPublicStatus(
  snapshot: PublicStatusSnapshot,
  today: number,
): KoruRow[] {
  return snapshot.monitors.map((m) => ({
    key: m.key,
    name: m.name,
    checkedAt: null,
    cells: toCells(
      m.dailyStates,
      m.state === 'UNKNOWN' ? 'UNOBSERVED' : m.state,
      today,
    ),
  }));
}

export function affectedOn(
  rows: readonly KoruRow[],
  day: number,
  today: number,
): AffectedMonitor[] {
  const index = KORU_DAYS - 1 - (today - day) / DAY_SECONDS;
  const found = rows.flatMap((row) => {
    const state = row.cells[index];
    return state === 'DOWN' || state === 'DEGRADED'
      ? [{ key: row.key, name: row.name, state }]
      : [];
  });
  return [
    ...found.filter((m) => m.state === 'DOWN'),
    ...found.filter((m) => m.state === 'DEGRADED'),
  ];
}

export function stateOn(
  rows: readonly KoruRow[],
  day: number,
  today: number,
): KoruState {
  const index = KORU_DAYS - 1 - (today - day) / DAY_SECONDS;
  const cells = new Set(rows.map((row) => row.cells[index]));
  if (cells.has('DOWN')) return 'down';
  if (cells.has('DEGRADED')) return 'degraded';
  if (cells.has('UP')) return 'up';
  return cells.has('MAINTENANCE') ? 'maintenance' : 'idle';
}
