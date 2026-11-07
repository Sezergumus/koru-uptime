// Verifies the real storage pipeline, committed events, failure isolation, and shutdown.
import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  bindProcessSignals,
  createEngine,
  MonitoringEngine,
} from '../src/core/engine.ts';
import { ENGINE_LOCK_FILE } from '../src/core/engineLock.ts';
import { bucketStart, HOUR } from '../src/core/rollupMath.ts';
import type { ProbeResult } from '../src/shared/types.ts';
import { engineFixture, fastMonitor } from './engineHelpers.ts';
import { deferred, settle } from './fakeRuntime.ts';
import { httpFixture } from './helpers.ts';
import { confirmedDown, down, temporaryStorage, up } from './storageHelpers.ts';

test('maintenance cannot seal an hour while a probe with a timestamp in that hour is still in flight', async (t) => {
  const response = deferred<ProbeResult>();
  let calls = 0;
  const fixture = engineFixture(t, {
    maintenance: { intervalMs: 25, maxRows: 2 },
    probe: async () =>
      calls++ === 0
        ? response.promise
        : {
            status: 'CANCELLED',
            checkedAt: fixture.clock.wallTime(),
            latencyMs: 0,
          },
  });
  const { db, clock, engine } = fixture;
  const launch = bucketStart(clock.wallTime()) + HOUR - 1;
  clock.shiftWall(launch - clock.wallTime());
  db.createMonitor({ ...fastMonitor(), recoveryThreshold: 1 });
  engine.start();
  await clock.advance(2000);
  assert.equal(engine.inFlightCount, 1);
  assert.equal(db.listRollups('api', 'hourly').length, 0);
  response.resolve(up(launch));
  await settle();
  await clock.advance(1000);
  assert.equal(engine.failure, undefined);
  assert.equal(db.listRollups('api', 'hourly')[0]?.counts.UP, 1);
  await engine.shutdown();
  assert.equal(clock.timerCount, 0);
});

test('maintenance respects the ordinary write deadline and does not seal past a pending buffered result', async (t) => {
  let calls = 0;
  const fixture = engineFixture(t, {
    maintenance: { intervalMs: 25, maxRows: 2 },
    probe: async () =>
      calls++ === 0
        ? up(fixture.clock.wallTime())
        : {
            status: 'CANCELLED',
            checkedAt: fixture.clock.wallTime(),
            latencyMs: 0,
          },
  });
  const { db, clock, engine } = fixture;
  clock.shiftWall(bucketStart(clock.wallTime()) + HOUR - 1 - clock.wallTime());
  db.createMonitor({ ...fastMonitor(), recoveryThreshold: 100 });
  engine.start();
  await clock.advance(2000);
  assert.equal(engine.pendingCount, 1);
  assert.equal(db.listChecks('api').length, 0);
  assert.equal(db.listRollups('api', 'hourly').length, 0);
  await clock.advance(4000);
  assert.equal(engine.failure, undefined);
  assert.equal(engine.pendingCount, 0);
  assert.equal(db.listRollups('api', 'hourly')[0]?.counts.UP, 1);
});

test('maintenance failures stop scheduling and release all timers and storage through normal shutdown', async (t) => {
  const fixture = engineFixture(
    t,
    { maintenance: { intervalMs: 25 } },
    {
      runMaintenance() {
        throw new Error('maintenance storage failure');
      },
    },
  );
  fixture.db.createMonitor(fastMonitor());
  fixture.engine.start();
  await fixture.clock.advance(25);
  await assert.rejects(fixture.engine.shutdown(), { code: 'STORAGE_FAILED' });
  assert.equal(fixture.clock.timerCount, 0);
  assert.equal(existsSync(join(fixture.directory, ENGINE_LOCK_FILE)), false);
});

