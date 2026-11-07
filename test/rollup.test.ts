// Exercises exact quantiles, durable coverage, resumable catch-up, and dependency-safe pruning.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import Database from 'better-sqlite3';
import {
  configureDatabase,
  DATABASE_FILE,
  type KoruDatabase,
} from '../src/core/db.ts';
import { applyMigrations, MIGRATIONS } from '../src/core/migrations/index.ts';
import {
  addLatency,
  averageLatency,
  bucketStart,
  DAY,
  emptyAggregate,
  HOUR,
  histogramP95,
  mergeAggregates,
  nearestRank,
  uptime,
} from '../src/core/rollupMath.ts';
import type { MaintenanceOptions, Rollup } from '../src/shared/rollupTypes.ts';
import {
  confirmedDown,
  confirmedUp,
  down,
  monitorInput,
  temporaryStorage,
  up,
} from './storageHelpers.ts';

const BASE = DAY * 20000;

function fixture(t: TestContext, offset = 0) {
  let now = BASE + offset;
  t.mock.method(Date, 'now', () => now * 1000);
  const storage = temporaryStorage(t);
  const db = storage.open();
  db.createMonitor(monitorInput());
  const inspector = new Database(db.filename);
  inspector.pragma('foreign_keys = ON');
  inspector.pragma('wal_autocheckpoint = 0');
  storage.cleanup(() => inspector.close());
  return {
    ...storage,
    db,
    inspector,
    time: (at: number) => {
      now = at;
    },
  };
}

function catchUp(
  db: KoruDatabase,
  at: number,
  count: number,
  resolution: 'hourly' | 'daily' = 'hourly',
  options: MaintenanceOptions = {},
) {
  for (let index = 0; index < 12000; index++) {
    const result = db.runMaintenance({ at, ...options });
    assert.ok(
      result.rows <= (result.phase === 'daily' ? 24 : (options.maxRows ?? 256)),
    );
    const rollups = db.listRollups('api', resolution, { limit: 1000 });
    if (rollups.length >= count) return rollups;
  }
  assert.fail('Catch-up exceeded its slice budget.');
}

function totalSeconds(rollup: Rollup) {
  return Object.values(rollup.seconds).reduce((a, b) => a + b, 0);
}

test('UTC hours and days are half-open and exact p95 uses nearest rank', () => {
  assert.equal(bucketStart(BASE + HOUR - 1), BASE);
  assert.equal(bucketStart(BASE + HOUR), BASE + HOUR);
  assert.equal(bucketStart(BASE + DAY, DAY), BASE + DAY);
  assert.equal(nearestRank([]), null);
  assert.equal(nearestRank([7]), 7);
  assert.equal(nearestRank(Array.from({ length: 20 }, (_, i) => 20 - i)), 19);
  assert.equal(nearestRank(Array.from({ length: 21 }, (_, i) => i + 1)), 20);
});

test('merged percentiles and averages use samples rather than bucket averages', () => {
  const first = emptyAggregate();
  const second = emptyAggregate();
  addLatency(first, 1000);
  for (let i = 0; i < 99; i++) addLatency(second, 1.2);
  first.p95 = 1000;
  second.p95 = 1.2;
  const merged = mergeAggregates([first, second]);
  assert.equal(merged.p95, 2);
  assert.equal(merged.p95Approximate, true);
  assert.ok(Math.abs((averageLatency(merged) ?? 0) - 11.188) < 1e-10);
  assert.equal(averageLatency(emptyAggregate()), null);
  assert.equal(uptime(emptyAggregate()), null);
  merged.seconds.UP = 40;
  merged.seconds.DEGRADED = 10;
  merged.seconds.DOWN = 50;
  merged.seconds.UNKNOWN = 999;
  assert.equal(uptime(merged), 0.4);
});

