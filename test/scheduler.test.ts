// Verifies scheduler bounds and timing without sleeping or accessing the network.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Scheduler } from '../src/core/scheduler.ts';
import { deferred, FakeRuntime, settle } from './fakeRuntime.ts';

test('default concurrency is ten and a full worker pool does not spin timers', async () => {
  const clock = new FakeRuntime();
  const runs: { key: string; done: ReturnType<typeof deferred<void>> }[] = [];
  const active = new Set<string>();
  const scheduler = new Scheduler(
    Array.from({ length: 25 }, (_, index) => ({
      key: `m${index}`,
      intervalMs: 1000,
    })),
    async (key, signal) => {
      assert.ok(!active.has(key));
      active.add(key);
      const done = deferred<void>();
      runs.push({ key, done });
      signal.addEventListener('abort', () => done.resolve(), { once: true });
      await done.promise;
      active.delete(key);
    },
    { runtime: clock, initialSpreadMs: 0, jitter: 0, random: () => 0.5 },
  );
  try {
    scheduler.start();
    await settle();
    assert.equal(runs.length, 10);
    assert.equal(scheduler.inFlightCount, 10);
    assert.equal(clock.timerCount, 0);
    for (const run of runs.slice(0, 10)) run.done.resolve();
    await settle();
    assert.equal(runs.length, 20);
    for (const run of runs.slice(10, 20)) run.done.resolve();
    await settle();
    assert.equal(runs.length, 25);
    assert.ok(scheduler.inFlightCount <= 10);
  } finally {
    scheduler.stopScheduling();
    scheduler.abort();
    await scheduler.waitForIdle();
  }
});

test('overdue work coalesces and a key never overlaps itself', async () => {
  const clock = new FakeRuntime();
  const completions: ReturnType<typeof deferred<void>>[] = [];
  const scheduler = new Scheduler(
    [{ key: 'api', intervalMs: 100 }],
    async (_key, signal) => {
      const done = deferred<void>();
      completions.push(done);
      signal.addEventListener('abort', () => done.resolve(), { once: true });
      await done.promise;
    },
    { runtime: clock, initialSpreadMs: 0, jitter: 0 },
  );
  try {
    scheduler.start();
    await settle();
    clock.jump(10000);
    await clock.advance(0);
    assert.equal(completions.length, 1);
    completions[0]?.resolve();
    await settle();
    assert.equal(completions.length, 2);
    assert.equal(scheduler.inFlightCount, 1);
    completions[1]?.resolve();
    await settle();
    assert.equal(completions.length, 2);
    assert.equal(clock.timerCount, 1);
  } finally {
    scheduler.stopScheduling();
    scheduler.abort();
    await scheduler.waitForIdle();
  }
});

test('stalled event loops do not create a backlog of historical intervals', async () => {
  const clock = new FakeRuntime();
  let calls = 0;
  const scheduler = new Scheduler(
    [{ key: 'api', intervalMs: 100 }],
    async () => {
      calls++;
    },
    { runtime: clock, initialSpreadMs: 0, jitter: 0 },
  );
  scheduler.start();
  await settle();
  clock.jump(100000);
  await clock.advance(0);
  assert.equal(calls, 2);
  assert.equal(scheduler.pendingCount, 1);
  scheduler.stopScheduling();
  await scheduler.waitForIdle();
  assert.equal(clock.timerCount, 0);
});

test('startup spread and interval jitter follow the injected random source', async () => {
  const clock = new FakeRuntime();
  const started: number[] = [];
  const scheduler = new Scheduler(
    [{ key: 'api', intervalMs: 1000 }],
    async () => {
      started.push(clock.monotonic());
    },
    { runtime: clock, initialSpreadMs: 1000, random: () => 0 },
  );
  scheduler.start();
  await settle();
  await clock.advance(899);
  assert.deepEqual(started, [0]);
  await clock.advance(1);
  assert.deepEqual(started, [0, 900]);
  scheduler.stopScheduling();
  await scheduler.waitForIdle();
  const staggered = new Scheduler(
    [{ key: 'api', intervalMs: 1000 }],
    async () => {
      started.push(clock.monotonic());
    },
    { runtime: clock, initialSpreadMs: 1000, random: () => 0.5 },
  );
  staggered.start();
  await clock.advance(499);
  assert.equal(started.length, 2);
  await clock.advance(1);
  assert.equal(started.at(-1), 1400);
  staggered.stopScheduling();
  await staggered.waitForIdle();
});

test('wall-clock changes do not move monotonic due times', async () => {
  const clock = new FakeRuntime();
  let calls = 0;
  const scheduler = new Scheduler(
    [{ key: 'api', intervalMs: 1000 }],
    async () => {
      calls++;
    },
    { runtime: clock, initialSpreadMs: 0, jitter: 0 },
  );
  scheduler.start();
  await settle();
  clock.shiftWall(-3600);
  await clock.advance(1000);
  assert.equal(calls, 2);
  clock.shiftWall(7200);
  await clock.advance(1000);
  assert.equal(calls, 3);
  scheduler.stopScheduling();
  await scheduler.waitForIdle();
});

test('a thousand scheduled monitors share at most one wake timer', async () => {
  const clock = new FakeRuntime();
  let calls = 0;
  const scheduler = new Scheduler(
    Array.from({ length: 1000 }, (_, index) => ({
      key: `m${index}`,
      intervalMs: 1000 + index,
    })),
    async () => {
      calls++;
    },
    { runtime: clock, random: () => 0.5, concurrency: 10 },
  );
  scheduler.start();
  assert.equal(clock.timerCount, 1);
  await clock.advance(500);
  assert.equal(calls, 1000);
  assert.equal(clock.maxTimers, 1);
  scheduler.stopScheduling();
  await scheduler.waitForIdle();
});

test('unexpected task failures stop and abort work without unhandled rejection', async () => {
  const clock = new FakeRuntime();
  let reported = 0;
  const scheduler = new Scheduler(
    [{ key: 'api', intervalMs: 100 }],
    async () => {
      throw new Error('private target');
    },
    {
      runtime: clock,
      initialSpreadMs: 0,
      onFailure: () => {
        reported++;
      },
    },
  );
  scheduler.start();
  await settle();
  await clock.advance(1000);
  assert.equal(reported, 1);
  assert.equal(scheduler.failure?.code, 'PROBE_FAILED');
  assert.ok(!scheduler.failure.message.includes('private target'));
  assert.equal(scheduler.inFlightCount, 0);
  assert.equal(clock.timerCount, 0);
  assert.throws(() => scheduler.start(), { code: 'ENGINE_STATE' });
});

test('invalid limits and duplicate keys fail before starting', () => {
  assert.throws(() => new Scheduler([], async () => {}, { concurrency: 0 }), {
    code: 'INVALID_OPTIONS',
  });
  assert.throws(() => new Scheduler([], async () => {}, { jitter: 1 }), {
    code: 'INVALID_OPTIONS',
  });
  assert.throws(
    () =>
      new Scheduler(
        [
          { key: 'a', intervalMs: 1 },
          { key: 'a', intervalMs: 1 },
        ],
        async () => {},
      ),
    { code: 'INVALID_OPTIONS' },
  );
});
