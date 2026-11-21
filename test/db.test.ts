// Exercises durable history, rollback, configuration changes, and ownership boundaries.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import Database from 'better-sqlite3';
import {
  configureDatabase,
  DATABASE_FILE,
  openDatabase,
} from '../src/core/db.ts';
import { ENGINE_LOCK_FILE } from '../src/core/engineLock.ts';
import { applyMigrations } from '../src/core/migrations/index.ts';
import type { MonitorInput } from '../src/shared/storageTypes.ts';
import type { ProbeResult } from '../src/shared/types.ts';
import {
  confirmedDown,
  confirmedUp,
  down,
  monitorInput,
  temporaryStorage,
  up,
} from './storageHelpers.ts';

test('file-backed connections apply and retain the required SQLite settings', (t) => {
  const fixture = temporaryStorage(t);
  const db = new Database(join(fixture.directory, DATABASE_FILE));
  fixture.cleanup(() => db.close());
  configureDatabase(db);
  const settings: Record<string, string | number> = {
    auto_vacuum: 2,
    journal_mode: 'wal',
    synchronous: 1,
    foreign_keys: 1,
    temp_store: 2,
    cache_size: -8000,
    busy_timeout: 5000,
  };
  for (const [name, value] of Object.entries(settings)) {
    assert.equal(db.pragma(name, { simple: true }), value);
  }
  applyMigrations(db);
  db.close();
  const storage = fixture.open();
  assert.equal(storage.schemaVersion, 4);
  const check = new Database(storage.filename, { readonly: true });
  fixture.cleanup(() => check.close());
  assert.equal(check.pragma('auto_vacuum', { simple: true }), 2);
  assert.equal(check.pragma('journal_mode', { simple: true }), 'wal');
});

test('opening creates stable monitors with defaults and initial UNKNOWN state', (t) => {
  const fixture = temporaryStorage(t);
  const db = fixture.open();
  const monitor = db.createMonitor(monitorInput());
  assert.equal(monitor.key, 'api');
  assert.equal(monitor.source, 'yaml');
  assert.equal(monitor.mode, 'ACTIVE');
  assert.equal(monitor.intervalSeconds, 60);
  assert.equal(monitor.failureThreshold, 3);
  assert.equal(monitor.recoveryThreshold, 2);
  assert.ok(Number.isInteger(monitor.id));
  assert.ok(Number.isInteger(monitor.createdAt));
  assert.deepEqual(db.getMonitor('api'), monitor);
  assert.equal(db.getState('api')?.health, 'UNKNOWN');
  assert.equal(db.getState('api')?.lastCheckedAt, null);
  assert.equal(db.getMonitor('absent'), undefined);
  assert.equal(db.getState('absent'), undefined);
});

test('all delivered probe configurations persist through a connection reopen', (t) => {
  const fixture = temporaryStorage(t);
  const db = fixture.open();
  const inputs: MonitorInput[] = [
    monitorInput('http'),
    {
      ...monitorInput('tcp'),
      config: { type: 'TCP', host: '127.0.0.1', port: 5432, timeoutMs: 1000 },
    },
    {
      ...monitorInput('dns'),
      config: {
        type: 'DNS',
        host: 'service.test',
        record: 'AAAA',
        expectedAddress: '::1',
        server: '[::1]:5353',
        timeoutMs: 1000,
      },
    },
    {
      ...monitorInput('ssl'),
      config: {
        type: 'SSL',
        host: 'service.test',
        port: 443,
        warnDays: 14,
        timeoutMs: 1000,
      },
    },
  ];
  const monitors = inputs.map((input) => db.createMonitor(input));
  const at = Math.floor(Date.now() / 1000);
  db.recordCheck('tcp', up(at));
  db.commitTransition('http', down(at), confirmedDown(at));
  const incident = db.getOpenIncident('http');
  db.close();
  const reopened = fixture.open();
  for (const monitor of monitors)
    assert.deepEqual(reopened.getMonitor(monitor.key), monitor);
  assert.equal(reopened.listChecks('tcp').length, 1);
  assert.equal(reopened.getState('http')?.health, 'DOWN');
  assert.deepEqual(reopened.getOpenIncident('http'), incident);
});