test('confirmed outages and recoveries persist once and publish only after commit', async (t) => {
  const sequence = ['DOWN', 'DOWN', 'DOWN', 'UP', 'UP'] as const;
  let count = 0;
  const fixture = engineFixture(t, {
    probe: async () =>
      sequence[count++] === 'DOWN'
        ? down(fixture.clock.wallTime())
        : up(fixture.clock.wallTime()),
  });
  const { db, clock, engine } = fixture;
  db.createMonitor(fastMonitor());
  const checks: number[] = [];
  const health: string[] = [];
  const incidents: string[] = [];
  engine.on('check', (event) => {
    assert.ok(
      db.listChecks(event.key).some((check) => check.id === event.checkId),
    );
    checks.push(event.checkId);
    assert.ok(!JSON.stringify(event).includes('127.0.0.1'));
  });
  engine.on('stateChange', (event) => {
    assert.deepEqual(db.getState(event.key), event.state);
    health.push(event.state.health);
  });
  engine.on('incidentOpened', () => incidents.push('opened'));
  engine.on('incidentResolved', () => incidents.push('resolved'));
  engine.start();
  await clock.advance(4000);
  assert.equal(count, 5);
  assert.deepEqual(health, ['DOWN', 'UP']);
  assert.deepEqual(incidents, ['opened', 'resolved']);
  assert.equal(checks.length, 5);
  assert.equal(new Set(checks).size, 5);
  assert.equal(db.listChecks('api').length, 5);
  assert.equal(db.listIncidents('api').length, 1);
  assert.equal(db.getOpenIncident('api'), undefined);
  assert.equal(engine.failure, undefined);
});

test('cancelled probes do not reset or advance pending failure confirmation', async (t) => {
  let count = 0;
  const fixture = engineFixture(t, {
    probe: async () => {
      const at = fixture.clock.wallTime();
      return count++ === 1
        ? { status: 'CANCELLED', checkedAt: at, latencyMs: 0 }
        : down(at);
    },
  });
  const { db, clock, engine } = fixture;
  db.createMonitor(fastMonitor());
  const first = clock.wallTime();
  engine.start();
  await clock.advance(3000);
  assert.equal(db.getState('api')?.health, 'DOWN');
  assert.equal(db.getOpenIncident('api')?.firstFailureAt, first);
  assert.equal(db.listChecks('api').length, 3);
});

test('restart reconciliation does not publish a duplicate incident opening', async (t) => {
  const fixture = engineFixture(t, {
    probe: async () => down(fixture.clock.wallTime()),
  });
  const { db, clock, engine } = fixture;
  db.createMonitor(fastMonitor());
  const at = clock.wallTime();
  db.commitTransition('api', down(at), confirmedDown(at));
  const original = db.getOpenIncident('api');
  let opened = 0;
  engine.on('incidentOpened', () => {
    opened++;
  });
  engine.start();
  assert.equal(db.getState('api')?.health, 'UNKNOWN');
  await clock.advance(2000);
  assert.deepEqual(db.getOpenIncident('api'), original);
  assert.equal(db.listIncidents('api').length, 1);
  assert.equal(opened, 0);
});

test('inactive monitors are excluded from the engine schedule', async (t) => {
  let calls = 0;
  const fixture = engineFixture(t, {
    probe: async () => {
      calls++;
      return up(fixture.clock.wallTime());
    },
  });
  const { db, clock, engine } = fixture;
  for (const [key, mode] of [
    ['paused', 'PAUSED'],
    ['maintenance', 'MAINTENANCE'],
    ['archived', 'ARCHIVED'],
  ] as const) {
    db.createMonitor(fastMonitor(key));
    db.setMonitorMode(key, mode);
  }
  db.createMonitor(fastMonitor('active'));
  engine.start();
  await clock.advance(0);
  assert.equal(calls, 1);
  assert.equal(engine.inFlightCount, 0);
});

test('graceful shutdown shares one promise and saves work completed inside the grace period', async (t) => {
  const response = deferred<ProbeResult>();
  const fixture = engineFixture(t, { probe: () => response.promise });
  const { db, clock, engine } = fixture;
  db.createMonitor(fastMonitor());
  engine.start();
  await settle();
  const stopped = engine.shutdown();
  assert.equal(engine.shutdown(), stopped);
  await clock.advance(4999);
  assert.equal(engine.status, 'stopping');
  response.resolve(up(clock.wallTime()));
  await settle();
  await stopped;
  assert.equal(engine.status, 'stopped');
  assert.equal(clock.timerCount, 0);
  const reopened = fixture.open();
  assert.equal(reopened.listChecks('api').length, 1);
});

test('shutdown aborts at its deadline and late probe completions cannot touch closed storage', async (t) => {
  const response = deferred<ProbeResult>();
  let probeSignal: AbortSignal | undefined;
  const fixture = engineFixture(t, {
    probe: (_monitor, signal) => {
      probeSignal = signal;
      return response.promise;
    },
  });
  const { db, clock, engine } = fixture;
  db.createMonitor(fastMonitor());
  let checks = 0;
  engine.on('check', () => {
    checks++;
  });
  engine.start();
  await settle();
  const stopped = engine.shutdown();
  await clock.advance(5000);
  await stopped;
  assert.equal(probeSignal?.aborted, true);
  assert.equal(engine.inFlightCount, 0);
  assert.equal(clock.timerCount, 0);
  const reopened = fixture.open();
  response.resolve(down(clock.wallTime()));
  await settle();
  assert.equal(checks, 0);
  assert.deepEqual(reopened.listChecks('api'), []);
  assert.deepEqual(reopened.listIncidents('api'), []);
});

