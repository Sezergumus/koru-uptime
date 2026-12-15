// Proves YAML validation is strict, side-effect free, and never echoes configured values.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ConfigError,
  MAX_CONFIG_BYTES,
  parseConfig,
} from '../src/core/config.ts';
import { ephemeralTestToken } from './helpers.ts';

const VALID = `
version: 1
defaults:
  interval_seconds: 30
  timeout_ms: 5000
retention:
  raw_hours: 48
monitors:
  - key: api-health
    name: API health
    type: HTTP
    url: https://example.com/health
    expected_status: 200
    contains: ok
  - key: postgres
    name: Postgres
    type: TCP
    host: 127.0.0.1
    port: 5432
    interval_seconds: 10
    timeout_ms: 2000
  - key: public-dns
    name: Public DNS
    type: DNS
    host: example.com
  - key: api-certificate
    name: API certificate
    type: SSL
    host: example.com
    port: 443
    warn_days: 21
`;

function issuesOf(source: string) {
  try {
    parseConfig(source);
  } catch (error) {
    assert.ok(error instanceof ConfigError);
    return error.issues;
  }
  assert.fail('Expected the configuration to be rejected.');
}

function withMonitor(fields: string, header = 'version: 1\n') {
  return `${header}monitors:\n  - key: m\n    name: M\n${fields
    .split('\n')
    .map((line) => `    ${line}`)
    .join('\n')}\n`;
}

test('a valid file maps every monitor type with defaults, overrides, and retention', () => {
  const config = parseConfig(VALID);
  assert.deepEqual(config.retention, {
    rawHours: 48,
    hourlyDays: 30,
    dailyDays: 400,
  });
  assert.deepEqual(
    config.monitors.map((monitor) => [
      monitor.key,
      monitor.config.type,
      monitor.intervalSeconds,
      'timeoutMs' in monitor.config ? monitor.config.timeoutMs : undefined,
      monitor.failureThreshold,
      monitor.recoveryThreshold,
      monitor.source,
    ]),
    [
      ['api-health', 'HTTP', 30, 5000, 3, 2, 'yaml'],
      ['postgres', 'TCP', 10, 2000, 3, 2, 'yaml'],
      ['public-dns', 'DNS', 30, 5000, 3, 2, 'yaml'],
      ['api-certificate', 'SSL', 30, 5000, 3, 2, 'yaml'],
    ],
  );
  assert.deepEqual(config.monitors[0]?.config, {
    type: 'HTTP',
    timeoutMs: 5000,
    url: 'https://example.com/health',
    expectedStatus: 200,
    contains: 'ok',
  });
  assert.deepEqual(config.monitors[2]?.config, {
    type: 'DNS',
    timeoutMs: 5000,
    host: 'example.com',
    record: 'A',
  });
  assert.equal(
    (config.monitors[3]?.config as { warnDays: number } | undefined)?.warnDays,
    21,
  );
});

test('an empty monitor list is valid and omitted sections use documented defaults', () => {
  const config = parseConfig('version: 1\nmonitors: []\n');
  assert.deepEqual(config.monitors, []);
  assert.deepEqual(config.retention, {
    rawHours: 24,
    hourlyDays: 30,
    dailyDays: 400,
  });
});

test('structural errors report paths without echoing values', () => {
  const secret = ephemeralTestToken('cfg');
  const issues = issuesOf(`version: 2
surprise: ${secret}
defaults:
  interval_seconds: ${secret}
retention:
  raw_hours: 0
monitors:
  - key: bad key
    name: ${secret}
    type: FTP
`);
  const paths = issues.map((issue) => issue.path);
  assert.ok(paths.includes('version'));
  assert.ok(paths.includes('surprise'));
  assert.ok(paths.includes('defaults.interval_seconds'));
  assert.ok(paths.includes('retention.raw_hours'));
  assert.ok(paths.includes('monitors[0].type'));
  assert.ok(!JSON.stringify(issues).includes(secret));
});

test('unknown top-level, default, and monitor fields are rejected', () => {
  assert.deepEqual(
    issuesOf(
      withMonitor(
        'type: TCP\nhost: h\nport: 1\nmode: PAUSED',
        'version: 1\nsurprise_top: []\n',
      ),
    ).map((issue) => issue.path),
    ['surprise_top', 'monitors[0].mode'],
  );
  assert.deepEqual(
    issuesOf(
      withMonitor(
        'type: HTTP\nurl: https://example.com/\nheaders:\n  Authorization: literal-secret',
      ),
    ).map((issue) => issue.path),
    ['monitors[0].headers.Authorization'],
  );
  assert.deepEqual(
    issuesOf('version: 1\ndefaults:\n  nope: 1\nmonitors: []\n').map(
      (issue) => issue.path,
    ),
    ['defaults.nope'],
  );
});

test('fields from another monitor type are rejected', () => {
  assert.deepEqual(
    issuesOf(
      withMonitor('type: TCP\nhost: h\nport: 1\nurl: https://x.test/'),
    ).map((issue) => issue.path),
    ['monitors[0].url'],
  );
});

test('heartbeat monitors fail validation for koru run', () => {
  const [issue] = issuesOf(withMonitor('type: HEARTBEAT'));
  assert.equal(issue?.path, 'monitors[0].type');
  assert.match(issue?.message ?? '', /not supported by koru run/);
});

