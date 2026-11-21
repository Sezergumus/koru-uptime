// Verifies koru init, built-in .env resolution, setup --if-missing, and zero-config koru serve.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { readConfigFile } from '../src/cli/configFile.ts';
import {
  parseEnvContent,
  resolveCommandEnvironment,
} from '../src/cli/envFile.ts';
import { runInit } from '../src/cli/init.ts';
import { runServe } from '../src/cli/serve.ts';
import { runSetup } from '../src/cli/setup.ts';
import { parseSecretKey } from '../src/core/crypto.ts';
import { openDatabase } from '../src/core/db.ts';
import { temporaryStorage } from './storageHelpers.ts';

test('parseEnvContent and resolveCommandEnvironment handle quotes, exports, and shell precedence', (t) => {
  const fixture = temporaryStorage(t);
  const envPath = join(fixture.directory, '.env');
  const secret = randomBytes(32).toString('base64');

  writeFileSync(
    envPath,
    `# Comment line
KORU_SECRET_KEY=${secret}
export TELEGRAM_BOT_TOKEN="12345:abc\\"def"
PLAIN_VAL='single # preserved'
UNQUOTED=hello # trailing comment
`,
    'utf8',
  );

  const parsed = parseEnvContent(readFileSync(envPath, 'utf8'));
  assert.equal(parsed.KORU_SECRET_KEY, secret);
  assert.equal(parsed.TELEGRAM_BOT_TOKEN, '12345:abc"def');
  assert.equal(parsed.PLAIN_VAL, 'single # preserved');
  assert.equal(parsed.UNQUOTED, 'hello');

  // Shell environment always takes precedence over .env values.
  const merged = resolveCommandEnvironment({
    envFile: envPath,
    hasExplicitEnvFile: true,
    injectedEnvironment: { UNQUOTED: 'from-shell' },
    cwd: fixture.directory,
  });
  assert.equal(merged.KORU_SECRET_KEY, secret);
  assert.equal(merged.UNQUOTED, 'from-shell');

  // Missing explicit --env-file throws UsageError; missing default .env does not.
  assert.throws(
    () =>
      resolveCommandEnvironment({
        envFile: join(fixture.directory, 'missing.env'),
        hasExplicitEnvFile: true,
      }),
    /Unable to read the specified --env-file/,
  );

  const emptyDir = join(fixture.directory, 'empty');
  mkdirSync(emptyDir, { recursive: true });
  const quiet = resolveCommandEnvironment({ cwd: emptyDir });
  assert.equal(quiet, process.env);
});

test('koru init scaffolds valid koru.yml, .env secret key, and admin account without overwriting on rerun', async (t) => {
  const fixture = temporaryStorage(t);
  const workspace = join(fixture.directory, 'app');
  const out: string[] = [];

  const firstCode = await runInit(['--dir', workspace], {
    password: 'initial-admin-password',
    stdout: { write: (s) => out.push(s) },
  });
  assert.equal(firstCode, 0);
  assert.match(out.join(''), /Initialized Koru workspace/);

  const envPath = join(workspace, '.env');
  const configPath = join(workspace, 'koru.yml');
  const dataDir = join(workspace, 'data');

  assert.ok(existsSync(envPath));
  assert.ok(existsSync(configPath));

  const envVars = parseEnvContent(readFileSync(envPath, 'utf8'));
  const firstKey = envVars.KORU_SECRET_KEY;
  assert.ok(firstKey);
  assert.equal(parseSecretKey(firstKey).byteLength, 32);

  const parsedConfig = await readConfigFile(configPath, 'serve');
  assert.equal(parsedConfig.version, 1);
  assert.equal(parsedConfig.monitors.length, 0);

  const db = openDatabase(dataDir);
  try {
    assert.equal(db.hasAdminUser(), true);
    assert.ok(db.authenticateUser('admin', 'initial-admin-password'));
  } finally {
    db.close();
  }

  // Append custom line to koru.yml and re-run init without --force: existing files and password stay intact.
  writeFileSync(
    configPath,
    `${readFileSync(configPath, 'utf8')}# user customization\n`,
    'utf8',
  );
  const secondCode = await runInit(['--dir', workspace], {
    stdout: { write: () => undefined },
  });
  assert.equal(secondCode, 0);
  assert.equal(
    parseEnvContent(readFileSync(envPath, 'utf8')).KORU_SECRET_KEY,
    firstKey,
  );
  assert.match(readFileSync(configPath, 'utf8'), /user customization/);
});

