// Proves flush deadlines, transaction order, bounded retention, and exactly-once callbacks.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type CommittedWrite, WriteBuffer } from '../src/core/writeBuffer.ts';
import { FakeRuntime } from './fakeRuntime.ts';
import {
  confirmedDown,
  down,
  monitorInput,
  temporaryStorage,
  up,
} from './storageHelpers.ts';

test('the first pending sample sets a five-second deadline that later samples cannot postpone', async (t) => {
  const fixture = temporaryStorage(t);
  const storage = fixture.open();
  storage.createMonitor(monitorInput());
  const clock = new FakeRuntime();
  const events: CommittedWrite[] = [];
  const buffer = new WriteBuffer(storage, {
    runtime: clock,
    onCommitted: (writes) => events.push(...writes),
  });
  fixture.cleanup(() => buffer.close());
  buffer.enqueue('api', up(100));
  await clock.advance(4000);
  buffer.enqueue('api', up(104));
  assert.equal(storage.listChecks('api').length, 0);
  assert.equal(events.length, 0);
  assert.equal(clock.timerCount, 1);
  await clock.advance(1000);
  assert.equal(storage.listChecks('api').length, 2);
  assert.equal(events.length, 2);
  assert.equal(buffer.pendingCount, 0);
  assert.equal(clock.timerCount, 0);
});

test('the size threshold commits one batch and repeated flushes never duplicate samples', (t) => {
  const fixture = temporaryStorage(t);
  const storage = fixture.open();
  storage.createMonitor(monitorInput());
  const buffer = new WriteBuffer(storage, { flushSize: 2 });
  fixture.cleanup(() => buffer.close());
  buffer.enqueue('api', up(100));
  buffer.enqueue('api', up(101));
  assert.equal(storage.listChecks('api').length, 2);
  buffer.flush();
  buffer.flush();
  assert.equal(storage.listChecks('api').length, 2);
});

test('critical transitions flush older samples first and persist their trigger exactly once', (t) => {
  const fixture = temporaryStorage(t);
  const storage = fixture.open();
  storage.createMonitor(monitorInput());
  const writes: CommittedWrite[] = [];
  const buffer = new WriteBuffer(storage, {
    onCommitted: (committed) => {
      for (const write of committed) {
        assert.ok(
          storage
            .listChecks('api')
            .some(
              (check) =>
                check.id ===
                (write.kind === 'check' ? write.checkId : write.commit.checkId),
            ),
        );
        writes.push(write);
      }
    },
  });
  fixture.cleanup(() => buffer.close());
  buffer.enqueue('api', down(100));
  buffer.enqueue('api', down(101));
  buffer.enqueue('api', down(102), {
    previousHealth: 'UNKNOWN',
    state: confirmedDown(100),
  });
  assert.deepEqual(
    writes.map((write) => write.kind),
    ['check', 'check', 'transition'],
  );
  assert.deepEqual(
    storage.listChecks('api').map((check) => check.result.checkedAt),
    [102, 101, 100],
  );
  assert.equal(storage.getOpenIncident('api')?.confirmedAt, 102);
  buffer.close();
  assert.equal(storage.listChecks('api').length, 3);
});

test('failed batches stay bounded and retained until an explicit final flush succeeds', (t) => {
  const fixture = temporaryStorage(t);
  const storage = fixture.open();
  storage.createMonitor(monitorInput());
  let failing = true;
  let failures = 0;
  const buffer = new WriteBuffer(
    {
      appendChecks(entries) {
        if (failing) throw new Error('disk unavailable');
        return storage.appendChecks(entries);
      },
      commitTransition: storage.commitTransition.bind(storage),
    },
    {
      flushSize: 2,
      maxPending: 2,
      onFailure: () => {
        failures++;
      },
    },
  );
  fixture.cleanup(() => buffer.close());
  buffer.enqueue('api', up(100));
  assert.throws(() => buffer.enqueue('api', up(101)), {
    code: 'STORAGE_FAILED',
  });
  for (let index = 0; index < 100; index++)
    assert.throws(() => buffer.enqueue('api', up(102)), {
      code: 'STORAGE_FAILED',
    });
  assert.equal(buffer.pendingCount, 2);
  assert.equal(failures, 1);
  assert.deepEqual(storage.listChecks('api'), []);
  failing = false;
  buffer.close();
  assert.equal(storage.listChecks('api').length, 2);
  assert.equal(buffer.failure?.code, 'STORAGE_FAILED');
});

