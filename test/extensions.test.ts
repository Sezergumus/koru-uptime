// Verifies extension features: migration 4 channels, Telegram/Slack/Discord delivery, operational CLIs, TLS serve, ca_file, and quiet logging.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { request as httpsRequest } from 'node:https';
import { join } from 'node:path';
import { test } from 'node:test';
import Database from 'better-sqlite3';
import {
  runBackup,
  runPurgeHistory,
  runRotateKey,
  runUnlock,
} from '../src/cli/adminOps.ts';
import { readConfigFile } from '../src/cli/configFile.ts';
import { runContinuous } from '../src/cli/run.ts';
import { runServe } from '../src/cli/serve.ts';
import { runSetup } from '../src/cli/setup.ts';
import { parseSecretKey } from '../src/core/crypto.ts';
import { openDatabase } from '../src/core/db.ts';
import { ENGINE_LOCK_FILE, EngineLock } from '../src/core/engineLock.ts';
import {
  applyMigrations,
  MIGRATIONS,
  schemaVersion,
} from '../src/core/migrations/index.ts';
import { NotificationDispatcher } from '../src/core/notifier.ts';
import { StorageError } from '../src/core/storageError.ts';
import {
  ephemeralTestToken,
  fixtureCa,
  httpFixture,
  writeTlsFixtureFiles,
} from './helpers.ts';
import { confirmedDown, down, temporaryStorage } from './storageHelpers.ts';

test('migration 4 allows TELEGRAM, SLACK, and DISCORD channels in storage', (t) => {
  const db = new Database(':memory:');
  t.after(() => db.close());

  assert.equal(applyMigrations(db, MIGRATIONS.slice(0, 3)), 3);
  assert.equal(schemaVersion(db), 3);

  assert.equal(applyMigrations(db, MIGRATIONS), 4);
  assert.equal(schemaVersion(db), 4);

  const fixture = temporaryStorage(t);
  const storage = openDatabase(fixture.directory);
  try {
    const tg = storage.upsertChannel({
      key: 'tg-ops',
      name: 'Telegram Ops',
      source: 'ui',
      enabled: true,
      config: { type: 'TELEGRAM', chatId: '-100123456', hasBotToken: true },
    });
    const slack = storage.upsertChannel({
      key: 'slack-ops',
      name: 'Slack Ops',
      source: 'ui',
      enabled: true,
      config: { type: 'SLACK', url: '[encrypted]', hasEncryptedUrl: true },
    });
    const discord = storage.upsertChannel({
      key: 'discord-ops',
      name: 'Discord Ops',
      source: 'ui',
      enabled: true,
      config: { type: 'DISCORD', url: '[encrypted]', hasEncryptedUrl: true },
    });

    assert.equal(tg.config.type, 'TELEGRAM');
    assert.equal(slack.config.type, 'SLACK');
    assert.equal(discord.config.type, 'DISCORD');
    assert.equal(storage.listChannels().length, 3);
  } finally {
    storage.close();
  }
});

