// Verifies Phase 2 crypto envelopes, outbox atomicity, webhook/SMTP/console delivery, and heartbeat expiry.
import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { parseConfig } from '../src/core/config.ts';
import { syncYamlConfiguration } from '../src/core/configSync.ts';
import {
  decryptSecret,
  encryptSecret,
  generateToken,
  hashPassword,
  hashToken,
  parseSecretKey,
  timingSafeTokenEqual,
  verifyPassword,
} from '../src/core/crypto.ts';
import { MonitoringEngine } from '../src/core/engine.ts';
import {
  NotificationDispatcher,
  resolveRuntimeMonitor,
} from '../src/core/notifier.ts';
import { FakeRuntime } from './fakeRuntime.ts';
import { httpFixture } from './helpers.ts';
import {
  confirmedDown,
  confirmedUp,
  down,
  temporaryStorage,
  up,
} from './storageHelpers.ts';

function secretKeyBase64(): string {
  return randomBytes(32).toString('base64');
}

test('AES-256-GCM envelopes, scrypt passwords, and timing-safe tokens enforce integrity', () => {
  const rawKey = secretKeyBase64();
  const key = parseSecretKey(rawKey);
  assert.throws(() => parseSecretKey(undefined), {
    code: 'SECRET_KEY_INVALID',
  });
  assert.throws(() => parseSecretKey('too-short'), {
    code: 'SECRET_KEY_INVALID',
  });

  const envelope = encryptSecret(
    'Bearer super-secret',
    key,
    'monitor:api:headers',
  );
  assert.ok(envelope.startsWith('v1:'));
  assert.equal(
    decryptSecret(envelope, key, 'monitor:api:headers'),
    'Bearer super-secret',
  );
  assert.throws(() => decryptSecret(envelope, key, 'monitor:other:headers'), {
    code: 'SECRET_DECRYPT_FAILED',
  });
  assert.throws(
    () => decryptSecret(envelope, randomBytes(32), 'monitor:api:headers'),
    { code: 'SECRET_DECRYPT_FAILED' },
  );

  const pwHash = hashPassword('correct-horse-battery');
  assert.ok(pwHash.startsWith('scrypt$v1$'));
  assert.equal(verifyPassword('correct-horse-battery', pwHash), true);
  assert.equal(verifyPassword('wrong-password', pwHash), false);

  const tok = generateToken(24);
  assert.equal(timingSafeTokenEqual(tok, tok), true);
  assert.equal(timingSafeTokenEqual(tok, `${tok}x`), false);
  assert.equal(hashToken(tok).length, 64);
});

