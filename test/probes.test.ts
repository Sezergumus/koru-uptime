// Exercises real loopback protocols, failures, bounded reads, and cancellation.
import assert from 'node:assert/strict';
import { getEventListeners, once } from 'node:events';
import { createServer } from 'node:net';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';
import { MAX_BODY_BYTES, probeHttp } from '../src/core/probes/http.ts';
import { runProbe } from '../src/core/probes/index.ts';
import type { Monitor, ProbeResult } from '../src/shared/types.ts';
import {
  dnsFixture,
  expiredCa,
  fixtureCa,
  httpFixture,
  tcpFixture,
  tlsFixture,
} from './helpers.ts';

const signal = () => new AbortController().signal;

function failure(result: ProbeResult, code: string): void {
  assert.equal(result.status, 'DOWN');
  assert.ok('errorCode' in result);
  assert.equal(result.errorCode, code);
}

test('HTTP validates successful status/body and records finite timing', async (t) => {
  const { url } = await httpFixture(t, (_request, response) =>
    response.end('service ready'),
  );
  const parent = signal();
  const result = await probeHttp(
    { type: 'HTTP', url, timeoutMs: 1000, contains: 'ready' },
    parent,
  );
  assert.equal(result.status, 'UP');
  assert.equal(result.statusCode, 200);
  assert.ok(Number.isInteger(result.checkedAt));
  assert.ok(Number.isFinite(result.latencyMs) && result.latencyMs >= 0);
  assert.equal(getEventListeners(parent, 'abort').length, 0);
});

test('HTTP accepts an explicit status and rejects mismatches', async (t) => {
  const { url } = await httpFixture(t, (_request, response) => {
    response.writeHead(503);
    response.end('secret body');
  });
  const monitor = { type: 'HTTP', url, timeoutMs: 1000 } as const;
  failure(await runProbe(monitor, signal()), 'HTTP_STATUS');
  assert.equal(
    (await runProbe({ ...monitor, expectedStatus: 503 }, signal())).status,
    'UP',
  );
  failure(
    await runProbe(
      { ...monitor, expectedStatus: 503, contains: 'ready' },
      signal(),
    ),
    'BODY_MISMATCH',
  );
});

test('HTTP never follows redirects, including redirects to credentials', async (t) => {
  let followed = false;
  const destination = await httpFixture(t, (_request, response) => {
    followed = true;
    response.end();
  });
  const { url } = await httpFixture(t, (_request, response) => {
    response.writeHead(302, { location: `${destination.url}/?token=private` });
    response.end();
  });
  failure(
    await runProbe({ type: 'HTTP', url, timeoutMs: 1000 }, signal()),
    'HTTP_STATUS',
  );
  assert.equal(followed, false);
});

test('HTTP caps decompressed response bodies at 1 MiB', async (t) => {
  const body = gzipSync(Buffer.alloc(MAX_BODY_BYTES + 1, 'a'));
  const { url } = await httpFixture(t, (_request, response) => {
    response.writeHead(200, { 'content-encoding': 'gzip' });
    response.end(body);
  });
  failure(
    await runProbe(
      { type: 'HTTP', url, timeoutMs: 1000, contains: 'a' },
      signal(),
    ),
    'BODY_TOO_LARGE',
  );
});

test('HTTP accepts a body exactly at the limit', async (t) => {
  const { url } = await httpFixture(t, (_request, response) =>
    response.end(Buffer.alloc(MAX_BODY_BYTES, 'a')),
  );
  assert.equal(
    (
      await runProbe(
        { type: 'HTTP', url, timeoutMs: 1000, contains: 'aaa' },
        signal(),
      )
    ).status,
    'UP',
  );
});

test('HTTP body reads share the overall timeout', async (t) => {
  const { url } = await httpFixture(t, (_request, response) => {
    response.writeHead(200);
    response.write('waiting');
  });
  failure(
    await runProbe(
      { type: 'HTTP', url, timeoutMs: 80, contains: 'ready' },
      signal(),
    ),
    'TIMEOUT',
  );
});

test('HTTP does not wait for an unrequested body', async (t) => {
  const { url } = await httpFixture(t, (_request, response) => {
    response.writeHead(200);
    response.write('stream');
  });
  assert.equal(
    (await runProbe({ type: 'HTTP', url, timeoutMs: 1000 }, signal())).status,
    'UP',
  );
});

test('HTTP cancellation during a request never becomes an outage', async (t) => {
  const { url, server } = await httpFixture(t, () => undefined);
  const controller = new AbortController();
  const received = once(server, 'request');
  const pending = runProbe(
    { type: 'HTTP', url, timeoutMs: 1000 },
    controller.signal,
  );
  await received;
  controller.abort();
  assert.equal((await pending).status, 'CANCELLED');
  assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
});

test('HTTP rejects URL credentials even when called outside the CLI', async () => {
  failure(
    await runProbe(
      { type: 'HTTP', url: 'http://user:secret@127.0.0.1/', timeoutMs: 1000 },
      signal(),
    ),
    'INVALID_TARGET',
  );
});

test('TCP connects to a local server', async (t) => {
  const { port } = await tcpFixture(t);
  assert.equal(
    (
      await runProbe(
        { type: 'TCP', host: '127.0.0.1', port, timeoutMs: 1000 },
        signal(),
      )
    ).status,
    'UP',
  );
});

test('TCP returns a sanitized failure for a refused connection', async () => {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  await new Promise<void>((resolve) => server.close(() => resolve()));
  const result = await runProbe(
    { type: 'TCP', host: '127.0.0.1', port: address.port, timeoutMs: 1000 },
    signal(),
  );
  failure(result, 'CONNECTION_REFUSED');
  assert.ok(!JSON.stringify(result).includes('127.0.0.1'));
});