test('NotificationDispatcher delivers TELEGRAM, SLACK, and DISCORD alerts with encrypted secrets', async (t) => {
  const fixture = temporaryStorage(t);
  const storage = openDatabase(fixture.directory);

  const secretKey = parseSecretKey(randomBytes(32).toString('base64'));

  const telegramBodies: Array<{ path: string; body: Record<string, unknown> }> =
    [];
  const slackBodies: Array<Record<string, unknown>> = [];
  const discordBodies: Array<Record<string, unknown>> = [];

  const tgServer = await httpFixture(t, async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    telegramBodies.push({
      path: req.url ?? '',
      body: JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<
        string,
        unknown
      >,
    });
    res.writeHead(200, {
      'content-type': 'application/json',
      connection: 'close',
    });
    res.end(JSON.stringify({ ok: true }));
  });

  const slackServer = await httpFixture(t, async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    slackBodies.push(
      JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<
        string,
        unknown
      >,
    );
    res.writeHead(200, { connection: 'close' });
    res.end('ok');
  });

  const discordServer = await httpFixture(t, async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    discordBodies.push(
      JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<
        string,
        unknown
      >,
    );
    res.writeHead(204, { connection: 'close' });
    res.end();
  });

  storage.upsertChannel({
    key: 'tg-alerts',
    name: 'Telegram',
    source: 'ui',
    enabled: true,
    config: { type: 'TELEGRAM', chatId: '-100777888', hasBotToken: true },
  });
  storage.setSecret(
    'channel',
    'tg-alerts',
    'bot_token',
    '12345:tg-secret',
    secretKey,
  );

  storage.upsertChannel({
    key: 'slack-alerts',
    name: 'Slack',
    source: 'ui',
    enabled: true,
    config: { type: 'SLACK', url: '[encrypted]', hasEncryptedUrl: true },
  });
  storage.setSecret(
    'channel',
    'slack-alerts',
    'url',
    slackServer.url,
    secretKey,
  );

  storage.upsertChannel({
    key: 'discord-alerts',
    name: 'Discord',
    source: 'ui',
    enabled: true,
    config: { type: 'DISCORD', url: '[encrypted]', hasEncryptedUrl: true },
  });
  storage.setSecret(
    'channel',
    'discord-alerts',
    'url',
    discordServer.url,
    secretKey,
  );

  storage.createMonitor({
    key: 'checkout',
    name: 'Checkout Service',
    source: 'ui',
    config: { type: 'HTTP', url: 'https://example.invalid', timeoutMs: 2000 },
    intervalSeconds: 30,
    failureThreshold: 1,
    recoveryThreshold: 1,
    channels: ['tg-alerts', 'slack-alerts', 'discord-alerts'],
  });

  storage.commitTransition('checkout', down(7200), confirmedDown(7200));

  const dispatcher = new NotificationDispatcher(storage, {
    secretKey,
    telegramBaseUrl: tgServer.url,
  });
  try {
    const outcome = await dispatcher.deliverDue(7201);
    assert.deepEqual(outcome, { delivered: 3, retried: 0, failed: 0 });
  } finally {
    await dispatcher.stop();
    storage.close();
  }

  assert.equal(telegramBodies.length, 1);
  assert.equal(telegramBodies[0]?.path, '/bot12345%3Atg-secret/sendMessage');
  assert.equal(telegramBodies[0]?.body.chat_id, '-100777888');
  assert.match(String(telegramBodies[0]?.body.text), /DOWN: Checkout Service/);

  assert.equal(slackBodies.length, 1);
  assert.match(String(slackBodies[0]?.text), /DOWN: Checkout Service/);

  assert.equal(discordBodies.length, 1);
  const discordEmbeds = discordBodies[0]?.embeds as
    | Array<Record<string, unknown>>
    | undefined;
  assert.match(String(discordEmbeds?.[0]?.title), /DOWN: Checkout Service/);
});

