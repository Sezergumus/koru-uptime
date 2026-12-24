// Verifies the 90-day rows and day summaries that the Koru mark draws.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DAY_SECONDS, startOfUtcDay } from '../src/client/daily-health.ts';
import { toPublicStatusSnapshot } from '../src/client/formatters.ts';
import {
  affectedOn,
  KORU_DAYS,
  type KoruRow,
  rowsFromMonitors,
  rowsFromPublicStatus,
  stateOn,
} from '../src/client/koru-history.ts';
import {
  INITIAL_INCIDENTS,
  INITIAL_MONITORS,
  MOCK_NOW_EPOCH,
} from '../src/client/mock-data.ts';

const today = startOfUtcDay(MOCK_NOW_EPOCH);

test('koru rows always cover 90 days, also for a monitor without history', () => {
  const source = INITIAL_MONITORS[0];
  assert.ok(source);
  const [row] = rowsFromMonitors(
    [{ ...source, dailyRollups: [], health: 'UP', mode: 'ACTIVE' }],
    today,
  );
  assert.equal(row?.cells.length, KORU_DAYS);
  assert.equal(row?.cells[KORU_DAYS - 1], 'UP');
  assert.equal(row?.cells[0], 'UNOBSERVED');
});

test('public rows use only the sanitized snapshot and its current state', () => {
  const snapshot = toPublicStatusSnapshot(
    INITIAL_MONITORS,
    INITIAL_INCIDENTS,
    MOCK_NOW_EPOCH,
  );
  const sparse = {
    ...snapshot,
    monitors: snapshot.monitors.map((m) => ({
      ...m,
      state: 'DOWN' as const,
      dailyStates: [],
    })),
  };
  const rows = rowsFromPublicStatus(sparse, today);
  assert.equal(rows.length, snapshot.monitors.length);
  assert.equal(stateOn(rows, today, today), 'down');
  assert.equal(stateOn(rows, today - DAY_SECONDS, today), 'idle');
});

test('a day lists monitors that went down before degraded ones', () => {
  const row = (key: string, state: KoruRow['cells'][number]): KoruRow => ({
    key,
    name: key,
    checkedAt: null,
    cells: Array.from({ length: KORU_DAYS }, () => state),
  });
  const rows = [row('a', 'DEGRADED'), row('b', 'UP'), row('c', 'DOWN')];
  const day = today - 10 * DAY_SECONDS;
  assert.deepEqual(
    affectedOn(rows, day, today).map((m) => m.key),
    ['c', 'a'],
  );
  assert.equal(stateOn(rows, day, today), 'down');
  assert.equal(stateOn([row('b', 'UP')], day, today), 'up');
  assert.equal(stateOn([], day, today), 'idle');
});
