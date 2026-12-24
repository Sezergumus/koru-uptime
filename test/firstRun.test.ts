// Covers the address box, the notification reminder rules, and redirect resolution.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { notificationGap, parseQuickAddress } from '../src/client/first-run.ts';
import { INITIAL_MONITORS } from '../src/client/mock-data.ts';
import type {
  ClientMonitor,
  NotificationChannel,
} from '../src/client/types.ts';
import { resolveAddress } from '../src/server/resolveAddress.ts';

function parsed(text: string) {
  const result = parseQuickAddress(text);
  assert.ok('monitor' in result, `${text} should be accepted`);
  const { config, key, name } = result.monitor;
  const target =
    config.type === 'HTTP'
      ? config.url
      : config.type === 'TCP'
        ? `${config.host} ${config.port}`
        : config.type;
  return [key, name, target];
}

test('a typed address becomes a monitor', () => {
  assert.deepEqual(parsed(' example.com '), [
    'example-com',
    'example.com',
    'https://example.com/',
  ]);
  assert.deepEqual(parsed('https://www.Example.com/health?full=1'), [
    'example-com-health',
    'example.com/health',
    'https://www.example.com/health?full=1',
  ]);
  assert.equal(parsed('localhost:3000')[2], 'http://localhost:3000/');
  assert.equal(parsed('192.168.1.10')[2], 'http://192.168.1.10/');
  assert.equal(parsed('example.com:8443')[2], 'https://example.com:8443/');
  assert.equal(parsed('http://example.com')[2], 'http://example.com/');
  assert.equal(parsed('tcp://db.internal:5432')[2], 'db.internal 5432');
  assert.equal(parsed('tcp://example.com:80')[2], 'example.com 80');
  assert.equal(parsed('tcp://[::1]:5432')[2], '::1 5432');
});

test('an address Koru cannot watch is refused with a reason', () => {
  for (const text of ['', 'hello', 'two words', 'ftp://example.com', '//']) {
    assert.ok('error' in parseQuickAddress(text), text);
  }
  assert.match(JSON.stringify(parseQuickAddress('tcp://example.com')), /port/);
  assert.match(
    JSON.stringify(parseQuickAddress('https://user:pass@example.com')),
    /password/,
  );
});

test('the reminder shows only while nobody would be told', () => {
  const sample = INITIAL_MONITORS[0] as ClientMonitor;
  const monitor = (source: 'ui' | 'yaml', channels: string[]) => ({
    ...sample,
    source,
    channels,
  });
  const channel = (type: 'SLACK' | 'CONSOLE', enabled = true) =>
    ({ key: type, name: type, type, enabled }) as NotificationChannel;

  assert.equal(notificationGap([], []), null);
  assert.equal(notificationGap([monitor('ui', [])], []), 'no-channel');
  assert.equal(
    notificationGap([monitor('ui', ['CONSOLE'])], [channel('CONSOLE')]),
    'no-channel',
  );
  assert.equal(
    notificationGap([monitor('ui', ['SLACK'])], [channel('SLACK', false)]),
    'no-channel',
  );
  assert.equal(
    notificationGap([monitor('ui', [])], [channel('SLACK')]),
    'unused',
  );
  assert.equal(
    notificationGap([monitor('ui', ['SLACK'])], [channel('SLACK')]),
    null,
  );
  // Monitors from koru.yml cannot be changed from the dashboard.
  assert.equal(
    notificationGap([monitor('yaml', [])], [channel('SLACK')]),
    null,
  );
});

test('redirects on the same site are followed and others are not', async (t) => {
  const server = createServer((req, res) => {
    const to: Record<string, string> = {
      '/old': '/new',
      '/away': 'http://example.invalid/',
      '/login': '/new?token=1',
      '/loop': '/loop',
    };
    const location = to[req.url ?? ''];
    res.writeHead(location ? 301 : 200, location ? { location } : {});
    res.end();
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  assert.equal(await resolveAddress(`${base}/new`), `${base}/new`);
  assert.equal(await resolveAddress(`${base}/old`), `${base}/new`);
  for (const path of ['/away', '/login', '/loop']) {
    assert.equal(await resolveAddress(base + path), base + path);
  }
  assert.equal(
    await resolveAddress('http://127.0.0.1:1/'),
    'http://127.0.0.1:1/',
  );
});
