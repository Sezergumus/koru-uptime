// Exercises emitted JavaScript to detect source-extension and packaging regressions.
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { test } from 'node:test';
import { fastMonitor } from './engineHelpers.ts';
import { FakeRuntime } from './fakeRuntime.ts';
import { cli, httpFixture } from './helpers.ts';
import {
  confirmedUp,
  monitorInput,
  nodeScript,
  temporaryStorage,
  up,
} from './storageHelpers.ts';

test('compiled one-shot checking forbids SQLite loading and creates no storage files', async (t) => {
  const fixture = temporaryStorage(t);
  const { url } = await httpFixture(t, (_request, response) =>
    response.end('ready'),
  );
  const entry = new URL('../dist/cli/index.js', import.meta.url).href;
  const result = await nodeScript(
    `
    import { registerHooks } from 'node:module';
    registerHooks({ resolve(specifier, context, nextResolve) {
      if (specifier.includes('better-sqlite3')) throw new Error('One-shot checking must not load SQLite.');
      return nextResolve(specifier, context);
    }});
    process.argv = [process.execPath, ${JSON.stringify(entry)}, 'check', process.argv[1], '--json'];
    await import(${JSON.stringify(entry)});
  `,
    [url],
    { cwd: fixture.directory },
  );
  assert.equal(JSON.parse(result.stdout).status, 'UP');
  assert.equal(result.stderr, '');
  assert.deepEqual(readdirSync(fixture.directory), []);
});

test('compiled roll-ups preserve confirmed coverage and exact/merged p95 across reopen', async (t) => {
  const fixture = temporaryStorage(t);
  const base = 86400 * 20000;
  t.mock.method(Date, 'now', () => base * 1000);
  const entry = new URL('../dist/core/db.js', import.meta.url);
  const storage = (await import(
    entry.href
  )) as typeof import('../src/core/db.ts');
  const db = storage.openDatabase(fixture.directory);
  fixture.cleanup(() => db.close());
  db.createMonitor(monitorInput());
  db.commitTransition('api', up(base), confirmedUp);
  db.finishObservation(base + 20);
  for (
    let index = 0;
    index < 600 && !db.listRollups('api', 'daily').length;
    index++
  )
    db.runMaintenance({ at: base + 86400, maxRows: 4 });
  const daily = db.listRollups('api', 'daily')[0];
  assert.equal(daily?.p95, 2);
  assert.equal(daily?.p95Approximate, true);
  assert.equal(daily?.seconds.UP, 20);
  assert.equal(daily?.seconds.UNOBSERVED, 86400 - 20);
  assert.equal(db.listRollups('api', 'hourly')[0]?.p95, 1.25);
  db.close();
  const reopened = storage.openDatabase(fixture.directory);
  fixture.cleanup(() => reopened.close());
  assert.deepEqual(reopened.listRollups('api', 'daily'), [daily]);
});

test('compiled CLI prints help and reads its package version', async () => {
  assert.equal((await cli(['--help'], true)).code, 0);
  const result = await cli(['--version'], true);
  assert.equal(result.code, 0);
  assert.equal(result.stdout.trim(), '0.1.0');
});

test('compiled CLI executes HTTP and reports assertion failures', async (t) => {
  const { url } = await httpFixture(t, (_request, response) =>
    response.end('ready'),
  );
  const success = await cli(['check', url, '--json'], true);
  assert.equal(success.code, 0, success.stderr);
  assert.equal(JSON.parse(success.stdout).status, 'UP');
  const failure = await cli(
    ['check', url, '--contains', 'missing', '--json'],
    true,
  );
  assert.equal(failure.code, 1);
  assert.equal(JSON.parse(failure.stdout).errorCode, 'BODY_MISMATCH');
});

test('compiled storage applies migrations and preserves records across a reopen', async (t) => {
  const fixture = temporaryStorage(t);
  const entry = new URL('../dist/core/db.js', import.meta.url);
  const storage = (await import(
    entry.href
  )) as typeof import('../src/core/db.ts');
  const first = storage.openDatabase(fixture.directory);
  fixture.cleanup(() => first.close());
  const monitor = first.createMonitor(monitorInput());
  first.recordCheck('api', up());
  first.close();
  const second = storage.openDatabase(fixture.directory);
  fixture.cleanup(() => second.close());
  assert.equal(second.schemaVersion, 2);
  assert.deepEqual(second.getMonitor('api'), monitor);
  assert.equal(second.listChecks('api')[0]?.result.status, 'UP');
});

test('compiled engine runs confirmed checks and releases storage on shutdown', async (t) => {
  const fixture = temporaryStorage(t);
  const seed = fixture.open();
  seed.createMonitor({ ...fastMonitor(), recoveryThreshold: 1 });
  seed.close();
  const entry = new URL('../dist/core/engine.js', import.meta.url);
  const module = (await import(
    entry.href
  )) as typeof import('../src/core/engine.ts');
  const clock = new FakeRuntime();
  const engine = module.createEngine(fixture.directory, {
    runtime: clock,
    initialSpreadMs: 0,
    jitter: 0,
    probe: async () => up(clock.wallTime()),
  });
  fixture.cleanup(async () => {
    const stopped = engine.shutdown();
    await clock.advance(5000);
    await stopped;
  });
  let checks = 0;
  engine.on('check', () => {
    checks++;
  });
  engine.start();
  await clock.advance(0);
  await engine.shutdown();
  assert.equal(checks, 1);
  assert.equal(engine.status, 'stopped');
  assert.equal(clock.timerCount, 0);
  const reopened = fixture.open();
  assert.equal(reopened.listChecks('api').length, 1);
  assert.equal(reopened.getState('api')?.health, 'UP');
});