test('operational CLIs handle backup, unlock, rotate-key, and purge-history safely', async (t) => {
  const fixture = temporaryStorage(t);
  const dataDir = join(fixture.directory, 'data');
  const oldHex = randomBytes(32).toString('base64');
  const newHex = randomBytes(32).toString('base64');
  const oldKey = parseSecretKey(oldHex);
  const newKey = parseSecretKey(newHex);

  const storage = openDatabase(dataDir);
  storage.createMonitor({
    key: 'legacy-api',
    name: 'Legacy API',
    source: 'ui',
    config: { type: 'HTTP', url: 'https://example.invalid', timeoutMs: 2000 },
    intervalSeconds: 30,
    failureThreshold: 1,
    recoveryThreshold: 1,
  });
  storage.commitTransition('legacy-api', down(7200), confirmedDown(7200));
  storage.setSecret(
    'monitor',
    'legacy-api',
    'header:authorization',
    'Bearer top-secret',
    oldKey,
  );
  storage.close();

  // 1. backup creates a valid standalone database snapshot.
  const backupPath = join(fixture.directory, 'backup.db');
  const backupOut: string[] = [];
  const backupCode = await runBackup(
    ['--data-dir', dataDir, '--out', backupPath],
    { stdout: { write: (s) => backupOut.push(s) } },
  );
  assert.equal(backupCode, 0);
  assert.match(backupOut.join(''), /Database backup written/);

  const backupDb = new Database(backupPath, { readonly: true });
  try {
    const monitorRow = backupDb
      .prepare<[string], { key: string }>(
        'SELECT key FROM monitors WHERE key = ?',
      )
      .get('legacy-api');
    assert.equal(monitorRow?.key, 'legacy-api');
  } finally {
    backupDb.close();
  }

  // 2. rotate-key re-encrypts secrets from KORU_OLD_SECRET_KEY to KORU_NEW_SECRET_KEY.
  const rotateOut: string[] = [];
  const rotateCode = await runRotateKey(['--data-dir', dataDir], {
    environment: {
      KORU_OLD_SECRET_KEY: oldHex,
      KORU_NEW_SECRET_KEY: newHex,
    },
    stdout: { write: (s) => rotateOut.push(s) },
  });
  assert.equal(rotateCode, 0);
  assert.match(
    rotateOut.join(''),
    /Rotated encryption key for 1 stored secrets/,
  );

  const verifyRotated = openDatabase(dataDir);
  assert.equal(
    verifyRotated.getSecret(
      'monitor',
      'legacy-api',
      'header:authorization',
      newKey,
    ),
    'Bearer top-secret',
  );
  assert.throws(
    () =>
      verifyRotated.getSecret(
        'monitor',
        'legacy-api',
        'header:authorization',
        oldKey,
      ),
    (error: unknown) =>
      error instanceof StorageError && error.code === 'SECRET_DECRYPT_FAILED',
  );
  verifyRotated.close();

  // 3. purge-history refuses ACTIVE monitors, succeeds after ARCHIVED.
  const purgeErr: string[] = [];
  const activePurgeCode = await runPurgeHistory(
    ['--data-dir', dataDir, '--key', 'legacy-api', '--confirm'],
    { stderr: { write: (s) => purgeErr.push(s) } },
  );
  assert.equal(activePurgeCode, 2);
  assert.match(purgeErr.join(''), /Only ARCHIVED monitors/i);

  const archiveDb = openDatabase(dataDir);
  archiveDb.setMonitorMode('legacy-api', 'ARCHIVED');
  archiveDb.close();

  const purgeOut: string[] = [];
  const archivedPurgeCode = await runPurgeHistory(
    ['--data-dir', dataDir, '--key', 'legacy-api', '--confirm'],
    { stdout: { write: (s) => purgeOut.push(s) } },
  );
  assert.equal(archivedPurgeCode, 0);
  assert.match(purgeOut.join(''), /Permanently deleted archived monitor/);

  const afterPurge = openDatabase(dataDir);
  try {
    assert.equal(afterPurge.getMonitor('legacy-api'), undefined);
    assert.equal(afterPurge.listMonitors({ includeArchived: true }).length, 0);
  } finally {
    afterPurge.close();
  }

  // 4. unlock refuses without --confirm, refuses live PID, removes stale PID with --confirm.
  const lockDir = join(fixture.directory, 'lock-test');
  mkdirSync(lockDir, { recursive: true });
  const liveLock = EngineLock.acquire(lockDir);
  try {
    const noConfirmErr: string[] = [];
    const noConfirmCode = await runUnlock(['--data-dir', lockDir], {
      stderr: { write: (s) => noConfirmErr.push(s) },
    });
    assert.equal(noConfirmCode, 1);
    assert.match(noConfirmErr.join(''), /--confirm/);
    const liveUnlockErr: string[] = [];
    const liveUnlockCode = await runUnlock(
      ['--data-dir', lockDir, '--confirm'],
      { stderr: { write: (s) => liveUnlockErr.push(s) } },
    );
    assert.equal(liveUnlockCode, 1);
    assert.match(liveUnlockErr.join(''), /still alive/);
  } finally {
    liveLock.release();
  }

  writeFileSync(
    join(lockDir, ENGINE_LOCK_FILE),
    JSON.stringify({
      version: 1,
      token: 'stale-token',
      pid: 999999,
      hostname: 'stale-host',
      createdAt: 1000,
      heartbeatAt: 1000,
    }),
  );
  const staleOut: string[] = [];
  const staleCode = await runUnlock(['--data-dir', lockDir, '--confirm'], {
    stdout: { write: (s) => staleOut.push(s) },
  });
  assert.equal(staleCode, 0);
  assert.match(staleOut.join(''), /Removed engine\.lock/);
});

