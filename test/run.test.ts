// Exercises koru run in-process with injected signals, real SQLite, and loopback targets.
import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { type AddressInfo, createServer } from 'node:net';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { engineOptions, runContinuous } from '../src/cli/run.ts';
import { openDatabase } from '../src/core/db.ts';
import { tcpFixture } from './helpers.ts';
import { temporaryStorage } from './storageHelpers.ts';

// Reserves then releases a loopback port so connections to it are refused.
async function unusedPort(): Promise<number> {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

function yamlFor(port: number, name = 'Sensitive Name') {
  return `version: 1
retention:
  raw_hours: 12
monitors:
  - key: loopback
    name: ${name}
    type: TCP
    host: 127.0.0.1
    port: ${port}
    interval_seconds: 1
    timeout_ms: 500
`;
}

function session(t: TestContext, text: string) {
  const fixture = temporaryStorage(t);
  const config = join(fixture.directory, 'koru.yml');
  writeFileSync(config, text);
  const data = join(fixture.directory, 'data');
  return { fixture, config, data };
}

function start(config: string, data: string, extra: string[] = ['--json']) {
  const out: string[] = [];
  const err: string[] = [];
  const signals = new EventEmitter();
  const result = runContinuous(
    ['--config', config, '--data-dir', data, ...extra],
    {
      stdout: { write: (chunk) => out.push(chunk) },
      stderr: { write: (chunk) => err.push(chunk) },
      signals,
      interactive: false,
      engine: { initialSpreadMs: 0, jitter: 0 },
    },
  );
  return {
    out,
    err,
    result,
    stop: (signal: 'SIGINT' | 'SIGTERM' = 'SIGTERM') => signals.emit(signal),
    async until(predicate: (lines: string[]) => boolean) {
      for (let attempt = 0; attempt < 250; attempt++) {
        if (predicate(out)) return;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      assert.fail(
        `Condition not reached. Output: ${out.join('')}${err.join('')}`,
      );
    },
  };
}

const events = (lines: string[]) =>
  lines.map((line) => JSON.parse(line) as Record<string, unknown>);
const sawCheck = (lines: string[]) =>
  lines.some((line) => line.includes('"check"'));
const sawStart = (lines: string[]) =>
  lines.some((line) => line.includes('"started"'));

test('run persists history, prints sanitized events, and stops cleanly on a signal', async (t) => {
  const target = await tcpFixture(t);
  const { fixture, config, data } = session(t, yamlFor(target.port));
  const run = start(config, data);
  await run.until(sawCheck);
  run.stop();
  assert.equal(await run.result, 0);
  const parsed = events(run.out);
  assert.equal(parsed[0]?.event, 'started');
  assert.equal(parsed[0]?.created, 1);
  const check = parsed.find((event) => event.event === 'check');
  assert.equal(check?.key, 'loopback');
  assert.equal(check?.status, 'UP');
  assert.equal(parsed.at(-1)?.event, 'stopped');
  const text = run.out.join('') + run.err.join('');
  for (const forbidden of [
    '127.0.0.1',
    String(target.port),
    'Sensitive Name',
    fixture.directory,
  ]) {
    assert.ok(!text.includes(forbidden), `output leaked ${forbidden}`);
  }
  assert.equal(run.err.length, 0);
  assert.ok(!existsSync(join(data, 'engine.lock')));
  const db = openDatabase(data);
  fixture.cleanup(() => db.close());
  assert.ok(db.listChecks('loopback').length >= 1);
  assert.equal(db.getMonitor('loopback')?.source, 'yaml');
});

test('a rerun is an idempotent sync that keeps history', async (t) => {
  const target = await tcpFixture(t);
  const { fixture, config, data } = session(t, yamlFor(target.port));
  const first = start(config, data);
  await first.until(sawCheck);
  first.stop();
  assert.equal(await first.result, 0);
  const before = openDatabase(data);
  const count = before.listChecks('loopback').length;
  before.close();
  const second = start(config, data);
  await second.until(sawStart);
  second.stop();
  assert.equal(await second.result, 0);
  const started = events(second.out)[0];
  assert.deepEqual(
    [started?.created, started?.updated, started?.archived],
    [0, 0, 0],
  );
  const after = openDatabase(data);
  fixture.cleanup(() => after.close());
  assert.ok(after.listChecks('loopback').length >= count);
});

test('an invalid file exits 2 before the data directory is created', async (t) => {
  const { config, data } = session(t, 'version: 2\nmonitors: []\n');
  const run = start(config, data);
  assert.equal(await run.result, 2);
  assert.match(run.err.join('') + run.out.join(''), /version/);
  assert.equal(existsSync(data), false);
});

test('a second run against an owned directory fails without disturbing the first', async (t) => {
  const target = await tcpFixture(t);
  const { config, data } = session(t, yamlFor(target.port));
  const first = start(config, data);
  await first.until(sawStart);
  const second = start(config, data);
  assert.equal(await second.result, 1);
  assert.match(second.err.join(''), /locked/);
  first.stop('SIGINT');
  assert.equal(await first.result, 0);
});

test('a UI key collision exits 2, changes nothing, and releases ownership', async (t) => {
  const target = await tcpFixture(t);
  const { config, data } = session(t, yamlFor(target.port));
  const db = openDatabase(data);
  db.createMonitor({
    key: 'loopback',
    name: 'Manual',
    source: 'ui',
    config: { type: 'TCP', host: '127.0.0.1', port: 1, timeoutMs: 100 },
  });
  db.close();
  const run = start(config, data);
  assert.equal(await run.result, 2);
  assert.match(run.err.join(''), /UI-created/);
  assert.equal(run.out.length, 0);
  assert.ok(!readdirSync(data).includes('engine.lock'));
  const reopened = openDatabase(data);
  try {
    assert.equal(reopened.getMonitor('loopback')?.name, 'Manual');
    assert.equal(reopened.getMonitor('loopback')?.source, 'ui');
  } finally {
    reopened.close();
  }
});

test('configured retention overrides programmatic maintenance defaults', () => {
  const retention = { rawHours: 3, hourlyDays: 4, dailyDays: 5 };
  assert.deepEqual(
    engineOptions(
      { maintenance: { intervalMs: 50, retention: { rawHours: 1 } } },
      retention,
    ).maintenance,
    { intervalMs: 50, retention },
  );
  assert.deepEqual(engineOptions({}, retention).maintenance, { retention });
  assert.equal(
    engineOptions({ maintenance: false }, retention).maintenance,
    false,
  );
});

test('pretty output is used on an interactive terminal without --json', async (t) => {
  const target = await tcpFixture(t);
  const { config, data } = session(t, yamlFor(target.port));
  const out: string[] = [];
  const signals = new EventEmitter();
  const result = runContinuous(['--config', config, '--data-dir', data], {
    stdout: { write: (chunk) => out.push(chunk) },
    stderr: { write: () => undefined },
    signals,
    interactive: true,
    environment: {},
    engine: { initialSpreadMs: 0, jitter: 0 },
  });
  for (let attempt = 0; attempt < 100 && out.length === 0; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  signals.emit('SIGTERM');
  assert.equal(await result, 0);
  assert.match(out[0] ?? '', /^\d{4}-\d{2}-\d{2}T[\d:.]+Z started /);
  assert.throws(() => JSON.parse(out[0] ?? ''));
});

test('a multi-monitor run reports UP, a confirmed DOWN incident, and persists both', async (t) => {
  const up = await tcpFixture(t);
  const closedPort = await unusedPort();
  const { fixture, config, data } = session(
    t,
    `version: 1
monitors:
  - key: healthy
    name: Healthy
    type: TCP
    host: 127.0.0.1
    port: ${up.port}
    interval_seconds: 1
    timeout_ms: 500
  - key: broken
    name: Broken
    type: TCP
    host: 127.0.0.1
    port: ${closedPort}
    interval_seconds: 1
    timeout_ms: 500
    failure_threshold: 1
`,
  );
  const run = start(config, data);
  await run.until((lines) =>
    lines.some(
      (line) => line.includes('"incident"') && line.includes('opened'),
    ),
  );
  await run.until((lines) =>
    lines.some(
      (line) => line.includes('"healthy"') && line.includes('"check"'),
    ),
  );
  run.stop();
  assert.equal(await run.result, 0);
  const parsed = events(run.out);
  assert.ok(
    parsed.some(
      (event) =>
        event.event === 'state' &&
        event.key === 'broken' &&
        event.to === 'DOWN',
    ),
  );
  assert.ok(
    parsed.some(
      (event) => event.event === 'incident' && event.key === 'broken',
    ),
  );
  assert.ok(!run.out.join('').includes(String(closedPort)));
  const db = openDatabase(data);
  fixture.cleanup(() => db.close());
  assert.ok(db.listIncidents('broken').length >= 1);
  assert.equal(db.listIncidents('healthy').length, 0);
  assert.ok(db.listChecks('healthy').length >= 1);
});