test('histogram upper edges have at most 1 ms quantization error within range', () => {
  const aggregate = emptyAggregate();
  const samples = [0, 0.01, 1, 1.9, 299999.2, 300000];
  for (const latency of samples) addLatency(aggregate, latency);
  const exact = nearestRank(samples);
  const estimate = histogramP95(aggregate.histogram);
  assert.ok(
    exact !== null &&
      estimate !== null &&
      estimate >= exact &&
      estimate - exact <= 1,
  );
  assert.deepEqual(aggregate.histogram.counts, [
    [0, 1],
    [1, 2],
    [2, 1],
    [300000, 2],
  ]);
});

test('overflow counts merge and explicitly report a conservative overflow upper bound', () => {
  const first = emptyAggregate();
  const second = emptyAggregate();
  addLatency(first, 300000.1);
  addLatency(second, 900000.75);
  const merged = mergeAggregates([first, second]);
  assert.equal(merged.histogram.overflowCount, 2);
  assert.equal(merged.histogram.overflowMax, 900000.75);
  assert.equal(merged.p95, 900000.75);
  assert.equal(merged.latencyCount, 2);
  const corrupt = structuredClone(first);
  Object.assign(corrupt.histogram, { version: 2 });
  assert.throws(() => mergeAggregates([corrupt]), /Incompatible/);
});

test('hourly latency excludes failures and cancellations and keeps exact fractional/overflow p95', (t) => {
  const { db } = fixture(t);
  const values = Array.from({ length: 20 }, (_, i) => 300000 + i + 0.25);
  db.appendChecks(
    values.map((latencyMs, i) => ({
      key: 'api',
      result: { ...up(BASE + i), latencyMs },
    })),
  );
  db.recordCheck('api', down(BASE + 25));
  db.recordCheck('api', {
    status: 'DEGRADED',
    errorCode: 'CERTIFICATE_EXPIRING',
    checkedAt: BASE + 26,
    latencyMs: 1.5,
  });
  db.recordCheck('api', {
    status: 'CANCELLED',
    checkedAt: BASE + 27,
    latencyMs: 1000000,
  });
  db.recordCheck('api', up(BASE + HOUR));
  const [first] = catchUp(db, BASE + HOUR, 1, 'hourly', { maxRows: 3 });
  assert.ok(first);
  assert.deepEqual(first.counts, { UP: 20, DEGRADED: 1, DOWN: 1 });
  assert.equal(first.latencyCount, 21);
  assert.equal(first.p95, nearestRank([...values, 1.5]));
  assert.equal(first.p95Approximate, false);
  assert.equal(first.histogram.overflowCount, 20);
  assert.equal(first.seconds.DOWN, 0);
  assert.equal(first.seconds.UP, 0);
  assert.equal(totalSeconds(first), HOUR);
});

test('confirmed downtime starts at confirmation and health expires at the freshness deadline', (t) => {
  const { db } = fixture(t);
  db.commitTransition('api', up(BASE + 10), confirmedUp);
  db.recordCheck('api', down(BASE + 20));
  db.recordCheck('api', down(BASE + 30));
  db.commitTransition('api', down(BASE + 40), confirmedDown(BASE + 20));
  const [first] = catchUp(db, BASE + HOUR, 1);
  assert.ok(first);
  assert.equal(first.seconds.UNKNOWN, 10);
  assert.equal(first.seconds.UP, 30);
  assert.equal(first.seconds.DOWN, 120);
  assert.equal(first.seconds.UNOBSERVED, HOUR - 160);
  assert.equal(uptime(first), 0.2);
});

test('stale gaps stay unobserved when the same confirmed health later becomes fresh', (t) => {
  const { db } = fixture(t);
  db.commitTransition('api', up(BASE), confirmedUp);
  db.recordCheck('api', up(BASE + 300));
  const [first] = catchUp(db, BASE + HOUR, 1);
  assert.ok(first);
  assert.equal(first.seconds.UP, 240);
  assert.equal(first.seconds.UNOBSERVED, HOUR - 240);
});