test('koru setup --if-missing creates admin once and skips existing accounts without needing a password', async (t) => {
  const fixture = temporaryStorage(t);
  const dataDir = join(fixture.directory, 'data');

  const createCode = await runSetup(['--data-dir', dataDir, '--if-missing'], {
    environment: { KORU_ADMIN_PASSWORD: 'docker-init-password' },
    stdout: { write: () => undefined },
  });
  assert.equal(createCode, 0);

  const skipOut: string[] = [];
  const skipCode = await runSetup(['--data-dir', dataDir, '--if-missing'], {
    environment: {},
    stdout: { write: (s) => skipOut.push(s) },
  });
  assert.equal(skipCode, 0);
  assert.match(skipOut.join(''), /skipping setup/i);

  const db = openDatabase(dataDir);
  try {
    assert.ok(db.authenticateUser('admin', 'docker-init-password'));
  } finally {
    db.close();
  }
});

test('koru serve starts cleanly in zero-config mode without koru.yml and auto-loads .env', async (t) => {
  const fixture = temporaryStorage(t);
  const zeroDir = join(fixture.directory, 'zero');
  mkdirSync(zeroDir, { recursive: true });
  const dataDir = join(zeroDir, 'data');
  const secret = randomBytes(32).toString('base64');

  writeFileSync(join(zeroDir, '.env'), `KORU_SECRET_KEY=${secret}\n`, 'utf8');

  const setupCode = await runSetup(['--data-dir', dataDir], {
    password: 'zero-config-password',
    stdout: { write: () => undefined },
  });
  assert.equal(setupCode, 0);

  const signals = new EventEmitter();
  let readyUrl = '';
  let resolveReady!: () => void;
  const ready = new Promise<void>((resolve) => {
    resolveReady = resolve;
  });

  const servePromise = runServe(
    ['--data-dir', dataDir, '--host', '127.0.0.1', '--port', '0', '--headless'],
    {
      cwd: zeroDir,
      signals,
      stdout: { write: () => undefined },
      stderr: { write: () => undefined },
      onReady: (info) => {
        readyUrl = info.url;
        resolveReady();
      },
    },
  );
  await ready;

  try {
    const loginRes = await fetch(new URL('/api/auth/login', readyUrl), {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: readyUrl,
      },
      body: JSON.stringify({
        username: 'admin',
        password: 'zero-config-password',
      }),
    });
    assert.equal(loginRes.status, 200);
    const cookie = loginRes.headers.get('set-cookie')?.split(';')[0];
    assert.ok(cookie);

    // .env KORU_SECRET_KEY was auto-loaded, so creating an encrypted Telegram channel succeeds without YAML.
    const chRes = await fetch(new URL('/api/channels', readyUrl), {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: readyUrl,
        cookie,
      },
      body: JSON.stringify({
        key: 'tg-zero',
        name: 'Zero Config Telegram',
        type: 'TELEGRAM',
        chatId: '-100555',
        botToken: '555:zero-token',
      }),
    });
    assert.equal(chRes.status, 201);
  } finally {
    signals.emit('SIGINT');
    assert.equal(await servePromise, 0);
  }
});

test('koru serve automatically loads ./koru.yml in cwd when --config is omitted', async (t) => {
  const fixture = temporaryStorage(t);
  const workDir = join(fixture.directory, 'auto-yaml');
  mkdirSync(workDir, { recursive: true });
  const dataDir = join(workDir, 'data');

  writeFileSync(
    join(workDir, 'koru.yml'),
    `version: 1
monitors:
  - key: auto-tcp
    name: Auto Detected TCP
    type: TCP
    host: 127.0.0.1
    port: 1
    interval_seconds: 60
`,
    'utf8',
  );

  const setupCode = await runSetup(['--data-dir', dataDir], {
    password: 'auto-yaml-password',
    stdout: { write: () => undefined },
  });
  assert.equal(setupCode, 0);

  const signals = new EventEmitter();
  let readyUrl = '';
  let resolveReady!: () => void;
  const ready = new Promise<void>((resolve) => {
    resolveReady = resolve;
  });

  const servePromise = runServe(
    ['--data-dir', dataDir, '--host', '127.0.0.1', '--port', '0', '--headless'],
    {
      cwd: workDir,
      signals,
      environment: {},
      stdout: { write: () => undefined },
      stderr: { write: () => undefined },
      onReady: (info) => {
        readyUrl = info.url;
        resolveReady();
      },
    },
  );
  await ready;

  try {
    const dbCheck = await fetch(new URL('/healthz', readyUrl));
    assert.equal(dbCheck.status, 200);
  } finally {
    signals.emit('SIGINT');
    assert.equal(await servePromise, 0);
  }

  const db = openDatabase(dataDir);
  try {
    assert.equal(db.getMonitor('auto-tcp')?.source, 'yaml');
  } finally {
    db.close();
  }
});