test('a failed critical write retains only the uncommitted trigger for final retry', (t) => {
  const fixture = temporaryStorage(t);
  const storage = fixture.open();
  storage.createMonitor(monitorInput());
  let failing = true;
  const events: CommittedWrite[] = [];
  const buffer = new WriteBuffer(
    {
      appendChecks: storage.appendChecks.bind(storage),
      commitTransition(key, result, state) {
        if (failing) throw new Error('critical transaction unavailable');
        return storage.commitTransition(key, result, state);
      },
    },
    { onCommitted: (writes) => events.push(...writes) },
  );
  fixture.cleanup(() => buffer.close());
  buffer.enqueue('api', down(100));
  buffer.enqueue('api', down(101));
  assert.throws(
    () =>
      buffer.enqueue('api', down(102), {
        previousHealth: 'UNKNOWN',
        state: confirmedDown(100),
      }),
    { code: 'STORAGE_FAILED' },
  );
  assert.equal(buffer.pendingCount, 1);
  assert.equal(storage.listChecks('api').length, 2);
  assert.equal(storage.getState('api')?.health, 'UNKNOWN');
  assert.equal(events.length, 2);
  failing = false;
  buffer.close();
  assert.equal(storage.listChecks('api').length, 3);
  assert.equal(events.length, 3);
  assert.equal(
    new Set(
      events.map((write) =>
        write.kind === 'check' ? write.checkId : write.commit.checkId,
      ),
    ).size,
    3,
  );
});

test('timer failures notify the owner and never throw from the timer callback', async (t) => {
  const fixture = temporaryStorage(t);
  const storage = fixture.open();
  storage.createMonitor(monitorInput());
  const clock = new FakeRuntime();
  let failures = 0;
  const buffer = new WriteBuffer(
    {
      appendChecks() {
        throw new Error('disk unavailable');
      },
      commitTransition: storage.commitTransition.bind(storage),
    },
    {
      runtime: clock,
      onFailure: () => {
        failures++;
      },
    },
  );
  fixture.cleanup(() => buffer.close());
  buffer.enqueue('api', up(100));
  await clock.advance(5000);
  assert.equal(failures, 1);
  assert.equal(clock.timerCount, 0);
  assert.equal(buffer.pendingCount, 1);
  assert.throws(() => buffer.close(), { code: 'STORAGE_FAILED' });
  buffer.close();
});

test('cancelled samples need no timer and queued results cannot be mutated by their producer', (t) => {
  const fixture = temporaryStorage(t);
  const storage = fixture.open();
  storage.createMonitor(monitorInput());
  const clock = new FakeRuntime();
  const buffer = new WriteBuffer(storage, { runtime: clock });
  fixture.cleanup(() => buffer.close());
  buffer.enqueue('absent', {
    status: 'CANCELLED',
    checkedAt: 100,
    latencyMs: 0,
  });
  assert.equal(buffer.pendingCount, 0);
  assert.equal(clock.timerCount, 0);
  const result = up(101);
  buffer.enqueue('api', result);
  result.checkedAt = 999;
  buffer.close();
  assert.equal(storage.listChecks('api')[0]?.result.checkedAt, 101);
  assert.throws(() => buffer.enqueue('api', up(102)), {
    code: 'BUFFER_CLOSED',
  });
});

test('invalid capacity settings fail before any sample is accepted', (t) => {
  const storage = temporaryStorage(t).open();
  assert.throws(() => new WriteBuffer(storage, { flushSize: 1001 }), {
    code: 'INVALID_OPTIONS',
  });
  assert.throws(
    () => new WriteBuffer(storage, { flushSize: 2, maxPending: 1 }),
    { code: 'INVALID_OPTIONS' },
  );
  assert.throws(() => new WriteBuffer(storage, { flushIntervalMs: 5001 }), {
    code: 'INVALID_OPTIONS',
  });
});