test('mode changes, configuration resets, renames, and partial first hours preserve explicit coverage', (t) => {
  const { db, time } = fixture(t, 10);
  db.commitTransition('api', up(BASE + 20), confirmedUp);
  time(BASE + 30);
  db.updateMonitor('api', { ...monitorInput(), name: 'Renamed' });
  time(BASE + 40);
  db.updateMonitor('api', {
    ...monitorInput(),
    config: { type: 'HTTP', url: 'http://127.0.0.1:9999/', timeoutMs: 1000 },
  });
  time(BASE + 50);
  db.setMonitorMode('api', 'PAUSED');
  time(BASE + 60);
  db.setMonitorMode('api', 'MAINTENANCE');
  time(BASE + 70);
  db.setMonitorMode('api', 'ARCHIVED');
  const [first] = catchUp(db, BASE + HOUR, 1);
  assert.ok(first);
  assert.deepEqual(first.seconds, {
    UP: 20,
    DEGRADED: 0,
    DOWN: 0,
    UNKNOWN: 20,
    UNOBSERVED: 10,
    PAUSED: 10,
    MAINTENANCE: 10,
    ARCHIVED: HOUR - 70,
  });
  assert.equal(totalSeconds(first), HOUR);
});

test('a crash/restart discards the unproven tail and does not turn an open incident into downtime', (t) => {
  const { db } = fixture(t);
  db.commitTransition('api', down(BASE), confirmedDown(BASE));
  db.recordCheck('api', down(BASE + 10));
  db.resetForRestart(BASE + 300);
  db.commitTransition('api', down(BASE + 320), confirmedDown(BASE + 300));
  const [first] = catchUp(db, BASE + HOUR, 1);
  assert.ok(first);
  assert.equal(first.seconds.DOWN, 130);
  assert.equal(first.seconds.UNOBSERVED, 3450);
  assert.equal(first.seconds.UNKNOWN, 20);
  assert.equal(db.listIncidents('api').length, 1);
});

test('graceful observation finish bounds coverage through shutdown and excludes the following offline gap', (t) => {
  const { db } = fixture(t);
  db.commitTransition('api', up(BASE), confirmedUp);
  db.finishObservation(BASE + 20);
  db.resetForRestart(BASE + 300);
  const [first] = catchUp(db, BASE + HOUR, 1);
  assert.ok(first);
  assert.equal(first.seconds.UP, 20);
  assert.equal(first.seconds.UNOBSERVED, 280);
  assert.equal(first.seconds.UNKNOWN, HOUR - 300);
});

test('empty and all-failure hours have null latency and uptime denominators', (t) => {
  const { db } = fixture(t);
  db.recordCheck('api', down(BASE + 1));
  const rollups = catchUp(db, BASE + HOUR * 2, 2);
  assert.equal(rollups[0]?.p95, null);
  assert.equal(rollups[0]?.latencyCount, 0);
  assert.equal(rollups[1]?.counts.DOWN, 0);
  for (const row of rollups) {
    assert.equal(uptime(row), null);
    assert.equal(totalSeconds(row), HOUR);
  }
});

test('hour/day boundary observations belong to exactly one bucket and daily counts merge', (t) => {
  const { db } = fixture(t);
  db.recordCheck('api', { ...up(BASE + HOUR - 1), latencyMs: 10.1 });
  db.recordCheck('api', { ...up(BASE + HOUR), latencyMs: 20.2 });
  db.recordCheck('api', { ...up(BASE + DAY - 1), latencyMs: 30.3 });
  db.recordCheck('api', { ...up(BASE + DAY), latencyMs: 999 });
  const [daily] = catchUp(db, BASE + DAY, 1, 'daily', { maxRows: 2 });
  assert.ok(daily);
  assert.equal(daily.counts.UP, 3);
  assert.ok(Math.abs(daily.latencySum - 60.6) < 1e-10);
  assert.ok(Math.abs((averageLatency(daily) ?? 0) - 20.2) < 1e-10);
  assert.equal(daily.p95, 31);
  assert.equal(daily.p95Approximate, true);
  assert.equal(totalSeconds(daily), DAY);
  const hourly = db.listRollups('api', 'hourly', { limit: 1000 });
  assert.equal(hourly[0]?.counts.UP, 1);
  assert.equal(hourly[1]?.counts.UP, 1);
  assert.equal(hourly[23]?.counts.UP, 1);
});