test('DNS resolves A and AAAA through a loopback resolver', async (t) => {
  const { resolver } = await dnsFixture(t);
  for (const [record, expectedAddress] of [
    ['A', '192.0.2.1'],
    ['AAAA', '2001:db8::1'],
  ] as const) {
    const result = await runProbe(
      {
        type: 'DNS',
        host: 'service.test',
        record,
        expectedAddress,
        server: resolver,
        timeoutMs: 1000,
      },
      signal(),
    );
    assert.equal(result.status, 'UP');
    assert.ok(!JSON.stringify(result).includes(expectedAddress));
  }
});

test('DNS distinguishes assertion failure from resolution failure', async (t) => {
  const { resolver } = await dnsFixture(t);
  const monitor = {
    type: 'DNS',
    host: 'service.test',
    record: 'A',
    server: resolver,
    timeoutMs: 1000,
  } as const;
  failure(
    await runProbe({ ...monitor, expectedAddress: '192.0.2.2' }, signal()),
    'DNS_MISMATCH',
  );
  failure(
    await runProbe({ ...monitor, host: 'missing.test' }, signal()),
    'DNS_ERROR',
  );
});

test('DNS compares equivalent IPv6 address representations', async (t) => {
  const { resolver } = await dnsFixture(t);
  const result = await runProbe(
    {
      type: 'DNS',
      host: 'service.test',
      record: 'AAAA',
      expectedAddress: '2001:0db8:0000:0000:0000:0000:0000:0001',
      server: resolver,
      timeoutMs: 1000,
    },
    signal(),
  );
  assert.equal(result.status, 'UP');
});

test('DNS times out and cancels its private resolver', async (t) => {
  const { resolver } = await dnsFixture(t, true);
  failure(
    await runProbe(
      {
        type: 'DNS',
        host: 'service.test',
        record: 'A',
        server: resolver,
        timeoutMs: 80,
      },
      signal(),
    ),
    'TIMEOUT',
  );
});

test('DNS external cancellation does not count as failure', async (t) => {
  const { resolver, server } = await dnsFixture(t, true);
  const received = once(server, 'message');
  const controller = new AbortController();
  const pending = runProbe(
    {
      type: 'DNS',
      host: 'service.test',
      record: 'A',
      server: resolver,
      timeoutMs: 1000,
    },
    controller.signal,
  );
  await received;
  controller.abort();
  assert.equal((await pending).status, 'CANCELLED');
});

test('SSL accepts an explicitly trusted certificate and warns at threshold', async (t) => {
  const { port } = await tlsFixture(t);
  const monitor = {
    type: 'SSL',
    host: '127.0.0.1',
    port,
    ca: fixtureCa,
    warnDays: 14,
    timeoutMs: 1000,
  } as const;
  const result = await runProbe(monitor, signal());
  assert.equal(result.status, 'UP');
  assert.ok(result.daysRemaining !== undefined && result.daysRemaining > 14);
  const warning = await runProbe({ ...monitor, warnDays: 36500 }, signal());
  assert.equal(warning.status, 'DEGRADED');
  assert.ok('errorCode' in warning);
  assert.equal(warning.errorCode, 'CERTIFICATE_EXPIRING');
});

test('SSL rejects an untrusted self-signed certificate', async (t) => {
  const { port } = await tlsFixture(t);
  failure(
    await runProbe(
      { type: 'SSL', host: '127.0.0.1', port, warnDays: 14, timeoutMs: 1000 },
      signal(),
    ),
    'TLS_ERROR',
  );
});

test('SSL rejects an expired certificate even with an explicit trust anchor', async (t) => {
  const { port } = await tlsFixture(t, expiredCa);
  failure(
    await runProbe(
      {
        type: 'SSL',
        host: '127.0.0.1',
        port,
        ca: expiredCa,
        warnDays: 14,
        timeoutMs: 1000,
      },
      signal(),
    ),
    'TLS_ERROR',
  );
});

test('SSL times out on a peer that never completes its handshake', async (t) => {
  const { port } = await tcpFixture(t);
  failure(
    await runProbe(
      { type: 'SSL', host: '127.0.0.1', port, warnDays: 14, timeoutMs: 80 },
      signal(),
    ),
    'TIMEOUT',
  );
});

test('SSL cancellation closes a pending handshake', async (t) => {
  const { port, server } = await tcpFixture(t);
  const controller = new AbortController();
  const received = once(server, 'connection');
  const pending = runProbe(
    { type: 'SSL', host: '127.0.0.1', port, warnDays: 14, timeoutMs: 1000 },
    controller.signal,
  );
  await received;
  controller.abort();
  assert.equal((await pending).status, 'CANCELLED');
});

test('every protocol respects a pre-aborted signal without exposing its reason', async () => {
  const controller = new AbortController();
  controller.abort(new Error('secret cancellation reason'));
  const monitors: Monitor[] = [
    { type: 'HTTP', url: 'http://127.0.0.1:1', timeoutMs: 100 },
    { type: 'TCP', host: '127.0.0.1', port: 1, timeoutMs: 100 },
    {
      type: 'DNS',
      host: 'service.test',
      record: 'A',
      server: '127.0.0.1:1',
      timeoutMs: 100,
    },
    { type: 'SSL', host: '127.0.0.1', port: 1, warnDays: 14, timeoutMs: 100 },
  ];
  for (const monitor of monitors) {
    const result = await runProbe(monitor, controller.signal);
    assert.equal(result.status, 'CANCELLED');
    assert.ok(!JSON.stringify(result).includes('secret'));
  }
  assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
});