test('koru serve supports UI channel CRUD, history purge, and direct TLS via --tls-cert/--tls-key', async (t) => {
  const fixture = temporaryStorage(t);
  const dataDir = join(fixture.directory, 'data');
  const configPath = join(fixture.directory, 'koru.yml');
  const secretHex = randomBytes(32).toString('base64');

  writeFileSync(
    configPath,
    `version: 1
channels:
  - key: yaml-console
    name: YAML Console
    type: CONSOLE
monitors:
  - key: yaml-probe
    name: YAML Probe
    type: TCP
    host: 127.0.0.1
    port: 1
    interval_seconds: 60
`,
  );

  const adminPass = ephemeralTestToken('pass');
  const setupCode = await runSetup(
    ['--data-dir', dataDir, '--username', 'admin'],
    {
      password: adminPass,
      stdout: { write: () => undefined },
    },
  );
  assert.equal(setupCode, 0);

  const { certPath, keyPath } = writeTlsFixtureFiles(t);
  const signals = new EventEmitter();
  let readyUrl = '';
  let resolveReady!: () => void;
  const ready = new Promise<void>((resolveReadyPromise) => {
    resolveReady = resolveReadyPromise;
  });

  const servePromise = runServe(
    [
      '--config',
      configPath,
      '--data-dir',
      dataDir,
      '--host',
      '127.0.0.1',
      '--port',
      '0',
      '--tls-cert',
      certPath,
      '--tls-key',
      keyPath,
    ],
    {
      signals,
      environment: { KORU_SECRET_KEY: secretHex },
      stdout: { write: () => undefined },
      stderr: { write: () => undefined },
      onReady: (info) => {
        readyUrl = info.url;
        resolveReady();
      },
    },
  );
  await ready;
  assert.ok(readyUrl.startsWith('https://'));

  const ca = Buffer.from(fixtureCa, 'utf8');
  const httpsJson = async (
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ): Promise<{
    status: number;
    headers: Record<string, string | string[] | undefined>;
    json: Record<string, unknown>;
  }> =>
    new Promise((resolveReq, rejectReq) => {
      const payload = body === undefined ? undefined : JSON.stringify(body);
      const req = httpsRequest(
        new URL(path, readyUrl),
        {
          method,
          ca,
          servername: 'localhost',
          agent: false,
          headers: {
            ...headers,
            ...(payload
              ? {
                  'content-type': 'application/json',
                  'content-length': String(Buffer.byteLength(payload)),
                }
              : {}),
          },
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => {
            const text = Buffer.concat(chunks).toString('utf8');
            resolveReq({
              status: res.statusCode ?? 0,
              headers: res.headers,
              json: text ? (JSON.parse(text) as Record<string, unknown>) : {},
            });
          });
        },
      );
      req.on('error', rejectReq);
      if (payload) req.write(payload);
      req.end();
    });

  try {
    // Direct TLS serves /healthz cleanly when trusted with localhost CA.
    const health = await httpsJson('GET', '/healthz');
    assert.equal(health.status, 200);
    assert.equal(health.json.ok, true);

    // Login over TLS receives a session cookie (Secure on HTTPS).
    const login = await httpsJson(
      'POST',
      '/api/auth/login',
      { username: 'admin', password: adminPass },
      { origin: readyUrl },
    );
    assert.equal(login.status, 200);
    const setCookie = login.headers['set-cookie'];
    const cookieHeader = (Array.isArray(setCookie) ? setCookie[0] : setCookie)
      ?.split(';')[0]
      ?.trim();
    assert.ok(cookieHeader);

    const authHeaders = { cookie: cookieHeader, origin: readyUrl };

    // Create Telegram channel via UI API.
    const createdChannel = await httpsJson(
      'POST',
      '/api/channels',
      {
        key: 'ui-tg',
        name: 'UI Telegram',
        type: 'TELEGRAM',
        chatId: '-100999',
        botToken: `999:${ephemeralTestToken('tg')}`,
        enabled: true,
      },
      authHeaders,
    );
    assert.equal(createdChannel.status, 201);

    // Attaching adds the channel to dashboard monitors and leaves koru.yml monitors alone.
    const uiMonitor = await httpsJson(
      'POST',
      '/api/monitors',
      {
        key: 'ui-probe',
        name: 'UI Probe',
        config: { type: 'TCP', host: '127.0.0.1', port: 1, timeoutMs: 1000 },
        intervalSeconds: 3600,
      },
      authHeaders,
    );
    assert.equal(uiMonitor.status, 201);
    const attach = (key: string, headers: Record<string, string>) =>
      httpsJson('POST', `/api/channels/${key}/attach`, undefined, headers);
    assert.equal((await attach('ui-tg', { origin: readyUrl })).status, 401);
    assert.equal((await attach('missing', authHeaders)).status, 404);
    const attached = await attach('ui-tg', authHeaders);
    assert.equal(attached.status, 200);
    assert.deepEqual(
      (attached.json.monitors as { key: string; channels: string[] }[]).map(
        (m) => [m.key, m.channels],
      ),
      [['ui-probe', ['ui-tg']]],
    );
    assert.deepEqual((await attach('ui-tg', authHeaders)).json.monitors, []);

    const resolved = await httpsJson(
      'POST',
      '/api/resolve-address',
      { url: 'http://127.0.0.1:1/' },
      authHeaders,
    );
    assert.deepEqual(resolved.json, { url: 'http://127.0.0.1:1/' });
    const refused = await httpsJson(
      'POST',
      '/api/resolve-address',
      { url: 'file:///etc/passwd' },
      authHeaders,
    );
    assert.equal(refused.status, 400);

    // Update channel name via PATCH.
    const patchedChannel = await httpsJson(
      'PATCH',
      '/api/channels/ui-tg',
      {
        name: 'UI Telegram Renamed',
        type: 'TELEGRAM',
        chatId: '-100999',
        enabled: false,
      },
      authHeaders,
    );
    assert.equal(patchedChannel.status, 200);

    // YAML channel deletion returns 409; UI channel deletion succeeds.
    const yamlDelete = await httpsJson(
      'DELETE',
      '/api/channels/yaml-console',
      undefined,
      authHeaders,
    );
    assert.equal(yamlDelete.status, 409);

    const uiDelete = await httpsJson(
      'DELETE',
      '/api/channels/ui-tg',
      undefined,
      authHeaders,
    );
    assert.equal(uiDelete.status, 200);

    // Create UI monitor, archive it, and purge history cleanly.
    const createdMonitor = await httpsJson(
      'POST',
      '/api/monitors',
      {
        key: 'temp-ui',
        name: 'Temp UI',
        config: {
          type: 'HEARTBEAT',
          expectedEverySeconds: 60,
          graceSeconds: 30,
        },
      },
      authHeaders,
    );
    assert.equal(createdMonitor.status, 201);

    const yamlHistoryDelete = await httpsJson(
      'DELETE',
      '/api/monitors/yaml-probe/history',
      undefined,
      authHeaders,
    );
    assert.equal(yamlHistoryDelete.status, 409);

    const archiveRes = await httpsJson(
      'POST',
      '/api/monitors/temp-ui/mode',
      { mode: 'ARCHIVED' },
      authHeaders,
    );
    assert.equal(archiveRes.status, 200);

    const purgeRes = await httpsJson(
      'DELETE',
      '/api/monitors/temp-ui/history',
      undefined,
      authHeaders,
    );
    assert.equal(purgeRes.status, 200);
  } finally {
    signals.emit('SIGINT');
    assert.equal(await servePromise, 0);
  }
  assert.ok(readdirSync(dataDir).length > 0);
});