test('catch-up resumes a partially processed bucket after reopen without double-counting', (t) => {
  const { db, inspector, open } = fixture(t);
  db.appendChecks(
    Array.from({ length: 19 }, (_, i) => ({
      key: 'api',
      result: { ...up(BASE + i), latencyMs: i + 0.1 },
    })),
  );
  for (let i = 0; i < 8; i++)
    db.runMaintenance({ at: BASE + HOUR, maxRows: 2 });
  assert.equal(db.listRollups('api', 'hourly').length, 0);
  assert.ok(inspector.prepare('SELECT 1 FROM rollup_work').get());
  db.close();
  const reopened = open();
  const [first] = catchUp(reopened, BASE + HOUR, 1, 'hourly', { maxRows: 2 });
  assert.equal(first?.latencyCount, 19);
  assert.equal(first?.p95, 18.1);
  for (let i = 0; i < 60; i++)
    reopened.runMaintenance({ at: BASE + HOUR, maxRows: 2 });
  assert.deepEqual(reopened.listRollups('api', 'hourly'), [first]);
  assert.deepEqual(
    inspector.prepare('SELECT * FROM rollup_latency_work').all(),
    [],
  );
  assert.throws(() => reopened.recordCheck('api', up(BASE + 5)), {
    code: 'INVALID_INPUT',
  });
});

test('roll-up failure rolls back source sealing, partial counts, and progress atomically', (t) => {
  const { db, inspector } = fixture(t);
  db.recordCheck('api', up(BASE));
  db.runMaintenance({ at: BASE + HOUR });
  inspector.exec(
    "CREATE TRIGGER reject_work BEFORE INSERT ON rollup_work BEGIN SELECT RAISE(ABORT, 'fail'); END;",
  );
  assert.throws(() => db.runMaintenance({ at: BASE + HOUR }), {
    code: 'CONSTRAINT_VIOLATION',
  });
  assert.deepEqual(
    inspector.prepare('SELECT sealed_before FROM rollup_progress').get(),
    { sealed_before: 0 },
  );
  assert.deepEqual(
    inspector.prepare('SELECT * FROM rollup_latency_work').all(),
    [],
  );
  inspector.exec('DROP TRIGGER reject_work');
  const [first] = catchUp(db, BASE + HOUR, 1);
  assert.equal(first?.counts.UP, 1);
});

test('retention keeps raw inputs for pending hourly work and hourly inputs for pending daily work', (t) => {
  const { db, inspector } = fixture(t);
  db.recordCheck('api', up(BASE));
  const at = BASE + DAY * 3;
  // First raw-retention turn arrives before the first hourly bucket has committed.
  for (let i = 0; i < 4; i++)
    db.runMaintenance({
      at,
      maxRows: 1,
      retention: { rawHours: 1, hourlyDays: 1, dailyDays: 1 },
    });
  assert.equal(db.listChecks('api').length, 1);
  assert.equal(db.listRollups('api', 'hourly').length, 0);
  catchUp(db, at, 1, 'hourly', {
    maxRows: 1,
    retention: { rawHours: 1, hourlyDays: 1, dailyDays: 1 },
  });
  // The first day is incomplete and may not lose its already summarized hour.
  for (let i = 0; i < 20; i++)
    db.runMaintenance({
      at,
      maxRows: 1,
      retention: { rawHours: 1, hourlyDays: 1, dailyDays: 1 },
    });
  assert.equal(db.listRollups('api', 'hourly')[0]?.bucketStart, BASE);
  assert.equal(db.listChecks('api').length, 0);
  catchUp(db, at, 1, 'daily', {
    maxRows: 1,
    retention: { rawHours: 1, hourlyDays: 1, dailyDays: 1 },
  });
  const daily = db.listRollups('api', 'daily')[0];
  assert.equal(daily?.counts.UP, 1);
  for (let i = 0; i < 100; i++)
    db.runMaintenance({
      at,
      maxRows: 100,
      retention: { rawHours: 1, hourlyDays: 1, dailyDays: 1 },
    });
  assert.equal(
    inspector
      .prepare('SELECT 1 FROM hourly_rollups WHERE bucket_start = ?')
      .get(BASE),
    undefined,
  );
  assert.equal(
    inspector
      .prepare('SELECT 1 FROM daily_rollups WHERE bucket_start = ?')
      .get(BASE),
    undefined,
  );
});