test('YAML channels, ${ENV} references, encrypted storage, and heartbeat mode validation work end to end', (t) => {
  const fixture = temporaryStorage(t);
  const keyRaw = secretKeyBase64();
  const yaml = `
version: 1
channels:
  - key: ops-hook
    name: Ops Webhook
    type: WEBHOOK
    url: https://hooks.example.test/notify
    secret: \${HOOK_SECRET}
    headers:
      Authorization: Bearer \${HOOK_TOKEN}
  - key: ops-mail
    name: Ops Mail
    type: SMTP
    host: mail.example.test
    port: 587
    from: koru@example.test
    to:
      - oncall@example.test
    username: \${SMTP_USER}
    password: \${SMTP_PASS}
  - key: ops-console
    name: Console
    type: CONSOLE
monitors:
  - key: api-auth
    name: Authenticated API
    type: HTTP
    url: https://api.example.test/health?token=\${API_QUERY_TOKEN}
    headers:
      Authorization: Bearer \${API_HEADER_TOKEN}
    channels:
      - ops-hook
      - ops-console
  - key: nightly-cron
    name: Nightly Cron
    type: HEARTBEAT
    expected_every_seconds: 3600
    grace_seconds: 120
    published: true
    project: Batch
    group: Cron
    channels:
      - ops-mail
`;
  const parsed = parseConfig(yaml, { mode: 'serve' });
  assert.equal(parsed.channels.length, 3);
  assert.equal(parsed.monitors.length, 2);
  assert.equal(parsed.requiresSecretKey, true);

  assert.throws(
    () =>
      parseConfig(
        `version: 1\nmonitors:\n  - { key: a, name: A, type: TCP, host: 127.0.0.1, port: 80, channels: [missing] }\n`,
        { mode: 'serve' },
      ),
    (err: unknown) => err instanceof Error && err.name === 'ConfigError',
  );

  const db = fixture.open();
  const env = {
    KORU_SECRET_KEY: keyRaw,
    HOOK_SECRET: 'hook-hmac-secret',
    HOOK_TOKEN: 'hook-bearer-secret',
    SMTP_USER: 'mailer',
    SMTP_PASS: 'smtp-secret-pw',
    API_QUERY_TOKEN: 'query-secret',
    API_HEADER_TOKEN: 'header-secret',
  };

  const missingKeyDb = db;
  assert.throws(
    () =>
      syncYamlConfiguration(missingKeyDb, parsed, {
        env: { ...env, KORU_SECRET_KEY: undefined },
      }),
    { code: 'SECRET_KEY_INVALID' },
  );

  const sync = syncYamlConfiguration(db, parsed, { env });
  assert.deepEqual(sync.summary.created, ['api-auth', 'nightly-cron']);
  assert.ok(sync.heartbeatTokens['nightly-cron']?.startsWith('khb_'));

  const stored = db.getMonitor('api-auth');
  assert.ok(stored && stored.config.type === 'HTTP');
  assert.ok(!JSON.stringify(stored).includes('header-secret'));
  assert.ok(!JSON.stringify(stored).includes('query-secret'));

  const resolved = resolveRuntimeMonitor(db, stored, sync.secretKey);
  assert.equal(resolved.type, 'HTTP');
  assert.equal(
    resolved.url,
    'https://api.example.test/health?token=query-secret',
  );
  assert.deepEqual((resolved as { headers?: Record<string, string> }).headers, {
    Authorization: 'Bearer header-secret',
  });
});