test('readConfigFile resolves SSL ca_file relative to koru.yml and koru run --quiet hides check events', async (t) => {
  const fixture = temporaryStorage(t);
  const configDir = join(fixture.directory, 'conf');
  mkdirSync(configDir, { recursive: true });
  const caDest = join(configDir, 'ca.pem');
  writeFileSync(caDest, fixtureCa, 'utf8');

  const target = await httpFixture(t, (_req, res) => {
    res.writeHead(200);
    res.end('ok');
  });

  const configPath = join(configDir, 'koru.yml');
  writeFileSync(
    configPath,
    `version: 1
channels:
  - key: tg-yaml
    name: YAML Telegram
    type: TELEGRAM
    chat_id: "-100112233"
    bot_token: \${TG_BOT_TOKEN}
  - key: slack-yaml
    name: YAML Slack
    type: SLACK
    url: \${SLACK_WEBHOOK_URL}
  - key: discord-yaml
    name: YAML Discord
    type: DISCORD
    url: \${DISCORD_WEBHOOK_URL}
monitors:
  - key: ssl-with-ca
    name: SSL With CA
    type: SSL
    host: localhost
    port: 443
    ca_file: ./ca.pem
    interval_seconds: 60
  - key: http-ok
    name: HTTP OK
    type: HTTP
    url: ${target.url}
    interval_seconds: 10
    timeout_ms: 2000
`,
  );

  const parsed = await readConfigFile(configPath, 'run');
  assert.equal(parsed.channels.length, 3);
  const sslMonitor = parsed.monitors.find((m) => m.key === 'ssl-with-ca');
  assert.equal(sslMonitor?.config.type, 'SSL');
  if (sslMonitor?.config.type === 'SSL') {
    assert.match(sslMonitor.config.ca ?? '', /BEGIN CERTIFICATE/);
  }
  assert.equal(parsed.requiresSecretKey, true);

  // Verify --quiet on koru run suppresses per-check logs while keeping lifecycle events.
  const quietConfig = join(fixture.directory, 'quiet.yml');
  writeFileSync(
    quietConfig,
    `version: 1
monitors:
  - key: http-quiet
    name: HTTP Quiet
    type: HTTP
    url: ${target.url}
    interval_seconds: 5
    timeout_ms: 2000
`,
  );
  const dataDir = join(fixture.directory, 'quiet-data');
  const signals = new EventEmitter();
  const lines: string[] = [];
  const runPromise = runContinuous(
    ['--config', quietConfig, '--data-dir', dataDir, '--quiet', '--json'],
    {
      signals,
      stdout: {
        write: (chunk) => {
          for (const line of chunk.split('\n').filter(Boolean)) {
            lines.push(line);
          }
          const parsedLine = JSON.parse(chunk.trim()) as { event?: string };
          if (parsedLine.event === 'state') {
            signals.emit('SIGINT');
          }
        },
      },
      stderr: { write: () => undefined },
    },
  );
  assert.equal(await runPromise, 0);
  const events = lines.map((l) => (JSON.parse(l) as { event: string }).event);
  assert.ok(events.includes('started'));
  assert.ok(events.includes('state'));
  assert.ok(events.includes('stopped'));
  assert.ok(!events.includes('check'));
});