test('values are bound as data and unsupported secret-bearing fields are rejected', (t) => {
  const fixture = temporaryStorage(t);
  const db = fixture.open();
  const name = "service'); DROP TABLE monitors; --";
  const monitor = db.createMonitor({ ...monitorInput(), name });
  assert.equal(db.getMonitor('api')?.name, name);
  assert.equal(db.listMonitors().length, 1);
  assert.throws(() => db.createMonitor(monitorInput()), {
    code: 'CONSTRAINT_VIOLATION',
  });
  assert.equal(db.getMonitor('api')?.id, monitor.id);
  const config = {
    ...monitorInput().config,
    headers: { Authorization: 'secret' },
  };
  assert.throws(() => db.createMonitor({ ...monitorInput('secret'), config }), {
    code: 'INVALID_INPUT',
  });
  assert.equal(db.getMonitor('secret'), undefined);
});

test('invalid monitor definitions fail without leaving a state row or monitor', (t) => {
  const fixture = temporaryStorage(t);
  const db = fixture.open();
  const inputs: MonitorInput[] = [
    { ...monitorInput(), key: 'invalid/key' },
    { ...monitorInput(), name: ' ' },
    { ...monitorInput(), intervalSeconds: 1 },
    { ...monitorInput(), failureThreshold: 0 },
    {
      ...monitorInput(),
      config: {
        type: 'HTTP',
        url: 'http://user:secret@127.0.0.1/',
        timeoutMs: 1000,
      },
    },
    {
      ...monitorInput(),
      config: {
        type: 'TCP',
        host: 'localhost/path',
        port: 80,
        timeoutMs: 1000,
      },
    },
    {
      ...monitorInput(),
      config: {
        type: 'SSL',
        host: 'localhost',
        port: 443,
        timeoutMs: 1000,
        warnDays: 14,
        ca: 'secret',
      },
    },
  ];
  for (const input of inputs)
    assert.throws(() => db.createMonitor(input), { code: 'INVALID_INPUT' });
  assert.deepEqual(db.listMonitors(), []);
});

test('check batches roll back all inserts and freshness updates on any failure', (t) => {
  const fixture = temporaryStorage(t);
  const db = fixture.open();
  db.createMonitor(monitorInput());
  db.recordCheck('api', up(100));
  const before = db.getState('api');
  assert.throws(
    () =>
      db.appendChecks([
        { key: 'api', result: up(200) },
        { key: 'absent', result: down(200) },
      ]),
    { code: 'MONITOR_NOT_FOUND' },
  );
  assert.equal(db.listChecks('api').length, 1);
  assert.deepEqual(db.getState('api'), before);
  assert.throws(
    () =>
      db.appendChecks([
        { key: 'api', result: up(300) },
        { key: 'api', result: { ...up(300), latencyMs: Number.NaN } },
      ]),
    { code: 'INVALID_INPUT' },
  );
  assert.equal(db.listChecks('api').length, 1);
});

test('cancelled checks never enter history or change saved state', (t) => {
  const fixture = temporaryStorage(t);
  const db = fixture.open();
  db.createMonitor(monitorInput());
  const before = db.getState('api');
  const cancelled: ProbeResult = {
    status: 'CANCELLED',
    checkedAt: 100,
    latencyMs: 0,
  };
  assert.equal(db.recordCheck('api', cancelled), null);
  assert.deepEqual(db.listChecks('api'), []);
  assert.deepEqual(db.getState('api'), before);
  assert.throws(
    () => db.commitTransition('api', cancelled, confirmedDown(100)),
    { code: 'INVALID_TRANSITION' },
  );
});