test('commitTransition enqueues atomic outbox rows and dispatcher delivers signed webhooks, SMTP, and console alerts with retry', async (t) => {
  const fixture = temporaryStorage(t);
  const keyRaw = secretKeyBase64();
  const secretKey = parseSecretKey(keyRaw);
  const deliveries: {
    body: string;
    signature: string | undefined;
    deliveryKey: string | undefined;
  }[] = [];
  let failOnce = true;

  const webhook = await httpFixture(t, async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    if (failOnce) {
      failOnce = false;
      res.writeHead(502);
      res.end('upstream bad gateway');
      return;
    }
    deliveries.push({
      body: Buffer.concat(chunks).toString('utf8'),
      signature: req.headers['x-koru-signature-256'] as string | undefined,
      deliveryKey: req.headers['x-koru-delivery'] as string | undefined,
    });
    res.writeHead(200);
    res.end('ok');
  });

  const db = fixture.open();
  db.upsertChannel({
    key: 'hook',
    name: 'Hook',
    source: 'yaml',
    config: {
      type: 'WEBHOOK',
      url: webhook.url,
      hasSecret: true,
    },
  });
  db.setSecret('channel', 'hook', 'secret', 'wh-signing-secret', secretKey);

  const smtpCalls: {
    to: readonly string[];
    subject: string;
    password?: string;
  }[] = [];
  db.upsertChannel({
    key: 'mail',
    name: 'Mail',
    source: 'yaml',
    config: {
      type: 'SMTP',
      host: '127.0.0.1',
      port: 2525,
      secure: false,
      from: 'koru@example.test',
      to: ['ops@example.test'],
      username: 'user',
      hasPassword: true,
    },
  });
  db.setSecret('channel', 'mail', 'password', 'smtp-pw', secretKey);

  db.upsertChannel({
    key: 'term',
    name: 'Console',
    source: 'yaml',
    config: { type: 'CONSOLE' },
  });

  db.createMonitor({
    key: 'api',
    name: 'API',
    source: 'yaml',
    config: { type: 'TCP', host: '127.0.0.1', port: 8080, timeoutMs: 500 },
    channels: ['hook', 'mail', 'term'],
  });

  const clock = new FakeRuntime();
  const t0 = clock.wallTime();
  const downCommit = db.commitTransition('api', down(t0), confirmedDown(t0));
  assert.equal(downCommit.enqueuedOutbox?.length, 3);
  assert.equal(db.listOutbox().length, 3);

  const consoleLines: string[] = [];
  const dispatcher = new NotificationDispatcher(db, {
    secretKey,
    runtime: clock,
    consoleWriter: { write: (line) => consoleLines.push(line) },
    smtpSender: async (req) => {
      smtpCalls.push({
        to: req.to,
        subject: req.subject,
        ...(req.password !== undefined ? { password: req.password } : {}),
      });
    },
  });

  const firstRun = await dispatcher.deliverDue(t0);
  assert.equal(firstRun.delivered, 2);
  assert.equal(firstRun.retried, 1);
  assert.equal(smtpCalls.length, 1);
  assert.equal(smtpCalls[0]?.password, 'smtp-pw');
  assert.match(smtpCalls[0]?.subject ?? '', /DOWN: API \(api\)/);
  assert.equal(consoleLines.length, 1);

  const retrying = db.listOutbox().find((e) => e.channelKey === 'hook');
  assert.equal(retrying?.state, 'RETRYING');
  assert.equal(retrying?.attempts, 1);
  assert.ok(retrying?.nextRetryAt && retrying.nextRetryAt > t0);

  const secondRun = await dispatcher.deliverDue(t0 + 10);
  assert.equal(secondRun.delivered, 1);
  assert.equal(deliveries.length, 1);
  const expectedSig = `sha256=${createHmac('sha256', 'wh-signing-secret')
    .update(deliveries[0]?.body ?? '')
    .digest('hex')}`;
  assert.equal(deliveries[0]?.signature, expectedSig);
  assert.equal(
    deliveries[0]?.deliveryKey,
    `incident:${downCommit.openedIncident?.id}:opened:hook`,
  );

  const upCommit = db.commitTransition('api', up(t0 + 60), confirmedUp);
  assert.equal(upCommit.enqueuedOutbox?.length, 3);
  const thirdRun = await dispatcher.deliverDue(t0 + 60);
  assert.equal(thirdRun.delivered, 3);
});

test('MonitoringEngine triggers HEARTBEAT_MISSED after expected + grace and resets on incoming pulse', async (t) => {
  const fixture = temporaryStorage(t);
  const db = fixture.open();
  db.createMonitor({
    key: 'cron-job',
    name: 'Cron Job',
    source: 'ui',
    config: {
      type: 'HEARTBEAT',
      expectedEverySeconds: 10,
      graceSeconds: 5,
    },
    failureThreshold: 1,
    recoveryThreshold: 1,
  });

  const runtime = new FakeRuntime();
  const engine = new MonitoringEngine(db, {
    runtime,
    maintenance: false,
    buffer: { flushIntervalMs: 1 },
  });
  fixture.cleanup(async () => {
    const p = engine.shutdown();
    await runtime.advance(5000);
    await p;
  });

  const events: string[] = [];
  engine.on('stateChange', ({ key, state }) => {
    events.push(`${key}:${state.health}`);
  });

  engine.start();
  // Pulse before deadline keeps it UP.
  await runtime.advance(10_000);
  engine.recordHeartbeat('cron-job', false);
  await runtime.advance(5);
  assert.deepEqual(events, ['cron-job:UP']);

  // Advance past expected (10s) + grace (5s) = 15s without pulse -> HEARTBEAT_MISSED -> DOWN.
  await runtime.advance(15_000);
  assert.deepEqual(events, ['cron-job:UP', 'cron-job:DOWN']);
  assert.equal(db.getState('cron-job')?.health, 'DOWN');
  assert.equal(db.listChecks('cron-job')[0]?.result.status, 'DOWN');
});