test('SIGINT and SIGTERM stop one lifecycle and detach their handlers', async (t) => {
  const fixture = engineFixture(t);
  const source = new EventEmitter();
  const detach = bindProcessSignals(fixture.engine, source);
  fixture.cleanup(detach);
  fixture.engine.start();
  source.emit('SIGINT');
  source.emit('SIGTERM');
  source.emit('SIGINT');
  await fixture.clock.advance(0);
  await fixture.engine.shutdown();
  assert.equal(fixture.engine.status, 'stopped');
  assert.equal(source.listenerCount('SIGINT'), 0);
  assert.equal(source.listenerCount('SIGTERM'), 0);
});

test('a failed ordinary flush stops new probes, retains uncommitted samples, and rejects shutdown', async (t) => {
  let calls = 0;
  const fixture = engineFixture(
    t,
    {
      buffer: { flushSize: 2 },
      probe: async () => {
        calls++;
        return up(fixture.clock.wallTime());
      },
    },
    {
      appendChecks() {
        throw new Error('disk unavailable');
      },
    },
  );
  const { db, clock, engine } = fixture;
  db.createMonitor({ ...fastMonitor(), recoveryThreshold: 100 });
  let failures = 0;
  let committed = 0;
  engine.on('failure', () => {
    failures++;
  });
  engine.on('check', () => {
    committed++;
  });
  engine.start();
  await clock.advance(1000);
  await assert.rejects(engine.shutdown(), { code: 'STORAGE_FAILED' });
  const before = calls;
  await clock.advance(10000);
  assert.equal(calls, before);
  assert.equal(calls, 2);
  assert.equal(failures, 1);
  assert.equal(committed, 0);
  assert.equal(engine.pendingCount, 2);
  assert.equal(existsSync(join(fixture.directory, ENGINE_LOCK_FILE)), false);
});

test('a failed transition publishes no state/incident event and never duplicates older saved samples', async (t) => {
  const fixture = engineFixture(
    t,
    { probe: async () => down(fixture.clock.wallTime()) },
    {
      commitTransition() {
        throw new Error('transition unavailable');
      },
    },
  );
  const { db, clock, engine } = fixture;
  db.createMonitor(fastMonitor());
  const checks: number[] = [];
  let transitions = 0;
  engine.on('check', (event) => checks.push(event.checkId));
  engine.on('stateChange', () => {
    transitions++;
  });
  engine.start();
  await clock.advance(2000);
  await assert.rejects(engine.shutdown(), { code: 'STORAGE_FAILED' });
  const reopened = fixture.open();
  assert.equal(reopened.listChecks('api').length, 2);
  assert.equal(new Set(checks).size, 2);
  assert.equal(transitions, 0);
  assert.equal(reopened.getState('api')?.health, 'UNKNOWN');
  assert.equal(reopened.getOpenIncident('api'), undefined);
  assert.equal(engine.pendingCount, 1);
});

test('lost ownership during a probe prevents its result from being saved', async (t) => {
  const response = deferred<ProbeResult>();
  const fixture = engineFixture(t, { probe: () => response.promise });
  const { db, clock, engine } = fixture;
  db.createMonitor(fastMonitor());
  engine.start();
  await settle();
  const path = join(fixture.directory, ENGINE_LOCK_FILE);
  const replacement = JSON.stringify({ token: 'replacement-owner' });
  writeFileSync(path, replacement);
  response.resolve(down(clock.wallTime()));
  await settle();
  await assert.rejects(engine.shutdown(), { code: 'STORAGE_FAILED' });
  assert.equal(readFileSync(path, 'utf8'), replacement);
  assert.equal(engine.pendingCount, 0);
  assert.equal(engine.status, 'stopped');
});