test('raw sample at the next-hour watermark remains available for its pending summary', (t) => {
  const { db } = fixture(t);
  db.recordCheck('api', up(BASE + HOUR));
  catchUp(db, BASE + DAY * 2, 1, 'hourly', {
    maxRows: 1,
    retention: { rawHours: 1 },
  });
  // Stop before the second bucket finishes; pruning must not treat its start as completed input.
  for (let i = 0; i < 4; i++)
    db.runMaintenance({
      at: BASE + DAY * 2,
      maxRows: 1,
      retention: { rawHours: 1 },
    });
  assert.equal(db.listChecks('api').length, 1);
  const summaries = catchUp(db, BASE + DAY * 2, 2, 'hourly', {
    maxRows: 1,
    retention: { rawHours: 1 },
  });
  assert.equal(summaries[1]?.counts.UP, 1);
});

test('maintenance validates options and ownership and uses bounded vacuum/checkpoint phases', (t) => {
  const { db, inspector } = fixture(t);
  assert.throws(() => db.runMaintenance({ maxRows: 0 }), {
    code: 'INVALID_INPUT',
  });
  assert.throws(() => db.runMaintenance({ retention: { rawHours: 0 } }), {
    code: 'INVALID_INPUT',
  });
  const phases = Array.from({ length: 6 }, () =>
    db.runMaintenance({ at: BASE }),
  );
  assert.deepEqual(
    phases.map((item) => item.phase),
    ['coverage', 'hourly', 'daily', 'retention', 'vacuum', 'checkpoint'],
  );
  assert.equal(phases[5]?.checkpoint, 'done');
  assert.equal(inspector.pragma('integrity_check', { simple: true }), 'ok');
  db.close();
  assert.throws(() => db.runMaintenance(), { code: 'DATABASE_CLOSED' });
});

test('confirmed coverage splits at UTC hour/day boundaries and daily uptime remains time weighted', (t) => {
  const { db } = fixture(t, DAY - 10);
  db.commitTransition('api', up(BASE + DAY - 5), confirmedUp);
  db.recordCheck('api', up(BASE + DAY + 5));
  const summaries = catchUp(db, BASE + DAY + HOUR, 2);
  assert.equal(summaries[0]?.seconds.UP, 5);
  assert.equal(summaries[0]?.seconds.UNKNOWN, 5);
  assert.equal(summaries[0]?.seconds.UNOBSERVED, HOUR - 10);
  assert.equal(summaries[1]?.seconds.UP, 125);
  assert.equal(summaries[1]?.seconds.UNOBSERVED, HOUR - 125);
  const [daily] = catchUp(db, BASE + DAY + HOUR, 1, 'daily');
  assert.ok(daily);
  assert.equal(daily.seconds.UP, 5);
  assert.equal(daily.seconds.UNKNOWN, 5);
  assert.equal(daily.seconds.UNOBSERVED, DAY - 10);
  assert.equal(uptime(daily), 1);
});

test('DEGRADED is successful latency but a separate confirmed duration that reduces full-health uptime', (t) => {
  const { db } = fixture(t);
  db.commitTransition('api', up(BASE), confirmedUp);
  db.commitTransition(
    'api',
    {
      status: 'DEGRADED',
      errorCode: 'CERTIFICATE_EXPIRING',
      checkedAt: BASE + 30,
      latencyMs: 50,
    },
    { ...confirmedUp, health: 'DEGRADED' },
  );
  const [summary] = catchUp(db, BASE + HOUR, 1);
  assert.ok(summary);
  assert.equal(summary.latencyCount, 2);
  assert.equal(summary.seconds.UP, 30);
  assert.equal(summary.seconds.DEGRADED, 120);
  assert.equal(uptime(summary), 0.2);
});