test('bounded history queries use stable cursors, including checks at identical timestamps', (t) => {
  const fixture = temporaryStorage(t);
  const db = fixture.open();
  db.createMonitor(monitorInput());
  db.appendChecks(
    [1, 2, 3].map((latencyMs) => ({
      key: 'api',
      result: { ...up(100), latencyMs },
    })),
  );
  const first = db.listChecks('api', { limit: 2 });
  assert.deepEqual(
    first.map((check) => check.result.latencyMs),
    [3, 2],
  );
  const cursor = first[1];
  assert.ok(cursor);
  const second = db.listChecks('api', { beforeId: cursor.id, limit: 2 });
  assert.deepEqual(
    second.map((check) => check.result.latencyMs),
    [1],
  );
  assert.throws(() => db.listChecks('api', { limit: 1001 }), {
    code: 'INVALID_INPUT',
  });
  assert.throws(
    () =>
      db.appendChecks(
        Array.from({ length: 1001 }, () => ({ key: 'api', result: up(100) })),
      ),
    { code: 'INVALID_INPUT' },
  );
});

test('a confirmed transition atomically records the sample, state, and incident lifecycle', (t) => {
  const fixture = temporaryStorage(t);
  const db = fixture.open();
  db.createMonitor(monitorInput());
  const first = db.commitTransition('api', down(100), confirmedDown(98));
  assert.ok(first.incident);
  assert.equal(first.incident.firstFailureAt, 98);
  assert.equal(first.incident.confirmedAt, 100);
  assert.equal(db.getState('api')?.health, 'DOWN');
  assert.equal(db.getState('api')?.staleAfter, 220);
  assert.equal(db.listChecks('api').length, 1);
  db.commitTransition('api', up(110), confirmedUp);
  assert.equal(db.getState('api')?.health, 'UP');
  assert.equal(db.getOpenIncident('api'), undefined);
  const incident = db.listIncidents('api')[0];
  assert.equal(incident?.id, first.incident.id);
  assert.equal(incident?.resolvedAt, 110);
  assert.equal(incident?.resolutionReason, 'recovered');
  assert.equal(db.listChecks('api').length, 2);
});

test('failed incident insertion rolls back the triggering sample and health change', (t) => {
  const fixture = temporaryStorage(t);
  const db = fixture.open();
  db.createMonitor(monitorInput());
  const inspector = new Database(db.filename);
  fixture.cleanup(() => inspector.close());
  inspector.exec(
    "CREATE TRIGGER block_incident BEFORE INSERT ON incidents BEGIN SELECT RAISE(ABORT, 'blocked'); END;",
  );
  const before = db.getState('api');
  assert.throws(
    () => db.commitTransition('api', down(100), confirmedDown(98)),
    { code: 'CONSTRAINT_VIOLATION' },
  );
  assert.deepEqual(db.listChecks('api'), []);
  assert.deepEqual(db.getState('api'), before);
  assert.equal(db.getOpenIncident('api'), undefined);
  inspector.exec('DROP TRIGGER block_incident');
  assert.ok(db.commitTransition('api', down(100), confirmedDown(98)).incident);
});

test('invalid transition thresholds and out-of-order results cannot alter saved health', (t) => {
  const fixture = temporaryStorage(t);
  const db = fixture.open();
  db.createMonitor(monitorInput());
  assert.throws(
    () =>
      db.commitTransition('api', down(100), {
        ...confirmedDown(98),
        failureStreak: 2,
      }),
    { code: 'INVALID_TRANSITION' },
  );
  assert.throws(
    () =>
      db.commitTransition('api', up(100), {
        ...confirmedUp,
        recoveryStreak: 1,
      }),
    { code: 'INVALID_TRANSITION' },
  );
  assert.deepEqual(db.listChecks('api'), []);
  db.commitTransition('api', down(100), confirmedDown(98));
  assert.throws(() => db.commitTransition('api', up(99), confirmedUp), {
    code: 'INVALID_TRANSITION',
  });
  assert.equal(db.getState('api')?.health, 'DOWN');
  assert.equal(db.listIncidents('api').length, 1);
});

