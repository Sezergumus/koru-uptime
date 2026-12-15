// Verifies koru validate reports safe diagnostics and has no database or probe side effects.
import assert from 'node:assert/strict';
import { readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { cli, ephemeralTestToken } from './helpers.ts';
import { nodeScript, temporaryStorage } from './storageHelpers.ts';

const VALID = `version: 1
monitors:
  - key: db
    name: Database
    type: TCP
    host: 127.0.0.1
    port: 5432
`;

function configFile(t: Parameters<typeof temporaryStorage>[0], text: string) {
  const fixture = temporaryStorage(t);
  const path = join(fixture.directory, 'koru.yml');
  writeFileSync(path, text);
  return { fixture, path };
}

test('validate accepts a valid file in human and JSON form', async (t) => {
  const { path } = configFile(t, VALID);
  const human = await cli(['validate', '--config', path]);
  assert.equal(human.code, 0);
  assert.equal(human.stdout, 'Configuration is valid: 1 monitor.\n');
  assert.equal(human.stderr, '');
  const json = await cli(['validate', '--config', path, '--json']);
  assert.equal(json.code, 0);
  assert.deepEqual(JSON.parse(json.stdout), {
    valid: true,
    monitors: 1,
    types: { TCP: 1 },
  });
});

test('validate reports invalid files with exit 2 and never echoes values', async (t) => {
  const secret = ephemeralTestToken('val');
  const { path } = configFile(
    t,
    `version: 1
monitors:
  - key: api
    name: ${secret}
    type: HTTP
    url: https://user:${secret}@example.com/
`,
  );
  const human = await cli(['validate', '--config', path]);
  assert.equal(human.code, 2);
  assert.match(human.stderr, /monitors\[0\]/);
  assert.ok(!(human.stdout + human.stderr).includes(secret));
  const json = await cli(['validate', '--config', path, '--json']);
  assert.equal(json.code, 2);
  const report = JSON.parse(json.stdout);
  assert.equal(report.valid, false);
  assert.ok(!json.stdout.includes(secret));
  assert.equal(json.stderr, '');
});

test('validate fails clearly for missing, unreadable, and malformed arguments', async (t) => {
  const { fixture } = configFile(t, VALID);
  for (const args of [
    ['validate'],
    ['validate', '--config'],
    ['validate', '--config', join(fixture.directory, 'missing.yml')],
    ['validate', '--config', fixture.directory],
    ['validate', 'koru.yml'],
    ['validate', '--config', 'a', '--unknown'],
  ]) {
    const result = await cli(args);
    assert.equal(result.code, 2, args.join(' '));
    assert.match(result.stderr, /^koru: /);
    assert.ok(!result.stderr.includes('missing.yml'));
  }
});

test('validate rejects invalid UTF-8 and oversized files', async (t) => {
  const fixture = temporaryStorage(t);
  const binary = join(fixture.directory, 'binary.yml');
  writeFileSync(binary, Buffer.from([0xff, 0xfe, 0x00, 0x61]));
  assert.equal((await cli(['validate', '--config', binary])).code, 2);
  const large = join(fixture.directory, 'large.yml');
  writeFileSync(large, `#${'x'.repeat(1024 * 1024)}\n`);
  const result = await cli(['validate', '--config', large]);
  assert.equal(result.code, 2);
  assert.match(result.stderr, /1 MiB/);
});

test('validate does not load SQLite or create storage files', async (t) => {
  const { fixture, path } = configFile(t, VALID);
  const entry = new URL('../src/cli/index.ts', import.meta.url).href;
  const result = await nodeScript(
    `
    import { registerHooks } from 'node:module';
    registerHooks({ resolve(specifier, context, nextResolve) {
      if (specifier.includes('better-sqlite3')) throw new Error('SQLite must not be loaded by validate.');
      return nextResolve(specifier, context);
    }});
    process.argv = [process.execPath, ${JSON.stringify(entry)}, 'validate', '--config', process.argv[1]];
    await import(${JSON.stringify(entry)});
  `,
    [path],
    { cwd: fixture.directory },
  );
  assert.equal(result.stderr, '');
  assert.equal(result.stdout, 'Configuration is valid: 1 monitor.\n');
  assert.deepEqual(readdirSync(fixture.directory), ['koru.yml']);
});

test('help documents validate and unavailable commands still fail clearly', async () => {
  const help = await cli(['--help']);
  assert.match(help.stdout, /koru validate --config <file>/);
  const run = await cli(['serve', '--config', 'x']);
  assert.equal(run.code, 2);
});