test('failed final aggregate publication rolls back the percentile cursor and progress for a safe retry', (t) => {
  const { db, inspector } = fixture(t);
  db.recordCheck('api', up(BASE));
  inspector.exec(
    "CREATE TRIGGER reject_hour BEFORE INSERT ON hourly_rollups BEGIN SELECT RAISE(ABORT, 'fail'); END;",
  );
  let failed = false;
  for (let i = 0; i < 30 && !failed; i++) {
    try {
      db.runMaintenance({ at: BASE + HOUR });
    } catch (error) {
      assert.equal((error as { code: string }).code, 'CONSTRAINT_VIOLATION');
      failed = true;
    }
  }
  assert.ok(failed);
  assert.deepEqual(
    inspector.prepare('SELECT hourly_next FROM rollup_progress').get(),
    { hourly_next: BASE },
  );
  assert.equal(db.listRollups('api', 'hourly').length, 0);
  assert.equal(
    inspector
      .prepare<[], { count: number }>(
        'SELECT count(*) AS count FROM rollup_latency_work',
      )
      .get()?.count,
    1,
  );
  inspector.exec('DROP TRIGGER reject_hour');
  const [first] = catchUp(db, BASE + HOUR, 1);
  assert.equal(first?.counts.UP, 1);
  assert.equal(first?.p95, 1.25);
});

test('backwards wall-clock changes and cancelled samples do not rewrite closed coverage', (t) => {
  const { db, time } = fixture(t);
  db.commitTransition('api', up(BASE + 20), confirmedUp);
  time(BASE + 10);
  db.setMonitorMode('api', 'PAUSED');
  const [first] = catchUp(db, BASE + HOUR, 1);
  assert.ok(first);
  assert.equal(first.seconds.UNKNOWN, 20);
  assert.equal(first.seconds.UP, 0);
  assert.equal(first.seconds.PAUSED, HOUR - 20);
  assert.equal(
    db.recordCheck('api', {
      status: 'CANCELLED',
      checkedAt: BASE,
      latencyMs: 0,
    }),
    null,
  );
  assert.deepEqual(db.listRollups('api', 'hourly'), [first]);
});

test('multiple monitors catch up independently and pausing survives restart as excluded coverage', (t) => {
  const { db, time } = fixture(t);
  db.createMonitor(monitorInput('second'));
  db.commitTransition('second', up(BASE), confirmedUp);
  time(BASE + 10);
  db.setMonitorMode('second', 'PAUSED');
  db.resetForRestart(BASE + 100);
  for (let i = 0; i < 80; i++)
    db.runMaintenance({ at: BASE + HOUR, maxRows: 1 });
  const first = db.listRollups('api', 'hourly')[0];
  const second = db.listRollups('second', 'hourly')[0];
  assert.equal(first?.seconds.UP, 0);
  assert.equal(second?.seconds.UP, 10);
  assert.equal(second?.seconds.PAUSED, HOUR - 10);
});

test('checkpoint defers an oversized WAL and never replaces it with an unbounded synchronous operation', (t) => {
  const { db, inspector } = fixture(t);
  inspector.exec(
    'CREATE TABLE wal_padding (data BLOB); INSERT INTO wal_padding VALUES (zeroblob(5000000));',
  );
  let checkpoint: ReturnType<KoruDatabase['runMaintenance']> | undefined;
  for (let i = 0; i < 6; i++) checkpoint = db.runMaintenance({ at: BASE });
  assert.equal(checkpoint?.phase, 'checkpoint');
  assert.equal(checkpoint?.checkpoint, 'deferred');
  assert.equal(checkpoint?.completed, false);
});

