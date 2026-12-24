// Verifies authenticated koru serve APIs, Origin/CSRF, YAML 409 guards, heartbeats, public /status sanitization, and koru status.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { runServe } from '../src/cli/serve.ts';
import { runSetup } from '../src/cli/setup.ts';
import { runStatus } from '../src/cli/status.ts';
import { renderBadgeSvg } from '../src/server/badge.ts';
import { renderMetrics } from '../src/server/metrics.ts';
import { ephemeralTestToken, httpFixture } from './helpers.ts';
import { nodeScript, temporaryStorage } from './storageHelpers.ts';

test('koru serve enforces auth, Origin checks, YAML 409 guards, heartbeats, sanitized /status, and koru status', async (t) => {
  const fixture = temporaryStorage(t);
  const dataDir = join(fixture.directory, 'data');
  const configPath = join(fixture.directory, 'koru.yml');
  const target = await httpFixture(t, (_req, res) => {
    res.writeHead(200);
    res.end('ok');
  });

  writeFileSync(
    configPath,
    `version: 1
channels:
  - key: console-ops
    name: Console Ops
    type: CONSOLE
monitors:
  - key: yaml-api
    name: Public API Health
    type: HTTP
    url: ${target.url}/?token=\${API_SECRET}
    published: true
    project: Core
    group: API
    interval_seconds: 10
    timeout_ms: 2000
    channels:
      - console-ops
  - key: yaml-private
    name: Private Admin Probe
    type: HTTP
    url: ${target.url}/internal-admin
    published: false
    project: Internal
    group: Admin
    interval_seconds: 10
    timeout_ms: 2000
`,
  );

  // First admin setup via local CLI.
  const adminPass = ephemeralTestToken('admin');
  const setupOut: string[] = [];
  const setupCode = await runSetup(
    ['--data-dir', dataDir, '--username', 'admin'],
    {
      password: adminPass,
      stdout: { write: (s) => setupOut.push(s) },
      stderr: { write: () => undefined },
    },
  );
  assert.equal(setupCode, 0);
  assert.match(setupOut.join(''), /Configured admin user "admin"/);

  const logs: string[] = [];
  const signals = new EventEmitter();
  let readyUrl = '';
  let resolveReady: () => void = () => {};
  const readyPromise = new Promise<void>((resolve) => {
    resolveReady = resolve;
  });

  const apiToken = ephemeralTestToken('ci-api');
  const apiSecret = ephemeralTestToken('query');
  const secretKey = randomBytes(32).toString('base64');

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
      '--json',
    ],
    {
      stdout: { write: (line) => logs.push(line) },
      stderr: { write: (line) => logs.push(line) },
      signals,
      cookieSecure: false,
      environment: {
        KORU_SECRET_KEY: secretKey,
        API_SECRET: apiSecret,
        KORU_API_TOKEN: apiToken,
      },
      engine: { initialSpreadMs: 0, jitter: 0 },
      onReady: (info) => {
        readyUrl = info.url;
        resolveReady();
      },
    },
  );

  await readyPromise;

  try {
    // 1. Healthz and unauthenticated guards.
    const healthz = await fetch(`${readyUrl}/healthz`);
    assert.equal(healthz.status, 200);
    assert.equal(((await healthz.json()) as { ok: boolean }).ok, true);

    const unauthWorkspace = await fetch(`${readyUrl}/api/workspace`);
    assert.equal(unauthWorkspace.status, 401);

    // 2. Session login requires matching Origin and valid credentials.
    const badOriginLogin = await fetch(`${readyUrl}/api/auth/login`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: 'https://evil.example',
      },
      body: JSON.stringify({
        username: 'admin',
        password: adminPass,
      }),
    });
    assert.equal(badOriginLogin.status, 403);

    const badPassLogin = await fetch(`${readyUrl}/api/auth/login`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: readyUrl,
      },
      body: JSON.stringify({ username: 'admin', password: 'wrong-password' }),
    });
    assert.equal(badPassLogin.status, 401);

    const loginRes = await fetch(`${readyUrl}/api/auth/login`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: readyUrl,
      },
      body: JSON.stringify({
        username: 'admin',
        password: adminPass,
      }),
    });
    assert.equal(loginRes.status, 200);
    const cookieHeader = loginRes.headers.get('set-cookie') ?? '';
    assert.match(cookieHeader, /koru_session=/);
    assert.match(cookieHeader, /HttpOnly/);
    assert.match(cookieHeader, /SameSite=Strict/);
    const sessionCookie = cookieHeader.split(';')[0] ?? '';

    // 3. Authenticated workspace fetch + YAML 409 guard + immediate check allowed.
    const wsRes = await fetch(`${readyUrl}/api/workspace`, {
      headers: { cookie: sessionCookie },
    });
    assert.equal(wsRes.status, 200);
    const ws = (await wsRes.json()) as {
      monitors: { key: string; source: string }[];
      channels: { key: string }[];
    };
    assert.equal(ws.monitors.length, 2);
    assert.equal(ws.channels.length, 1);

    const yamlPatch = await fetch(`${readyUrl}/api/monitors/yaml-api`, {
      method: 'PATCH',
      headers: {
        'content-type': 'application/json',
        cookie: sessionCookie,
        origin: readyUrl,
      },
      body: JSON.stringify({
        name: 'Hijack',
        config: { type: 'HTTP', url: 'https://example.com', timeoutMs: 1000 },
      }),
    });
    assert.equal(yamlPatch.status, 409);

    const yamlCheck = await fetch(`${readyUrl}/api/monitors/yaml-api/check`, {
      method: 'POST',
      headers: {
        cookie: sessionCookie,
        origin: readyUrl,
      },
    });
    assert.equal(yamlCheck.status, 202);

    // 4. Create UI HEARTBEAT monitor, test heartbeat endpoint & log redaction.
    const createHb = await fetch(`${readyUrl}/api/monitors`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: sessionCookie,
        origin: readyUrl,
      },
      body: JSON.stringify({
        key: 'ui-cron',
        name: 'UI Cron Job',
        project: 'Jobs',
        group: 'Cron',
        publishedOnStatusPage: true,
        config: {
          type: 'HEARTBEAT',
          expectedEverySeconds: 60,
          graceSeconds: 30,
        },
        failureThreshold: 1,
        recoveryThreshold: 1,
      }),
    });
    assert.equal(createHb.status, 201);
    const createdBody = (await createHb.json()) as {
      heartbeatToken?: string;
    };
    assert.ok(createdBody.heartbeatToken?.startsWith('khb_'));

    const hbOk = await fetch(
      `${readyUrl}/api/heartbeat/${createdBody.heartbeatToken}`,
      { method: 'POST' },
    );
    assert.equal(hbOk.status, 200);

    const hbBad = await fetch(
      `${readyUrl}/api/heartbeat/khb_invalid_token_xyz`,
      {
        method: 'POST',
      },
    );
    assert.equal(hbBad.status, 404);

    // 5. Public /api/public/status must exclude unpublished monitors and strip targets/tokens/secrets.
    const pubRes = await fetch(`${readyUrl}/api/public/status`);
    assert.equal(pubRes.status, 200);
    const pubText = await pubRes.text();
    const pubJson = JSON.parse(pubText) as {
      monitors: { key: string }[];
    };
    assert.deepEqual(pubJson.monitors.map((m) => m.key).sort(), [
      'ui-cron',
      'yaml-api',
    ]);
    assert.ok(!pubText.includes('127.0.0.1'));
    assert.ok(!pubText.includes(apiSecret));
    assert.ok(!pubText.includes(createdBody.heartbeatToken ?? ''));
    assert.ok(!pubText.includes('yaml-private'));

    // 6. koru status via Bearer API token works without SQLite.
    const statusOut: string[] = [];
    const statusCode = await runStatus(['--url', readyUrl, '--json'], {
      environment: { KORU_API_TOKEN: apiToken },
      stdout: { write: (s) => statusOut.push(s) },
      stderr: { write: () => undefined },
    });
    assert.equal(statusCode, 0);
    const statusPayload = JSON.parse(statusOut.join('')) as {
      monitors: { key: string }[];
    };
    assert.equal(statusPayload.monitors.length, 3);

    // Metrics need auth and never expose targets.
    assert.equal((await fetch(`${readyUrl}/metrics`)).status, 401);
    const metricsRes = await fetch(`${readyUrl}/metrics`, {
      headers: { authorization: `Bearer ${apiToken}` },
    });
    assert.equal(metricsRes.status, 200);
    assert.match(
      metricsRes.headers.get('content-type') ?? '',
      /^text\/plain; version=0\.0\.4/,
    );
    const metrics = await metricsRes.text();
    assert.match(metrics, /^# TYPE koru_monitor_up gauge$/m);
    assert.match(
      metrics,
      /^koru_monitor_active\{key="yaml-private",name="Private Admin Probe",project="Internal",type="HTTP"\} 1$/m,
    );
    assert.ok(!metrics.includes('127.0.0.1'));
    assert.ok(!metrics.includes(apiSecret));

    // Badges are public only for published monitors; others look nonexistent.
    const badgeRes = await fetch(`${readyUrl}/status/badge/yaml-api.svg`);
    assert.equal(badgeRes.status, 200);
    assert.match(badgeRes.headers.get('content-type') ?? '', /image\/svg\+xml/);
    assert.equal(
      badgeRes.headers.get('cross-origin-resource-policy'),
      'cross-origin',
    );
    assert.match(await badgeRes.text(), /Public API Health: up/);
    const hidden = await fetch(`${readyUrl}/status/badge/yaml-private.svg`);
    const missing = await fetch(`${readyUrl}/status/badge/nope.svg`);
    assert.equal(hidden.status, 404);
    assert.equal(missing.status, 404);
    assert.equal(await hidden.text(), await missing.text());

    // 7. Logout revokes session.
    const logoutRes = await fetch(`${readyUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { cookie: sessionCookie, origin: readyUrl },
    });
    assert.equal(logoutRes.status, 200);
    const afterLogout = await fetch(`${readyUrl}/api/workspace`, {
      headers: { cookie: sessionCookie },
    });
    assert.equal(afterLogout.status, 401);

    // 8. Private SSE stream delivers ready + live check events via Bearer token.
    const sseAbort = new AbortController();
    const sseRes = await fetch(`${readyUrl}/api/events`, {
      headers: { authorization: `Bearer ${apiToken}` },
      signal: sseAbort.signal,
    });
    assert.equal(sseRes.status, 200);
    assert.match(
      sseRes.headers.get('content-type') ?? '',
      /text\/event-stream/,
    );
    const reader = sseRes.body?.getReader();
    assert.ok(reader);
    const firstChunk = await reader.read();
    const firstText = Buffer.from(firstChunk.value ?? []).toString('utf8');
    assert.match(firstText, /event: ready/);
    sseAbort.abort();
    await reader.cancel().catch(() => undefined);
  } finally {
    signals.emit('SIGTERM');
    assert.equal(await servePromise, 0);
  }

  // Verify heartbeat tokens and API secrets never appear in server access logs.
  const combinedLogs = logs.join('\n');
  assert.ok(!combinedLogs.includes(apiSecret));
  assert.ok(!combinedLogs.includes('khb_invalid_token_xyz'));
  assert.match(combinedLogs, /\/api\/heartbeat\/\[REDACTED\]/);
});

test('metrics and badges escape monitor names', () => {
  const name = 'A "quoted" <b>&\\ name';
  const storage = {
    listMonitors: () => [
      {
        key: 'k',
        name,
        project: 'P',
        mode: 'PAUSED',
        config: { type: 'HTTP' },
      },
    ],
    getState: () => ({ health: 'DOWN' }),
    listChecks: () => [],
  } as unknown as Parameters<typeof renderMetrics>[0];
  const metrics = renderMetrics(storage, '1.0.0', 42);
  assert.ok(metrics.includes('name="A \\"quoted\\" <b>&\\\\ name"'));
  // A paused monitor must not report as down.
  assert.ok(!metrics.includes('koru_monitor_up'));
  const svg = renderBadgeSvg(name, 'up', 99.95);
  assert.ok(svg.includes('A &quot;quoted&quot; &lt;b&gt;&amp;'));
  assert.ok(!svg.includes('<b>'));
  assert.match(svg, /up 99\.95%/);
});

test('koru status does not import SQLite or Express', async (t) => {
  const fixture = temporaryStorage(t);
  const api = await httpFixture(t, (req, res) => {
    res.setHeader('content-type', 'application/json');
    if (req.url === '/api/monitors') {
      res.end(JSON.stringify({ monitors: [], nowEpoch: 1794000000 }));
      return;
    }
    res.end(
      JSON.stringify({
        version: '0.1.0',
        schemaVersion: 4,
        rssMb: 42.1,
      }),
    );
  });
  const entry = new URL('../src/cli/index.ts', import.meta.url).href;
  const result = await nodeScript(
    `
    import { registerHooks } from 'node:module';
    registerHooks({ resolve(specifier, context, nextResolve) {
      if (specifier.includes('better-sqlite3') || specifier === 'express') {
        throw new Error('koru status must not load SQLite or Express.');
      }
      return nextResolve(specifier, context);
    }});
    process.argv = [process.execPath, ${JSON.stringify(entry)}, 'status', '--url', process.argv[1], '--token', 't123', '--json'];
    await import(${JSON.stringify(entry)});
  `,
    [api.url],
    { cwd: fixture.directory },
  );
  assert.equal(result.stderr, '');
  assert.equal(JSON.parse(result.stdout).telemetry.schemaVersion, 4);
});

test('koru serve --headless serves JSON on /status and DEMO_MODE rejects mutations with 403', async (t) => {
  const fixture = temporaryStorage(t);
  const dataDir = join(fixture.directory, 'data');
  const configPath = join(fixture.directory, 'koru.yml');
  writeFileSync(configPath, 'version: 1\nmonitors: []\n');
  await runSetup(['--data-dir', dataDir, '--username', 'admin'], {
    password: ephemeralTestToken('demo'),
    stdout: { write: () => undefined },
    stderr: { write: () => undefined },
  });
  const signals = new EventEmitter();
  let readyUrl = '';
  let resolveReady: () => void = () => {};
  const ready = new Promise<void>((r) => {
    resolveReady = r;
  });
  const token = ephemeralTestToken('demo-api');
  const serve = runServe(
    [
      '--config',
      configPath,
      '--data-dir',
      dataDir,
      '--host',
      '127.0.0.1',
      '--port',
      '0',
      '--headless',
      '--demo',
      '--json',
    ],
    {
      stdout: { write: () => undefined },
      stderr: { write: () => undefined },
      signals,
      environment: { KORU_API_TOKEN: token },
      onReady: (info) => {
        readyUrl = info.url;
        resolveReady();
      },
    },
  );
  await ready;
  try {
    const statusRes = await fetch(`${readyUrl}/status`);
    assert.equal(statusRes.status, 200);
    assert.match(
      statusRes.headers.get('content-type') ?? '',
      /application\/json/,
    );
    const mutation = await fetch(`${readyUrl}/api/monitors`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        key: 'blocked',
        name: 'Blocked',
        config: { type: 'TCP', host: '127.0.0.1', port: 80, timeoutMs: 500 },
      }),
    });
    assert.equal(mutation.status, 403);
  } finally {
    signals.emit('SIGTERM');
    assert.equal(await serve, 0);
  }
});

test('src/core remains strictly independent of server, express, and UI code', () => {
  const coreRoot = new URL('../src/core', import.meta.url);
  const stack = [coreRoot];
  const files: URL[] = [];
  while (stack.length > 0) {
    const dir = stack.pop();
    if (!dir) break;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const next = new URL(`${dir.href}/${entry.name}`);
      if (entry.isDirectory()) {
        stack.push(next);
      } else if (entry.name.endsWith('.ts')) {
        files.push(next);
      }
    }
  }
  assert.ok(files.length >= 10);
  for (const file of files) {
    const source = readFileSync(file, 'utf8');
    assert.ok(
      !/from\s+['"]express['"]|from\s+['"][^'"]*server\/|from\s+['"][^'"]*client\//.test(
        source,
      ),
      `${file.pathname} must not import server, express, or client modules.`,
    );
    assert.ok(
      !/from\s+['"]nodemailer['"]/.test(source),
      `${file.pathname} must lazy-load nodemailer dynamically instead of importing at top level.`,
    );
  }
});
