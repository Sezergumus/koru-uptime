// Verifies argument safety, process exits, and native TypeScript CLI execution.
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseCheck } from '../src/cli/arguments.ts';
import {
  cli,
  dnsFixture,
  httpFixture,
  tcpFixture,
  tlsFixture,
} from './helpers.ts';
import { nodeScript, temporaryStorage } from './storageHelpers.ts';

test('CLI help and version work without network or database', async () => {
  const help = await cli(['--help']);
  assert.equal(help.code, 0);
  assert.match(help.stdout, /Usage: koru check/);
  assert.equal(help.stderr, '');
  const version = await cli(['--version']);
  assert.equal(version.code, 0);
  assert.equal(version.stdout.trim(), '0.1.0');
});

test('CLI HTTP JSON output is one safe result with correct success exit', async (t) => {
  const { url } = await httpFixture(t, (_request, response) =>
    response.end('ready'),
  );
  const result = await cli([
    'check',
    `${url}/?token=secret-query`,
    '--contains',
    'ready',
    '--json',
  ]);
  assert.equal(result.code, 0);
  assert.equal(result.stderr, '');
  assert.equal(JSON.parse(result.stdout).status, 'UP');
  assert.equal(result.stdout.trim().split('\n').length, 1);
  assert.ok(!result.stdout.includes('secret-query'));
  assert.ok(!result.stdout.includes('127.0.0.1'));
});

test('CLI returns exit 1 for an HTTP assertion failure', async (t) => {
  const { url } = await httpFixture(t, (_request, response) => {
    response.writeHead(500);
    response.end('private');
  });
  const result = await cli(['check', url, '--json']);
  assert.equal(result.code, 1);
  assert.equal(JSON.parse(result.stdout).errorCode, 'HTTP_STATUS');
  assert.equal(result.stderr, '');
  assert.ok(!result.stdout.includes('private'));
});

test('CLI routes TCP, DNS, and SSL targets to the correct probe', async (t) => {
  const tcp = await tcpFixture(t);
  const dns = await dnsFixture(t);
  const tls = await tlsFixture(t);
  const ca = fileURLToPath(
    new URL('./fixtures/localhost.pem', import.meta.url),
  );
  for (const args of [
    [`tcp://127.0.0.1:${tcp.port}`],
    ['dns://service.test', '--server', dns.resolver, '--expect', '192.0.2.1'],
    [`ssl://127.0.0.1:${tls.port}`, '--ca', ca],
  ]) {
    const result = await cli(['check', ...args, '--json']);
    assert.equal(result.code, 0, result.stderr || result.stdout);
    assert.equal(JSON.parse(result.stdout).status, 'UP');
  }
  const warning = await cli([
    'check',
    `ssl://127.0.0.1:${tls.port}`,
    '--ca',
    ca,
    '--warn-days',
    '36500',
    '--json',
  ]);
  assert.equal(warning.code, 1);
  assert.equal(JSON.parse(warning.stdout).status, 'DEGRADED');
});

test('CLI errors redact input and reject unavailable commands', async () => {
  for (const args of [
    ['check', 'http://admin:secret-password@127.0.0.1:1'],
    ['check', 'secret-not-a-url'],
    ['check', 'http://127.0.0.1', '--unknown=secret-option'],
    ['run'],
    ['unknown-command'],
  ]) {
    const result = await cli(args);
    assert.equal(result.code, 2);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /^koru: /);
    assert.ok(!result.stderr.includes('secret'));
  }
});

test('argument validation rejects invalid and protocol-incompatible options before I/O', async () => {
  const invalid = [
    [],
    ['tcp://127.0.0.1'],
    ['tcp://127.0.0.1:0'],
    ['http://127.0.0.1', '--timeout', '0'],
    ['http://127.0.0.1', '--timeout', 'NaN'],
    ['http://127.0.0.1', '--timeout', '300001'],
    ['http://127.0.0.1', '--status', '600'],
    ['tcp://127.0.0.1:1', '--contains', 'ready'],
    ['dns://service.test', '--record', 'MX'],
    ['dns://service.test', '--expect', '::1'],
    ['dns://service.test', '--server', 'resolver.test:53'],
    ['dns://service.test', '--server', '127.0.0.1:65536'],
    ['dns://service.test:53'],
    ['ssl://127.0.0.1/path'],
    ['ssl://127.0.0.1', '--warn-days', '-1'],
    ['file:///private'],
    ['http://127.0.0.1/#secret'],
  ];
  for (const args of invalid) {
    await assert.rejects(
      parseCheck(args),
      { name: 'UsageError' },
      args.join(' '),
    );
  }
  const ipv6 = await parseCheck(['tcp://[::1]:5432']);
  assert.equal(ipv6.monitor.type, 'TCP');
  assert.ok('host' in ipv6.monitor);
  assert.equal(ipv6.monitor.host, '::1');
});

test('one-shot checks do not load SQLite or create storage files', async (t) => {
  const fixture = temporaryStorage(t);
  const { url } = await httpFixture(t, (_request, response) =>
    response.end('ready'),
  );
  const entry = new URL('../src/cli/index.ts', import.meta.url).href;
  const result = await nodeScript(
    `
    import { registerHooks } from 'node:module';
    registerHooks({ resolve(specifier, context, nextResolve) {
      if (specifier.includes('better-sqlite3')) throw new Error('SQLite must not be loaded by a one-shot check.');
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