test('checkpoint uses active frames instead of a previously allocated large WAL file', (t) => {
  const { db, inspector } = fixture(t);
  inspector.exec(
    'CREATE TABLE wal_padding (data BLOB); INSERT INTO wal_padding VALUES (zeroblob(5000000));',
  );
  inspector.pragma('wal_checkpoint(PASSIVE)');
  inspector.exec('INSERT INTO wal_padding VALUES (zeroblob(10));');
  let checkpoint: ReturnType<KoruDatabase['runMaintenance']> | undefined;
  for (let i = 0; i < 6; i++) checkpoint = db.runMaintenance({ at: BASE });
  assert.equal(checkpoint?.checkpoint, 'done');
});

test('PASSIVE checkpoint reports a pinned reader without waiting and retries after release', (t) => {
  const { db, inspector } = fixture(t);
  inspector.exec('BEGIN');
  try {
    inspector.prepare('SELECT count(*) FROM checks').get();
    db.recordCheck('api', up(BASE));
    let checkpoint: ReturnType<KoruDatabase['runMaintenance']> | undefined;
    for (let i = 0; i < 6; i++) checkpoint = db.runMaintenance({ at: BASE });
    assert.equal(checkpoint?.checkpoint, 'busy');
  } finally {
    inspector.exec('ROLLBACK');
  }
  let checkpoint: ReturnType<KoruDatabase['runMaintenance']> | undefined;
  for (let i = 0; i < 6; i++) checkpoint = db.runMaintenance({ at: BASE });
  assert.equal(checkpoint?.checkpoint, 'done');
});

test('daily publication and progress roll back together and reruns cannot duplicate a day', (t) => {
  const { db, inspector } = fixture(t);
  db.recordCheck('api', up(BASE));
  inspector.exec(
    "CREATE TRIGGER reject_day BEFORE INSERT ON daily_rollups BEGIN SELECT RAISE(ABORT, 'fail'); END;",
  );
  let failed = false;
  for (let index = 0; index < 1000 && !failed; index++) {
    try {
      db.runMaintenance({ at: BASE + DAY });
    } catch (error) {
      assert.equal((error as { code: string }).code, 'CONSTRAINT_VIOLATION');
      failed = true;
    }
  }
  assert.ok(failed);
  assert.equal(db.listRollups('api', 'hourly').length, 24);
  assert.equal(db.listRollups('api', 'daily').length, 0);
  assert.deepEqual(
    inspector.prepare('SELECT daily_next FROM rollup_progress').get(),
    { daily_next: BASE },
  );
  inspector.exec('DROP TRIGGER reject_day');
  const [daily] = catchUp(db, BASE + DAY, 1, 'daily');
  assert.equal(daily?.counts.UP, 1);
  for (let i = 0; i < 100; i++) db.runMaintenance({ at: BASE + DAY });
  assert.deepEqual(db.listRollups('api', 'daily'), [daily]);
});

test('schema 1 inactive modes start excluded coverage on restart without inventing their past', (t) => {
  t.mock.method(Date, 'now', () => BASE * 1000);
  const storage = temporaryStorage(t);
  const native = new Database(join(storage.directory, DATABASE_FILE));
  configureDatabase(native);
  applyMigrations(native, MIGRATIONS.slice(0, 1));
  native
    .prepare(`INSERT INTO monitors (key, name, source, type, config, mode, interval_seconds, failure_threshold, recovery_threshold, created_at, updated_at)
    VALUES ('api', 'API', 'yaml', 'HTTP', ?, 'PAUSED', 60, 3, 2, ?, ?)`)
    .run(JSON.stringify(monitorInput().config), BASE - 10, BASE - 5);
  native
    .prepare("INSERT INTO monitor_state (monitor_id, health) VALUES (1, 'UP')")
    .run();
  native.close();
  const db = storage.open();
  db.resetForRestart(BASE);
  const summaries = catchUp(db, BASE + HOUR, 2);
  assert.equal(summaries[0]?.seconds.UNOBSERVED, HOUR);
  assert.equal(summaries[1]?.seconds.PAUSED, HOUR);
  assert.equal(db.getState('api')?.health, 'UP');
});