test('restart clears active freshness while preserving and reconciling an existing incident', (t) => {
  const fixture = temporaryStorage(t);
  let db = fixture.open();
  const at = Math.floor(Date.now() / 1000);
  db.createMonitor(monitorInput());
  db.commitTransition('api', down(at), confirmedDown(at - 2));
  const original = db.getOpenIncident('api');
  db.close();
  db = fixture.open();
  db.resetForRestart();
  assert.equal(db.getState('api')?.health, 'UNKNOWN');
  assert.equal(db.getState('api')?.lastCheckedAt, null);
  assert.equal(db.getState('api')?.staleAfter, null);
  db.commitTransition('api', down(at + 10), confirmedDown(at + 8));
  assert.deepEqual(db.getOpenIncident('api'), original);
  assert.equal(db.listIncidents('api').length, 1);
  db.commitTransition('api', up(at + 20), confirmedUp);
  assert.equal(db.listIncidents('api')[0]?.resolutionReason, 'recovered');
});

for (const mode of ['PAUSED', 'MAINTENANCE', 'ARCHIVED'] as const) {
  test(`${mode} preserves history, closes incidents, and prevents new checks`, (t) => {
    const fixture = temporaryStorage(t);
    const db = fixture.open();
    const monitor = db.createMonitor(monitorInput());
    db.commitTransition('api', down(100), confirmedDown(98));
    db.setMonitorMode('api', mode);
    assert.equal(db.getState('api')?.health, 'DOWN');
    assert.equal(db.getOpenIncident('api'), undefined);
    assert.equal(
      db.listIncidents('api')[0]?.resolutionReason,
      mode.toLowerCase(),
    );
    assert.equal(db.listChecks('api').length, 1);
    assert.throws(() => db.recordCheck('api', up()), {
      code: 'MONITOR_INACTIVE',
    });
    db.resetForRestart();
    assert.equal(db.getState('api')?.health, 'DOWN');
    assert.equal(db.listMonitors().length, mode === 'ARCHIVED' ? 0 : 1);
    assert.equal(db.listMonitors({ includeArchived: true }).length, 1);
    db.setMonitorMode('api', 'ACTIVE');
    assert.equal(db.getMonitor('api')?.id, monitor.id);
    assert.equal(db.getState('api')?.health, 'UNKNOWN');
    assert.equal(db.getState('api')?.failureStreak, 0);
  });
}

test('renaming preserves health; changing configuration resets it without deleting history', (t) => {
  const fixture = temporaryStorage(t);
  const db = fixture.open();
  const monitor = db.createMonitor(monitorInput());
  db.commitTransition('api', down(100), confirmedDown(98));
  db.updateMonitor('api', { ...monitorInput(), name: 'Renamed API' });
  assert.equal(db.getState('api')?.health, 'DOWN');
  assert.ok(db.getOpenIncident('api'));
  db.updateMonitor('api', {
    ...monitorInput(),
    config: { type: 'HTTP', url: 'http://127.0.0.1:9090/', timeoutMs: 1000 },
  });
  assert.equal(db.getMonitor('api')?.id, monitor.id);
  assert.equal(db.getState('api')?.health, 'UNKNOWN');
  assert.equal(db.getState('api')?.lastCheckedAt, null);
  assert.equal(db.getOpenIncident('api'), undefined);
  assert.equal(
    db.listIncidents('api')[0]?.resolutionReason,
    'configuration_changed',
  );
  assert.equal(db.listChecks('api').length, 1);
});

test('schema constraints enforce foreign keys, strict timestamps, and one open incident', (t) => {
  const fixture = temporaryStorage(t);
  const db = fixture.open();
  const monitor = db.createMonitor(monitorInput());
  db.commitTransition('api', down(100), confirmedDown(98));
  const inspector = new Database(db.filename);
  fixture.cleanup(() => inspector.close());
  configureDatabase(inspector);
  assert.throws(
    () =>
      inspector.prepare('DELETE FROM monitors WHERE id = ?').run(monitor.id),
    { message: 'FOREIGN KEY constraint failed' },
  );
  assert.throws(
    () =>
      inspector
        .prepare(
          'INSERT INTO incidents (monitor_id, first_failure_at, confirmed_at) VALUES (?, ?, ?)',
        )
        .run(monitor.id, 200, 202),
    { code: 'SQLITE_CONSTRAINT_UNIQUE' },
  );
  assert.throws(
    () =>
      inspector
        .prepare(
          'INSERT INTO checks (monitor_id, checked_at, latency_ms, status) VALUES (?, ?, ?, ?)',
        )
        .run(monitor.id, 'not-an-epoch', 1, 'UP'),
    { code: 'SQLITE_CONSTRAINT_DATATYPE' },
  );
  assert.throws(
    () =>
      inspector
        .prepare(
          'INSERT INTO checks (monitor_id, checked_at, latency_ms, status) VALUES (?, ?, ?, ?)',
        )
        .run(monitor.id, 100, 1, 'CANCELLED'),
    { code: 'SQLITE_CONSTRAINT_CHECK' },
  );
});