test('duplicate monitor keys and duplicate YAML mapping keys are rejected', () => {
  const duplicate = `version: 1
monitors:
  - { key: a, name: A, type: TCP, host: h, port: 1 }
  - { key: a, name: B, type: TCP, host: h, port: 2 }
`;
  assert.deepEqual(
    issuesOf(duplicate).map((issue) => [issue.path, issue.message]),
    [['monitors[1].key', 'Monitor key is duplicated.']],
  );
  const [issue] = issuesOf('version: 1\nversion: 1\nmonitors: []\n');
  assert.equal(issue?.message, 'Duplicate mapping key.');
  assert.match(issue?.path ?? '', /^line 2/);
});

test('aliases, anchors, merge keys, tags, and multiple documents are rejected', () => {
  for (const source of [
    'version: 1\nmonitors: []\nx: &a 1\ny: *a\n',
    'version: 1\nmonitors: []\n---\nversion: 1\n',
    'version: 1\nmonitors: !!binary []\n',
    'version: 1\nmonitors: [\n',
  ]) {
    assert.throws(() => parseConfig(source), ConfigError);
  }
  const [alias] = issuesOf('base: &a {key: a}\nversion: 1\nmonitors: [*a]\n');
  assert.equal(alias?.message, 'YAML aliases and anchors are not supported.');
});

test('syntax diagnostics never include source text', () => {
  const secret = ephemeralTestToken('syntax');
  const issues = issuesOf(`version: 1\nmonitors: [${secret}: : :]\n"${secret}`);
  assert.ok(issues.length > 0);
  assert.ok(!JSON.stringify(issues).includes(secret));
});

test('oversized, non-mapping, and empty files are rejected', () => {
  assert.throws(
    () => parseConfig('#'.repeat(MAX_CONFIG_BYTES + 1)),
    ConfigError,
  );
  assert.throws(() => parseConfig('- a\n'), ConfigError);
  assert.throws(() => parseConfig(''), ConfigError);
});

test('timeouts must be shorter than the interval and thresholds are bounded', () => {
  assert.match(
    issuesOf(
      withMonitor(
        'type: TCP\nhost: h\nport: 1\ninterval_seconds: 5\ntimeout_ms: 5000',
      ),
    )[0]?.message ?? '',
    /shorter than the monitor interval/,
  );
  assert.deepEqual(
    issuesOf(
      withMonitor(
        'type: TCP\nhost: h\nport: 70000\nfailure_threshold: 0\nrecovery_threshold: 1.5',
      ),
    ).map((issue) => issue.path),
    [
      'monitors[0].failure_threshold',
      'monitors[0].recovery_threshold',
      'monitors[0].port',
    ],
  );
});

test('numbers must be real integers, not strings or floats', () => {
  assert.deepEqual(
    issuesOf(withMonitor('type: TCP\nhost: h\nport: "5432"')).map(
      (issue) => issue.path,
    ),
    ['monitors[0].port'],
  );
});

test('URL credentials, fragments, and unsupported protocols are rejected via storage rules', () => {
  for (const url of [
    'https://user:pass@example.com/',
    'ftp://example.com/',
    'https://example.com/#frag',
  ]) {
    const issues = issuesOf(withMonitor(`type: HTTP\nurl: ${url}`));
    assert.equal(issues[0]?.path, 'monitors[0]');
    assert.ok(!JSON.stringify(issues).includes('pass'));
  }
});

test('environment references and credential-looking URL queries are validated', () => {
  const disallowed = issuesOf(
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the YAML must contain a literal reference.
    withMonitor('type: TCP\nhost: ${HOST_NAME}\nport: 5432'),
  );
  assert.equal(disallowed[0]?.path, 'monitors[0].host');
  assert.match(disallowed[0]?.message ?? '', /Environment references/);
  const allowed = parseConfig(
    withMonitor(
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the YAML must contain a literal reference.
      'type: HTTP\nurl: https://example.com/h?token=${API_TOKEN}\nheaders:\n  Authorization: Bearer ${API_TOKEN}',
    ),
  );
  assert.equal(allowed.requiresSecretKey, true);
  assert.equal(
    allowed.monitorSecrets.m?.headerTemplates?.Authorization,
    // biome-ignore lint/suspicious/noTemplateCurlyInString: verifying preserved reference.
    'Bearer ${API_TOKEN}',
  );
  const literal = 'abc123literal';
  const query = issuesOf(
    withMonitor(`type: HTTP\nurl: https://example.com/h?api_key=${literal}`),
  );
  assert.equal(query[0]?.path, 'monitors[0].url');
  assert.ok(!JSON.stringify(query).includes(literal));
  assert.ok(
    parseConfig(withMonitor('type: HTTP\nurl: https://example.com/h?page=2'))
      .monitors[0],
  );
});

test('DNS options are validated against the record family', () => {
  assert.equal(
    issuesOf(
      withMonitor(
        'type: DNS\nhost: example.com\nrecord: A\nexpected_address: "::1"',
      ),
    )[0]?.path,
    'monitors[0]',
  );
  assert.deepEqual(
    issuesOf(withMonitor('type: DNS\nhost: example.com\nrecord: MX')).map(
      (issue) => issue.path,
    ),
    ['monitors[0].record'],
  );
});

test('more than 1000 monitors are rejected', () => {
  const lines = Array.from(
    { length: 1001 },
    (_, index) =>
      `  - { key: m${index}, name: M, type: TCP, host: h, port: 1 }`,
  ).join('\n');
  assert.deepEqual(
    issuesOf(`version: 1\nmonitors:\n${lines}\n`).map((issue) => issue.path),
    ['monitors'],
  );
});