test('listener exceptions and rejected promises cannot fail or replay committed transactions', async (t) => {
  const fixture = engineFixture(t, {
    probe: async () => up(fixture.clock.wallTime()),
  });
  const { db, clock, engine } = fixture;
  db.createMonitor({ ...fastMonitor(), recoveryThreshold: 1 });
  let onceCount = 0;
  let goodCount = 0;
  let listenerErrors = 0;
  engine.once('check', () => {
    onceCount++;
  });
  engine.on('check', () => {
    throw new Error('private subscriber detail');
  });
  engine.on('check', async () => {
    throw new Error('private rejection');
  });
  engine.on('check', () => {
    goodCount++;
  });
  engine.on('listenerError', () => {
    listenerErrors++;
  });
  engine.start();
  await clock.advance(1000);
  engine.flush();
  await settle();
  assert.equal(onceCount, 1);
  assert.equal(goodCount, 2);
  assert.equal(listenerErrors, 4);
  assert.equal(db.listChecks('api').length, 2);
  assert.equal(engine.failure, undefined);
});

test('a backwards wall-clock jump cannot produce negative incident duration or stall scheduling', async (t) => {
  let count = 0;
  const fixture = engineFixture(t, {
    probe: async () =>
      count++ === 0
        ? down(fixture.clock.wallTime())
        : up(fixture.clock.wallTime()),
  });
  const { db, clock, engine } = fixture;
  db.createMonitor({
    ...fastMonitor(),
    failureThreshold: 1,
    recoveryThreshold: 1,
  });
  engine.start();
  await clock.advance(0);
  clock.shiftWall(-3600);
  await clock.advance(1000);
  const incident = db.listIncidents('api')[0];
  assert.ok(
    incident?.resolvedAt !== null && incident?.resolvedAt !== undefined,
  );
  assert.ok(incident.resolvedAt >= incident.confirmedAt);
  assert.equal(count, 2);
  assert.equal(db.getState('api')?.health, 'UP');
  assert.equal(engine.failure, undefined);
});

test('configuration edits during a probe fail safely instead of recording an old target result', async (t) => {
  const response = deferred<ProbeResult>();
  const fixture = engineFixture(t, { probe: () => response.promise });
  const { db, clock, engine } = fixture;
  db.createMonitor(fastMonitor());
  engine.start();
  await settle();
  db.setMonitorMode('api', 'PAUSED');
  response.resolve(up(clock.wallTime()));
  await settle();
  await assert.rejects(engine.shutdown(), { code: 'CONFIGURATION_CHANGED' });
  const reopened = fixture.open();
  assert.deepEqual(reopened.listChecks('api'), []);
  assert.equal(reopened.getMonitor('api')?.mode, 'PAUSED');
});

test('the engine integrates the real HTTP probe and flushes before releasing storage', async (t) => {
  const { url } = await httpFixture(t, (_request, response) =>
    response.end('ready'),
  );
  const fixture = temporaryStorage(t);
  const db = fixture.open();
  db.createMonitor({
    ...fastMonitor(),
    recoveryThreshold: 1,
    config: { type: 'HTTP', url, contains: 'ready', timeoutMs: 1000 },
    intervalSeconds: 2,
  });
  const engine = new MonitoringEngine(db, {
    initialSpreadMs: 0,
    shutdownGraceMs: 0,
  });
  fixture.cleanup(() => engine.shutdown());
  const checked = once(engine, 'check');
  engine.start();
  await checked;
  await engine.shutdown();
  const reopened = fixture.open();
  assert.equal(reopened.listChecks('api').length, 1);
  assert.equal(reopened.getState('api')?.health, 'UP');
});

test('a hanging real HTTP request is cancelled at shutdown without opening an incident', async (t) => {
  const { url, server } = await httpFixture(t, () => undefined);
  const fixture = temporaryStorage(t);
  const db = fixture.open();
  db.createMonitor({
    ...fastMonitor(),
    failureThreshold: 1,
    config: { type: 'HTTP', url, timeoutMs: 1000 },
    intervalSeconds: 2,
  });
  const engine = new MonitoringEngine(db, {
    initialSpreadMs: 0,
    shutdownGraceMs: 0,
  });
  fixture.cleanup(() => engine.shutdown());
  const received = once(server, 'request');
  engine.start();
  await received;
  await engine.shutdown();
  const reopened = fixture.open();
  assert.deepEqual(reopened.listChecks('api'), []);
  assert.deepEqual(reopened.listIncidents('api'), []);
});

test('factory validation failures close storage and release ownership', (t) => {
  const fixture = temporaryStorage(t);
  assert.throws(
    () => createEngine(fixture.directory, { shutdownGraceMs: 5001 }),
    { code: 'INVALID_OPTIONS' },
  );
  assert.equal(existsSync(join(fixture.directory, ENGINE_LOCK_FILE)), false);
  assert.ok(fixture.open());
});