test('closing is idempotent, invalidates old methods, and allows an independent reopen', (t) => {
  const fixture = temporaryStorage(t);
  const db = fixture.open();
  db.createMonitor(monitorInput());
  db.close();
  db.close();
  assert.throws(() => db.getMonitor('api'), { code: 'DATABASE_CLOSED' });
  assert.throws(() => db.recordCheck('api', up()), { code: 'DATABASE_CLOSED' });
  assert.equal(existsSync(join(fixture.directory, ENGINE_LOCK_FILE)), false);
  const reopened = fixture.open();
  assert.equal(reopened.getMonitor('api')?.key, 'api');
  assert.ok(reopened.recordCheck('api', up()));
});

test('a second database owner fails before changing an existing schema', (t) => {
  const fixture = temporaryStorage(t);
  const db = fixture.open();
  const lockBefore = readFileSync(
    join(fixture.directory, ENGINE_LOCK_FILE),
    'utf8',
  );
  assert.throws(() => openDatabase(fixture.directory), {
    code: 'DIRECTORY_LOCKED',
  });
  assert.equal(db.schemaVersion, 4);
  assert.equal(
    readFileSync(join(fixture.directory, ENGINE_LOCK_FILE), 'utf8'),
    lockBefore,
  );
});

test('a corrupt database releases ownership after startup failure', (t) => {
  const fixture = temporaryStorage(t);
  writeFileSync(
    join(fixture.directory, DATABASE_FILE),
    'not a SQLite database',
  );
  assert.throws(() => openDatabase(fixture.directory), {
    code: 'DATABASE_ERROR',
  });
  assert.equal(existsSync(join(fixture.directory, ENGINE_LOCK_FILE)), false);
});

test('a newer schema is rejected without retaining the ownership lock', (t) => {
  const fixture = temporaryStorage(t);
  const db = fixture.open();
  db.close();
  const native = new Database(join(fixture.directory, DATABASE_FILE));
  native
    .prepare('UPDATE settings SET value = ? WHERE key = ?')
    .run('99', 'schema_version');
  native.close();
  assert.throws(() => openDatabase(fixture.directory), {
    code: 'SCHEMA_TOO_NEW',
  });
  assert.equal(existsSync(join(fixture.directory, ENGINE_LOCK_FILE)), false);
});

test('incompatible preexisting vacuum settings require explicit offline conversion', (t) => {
  const fixture = temporaryStorage(t);
  const native = new Database(join(fixture.directory, DATABASE_FILE));
  applyMigrations(native);
  native.close();
  assert.throws(() => openDatabase(fixture.directory), {
    code: 'SCHEMA_INVALID',
  });
  assert.equal(existsSync(join(fixture.directory, ENGINE_LOCK_FILE)), false);
});

test('lost ownership blocks database operations and never deletes a replacement lock', (t) => {
  const fixture = temporaryStorage(t);
  const db = fixture.open();
  db.createMonitor(monitorInput());
  const path = join(fixture.directory, ENGINE_LOCK_FILE);
  const replacement = JSON.stringify({ token: 'replacement-owner' });
  writeFileSync(path, replacement);
  assert.throws(() => db.recordCheck('api', up()), { code: 'OWNERSHIP_LOST' });
  assert.throws(() => db.close(), { code: 'OWNERSHIP_LOST' });
  assert.equal(readFileSync(path, 'utf8'), replacement);
});
