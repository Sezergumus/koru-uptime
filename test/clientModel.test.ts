// Verifies client time-weighted uptime math, YAML/CLI snippet generation, and public status sanitization.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildKoruFaviconDataUri,
  buildKoruFaviconSvg,
  KORU_BRAND,
  resolveStateHex,
} from '../src/client/brand.ts';
import {
  computeBucketUptimePct,
  computeCoverageGapSeconds,
  computeDegradedSharePct,
  computeTimeWeightedUptimePct,
  formatCleanTarget,
  formatUptimePct,
  toFullKoruYaml,
  toHeartbeatCurlSnippet,
  toKoruCheckCommand,
  toKoruYamlSnippet,
  toPublicStatusSnapshot,
} from '../src/client/formatters.ts';
import {
  createStressMonitors,
  INITIAL_ENGINE_TELEMETRY,
  INITIAL_INCIDENTS,
  INITIAL_MONITORS,
  MOCK_NOW_EPOCH,
} from '../src/client/mock-data.ts';

test('time-weighted uptime excludes unobserved, unknown, paused, and maintenance periods and returns null on empty denominator', () => {
  const emptyBucket = {
    seconds: {
      UP: 0,
      DEGRADED: 0,
      DOWN: 0,
      UNKNOWN: 1200,
      UNOBSERVED: 80000,
      PAUSED: 3600,
      MAINTENANCE: 1600,
      ARCHIVED: 0,
    },
  };
  assert.equal(computeBucketUptimePct(emptyBucket.seconds), null);
  assert.equal(computeTimeWeightedUptimePct([emptyBucket]), null);
  assert.equal(
    formatUptimePct(computeTimeWeightedUptimePct([emptyBucket])),
    '-',
  );
  assert.equal(computeCoverageGapSeconds([emptyBucket]), 86400);

  const mixedBucket = {
    seconds: {
      UP: 900,
      DEGRADED: 50,
      DOWN: 50,
      UNKNOWN: 0,
      UNOBSERVED: 0,
      PAUSED: 5000,
      MAINTENANCE: 5000,
      ARCHIVED: 0,
    },
  };
  assert.equal(computeBucketUptimePct(mixedBucket.seconds), 90);
  assert.equal(computeDegradedSharePct([mixedBucket]), 5);
  assert.equal(
    formatUptimePct(computeTimeWeightedUptimePct([mixedBucket])),
    '90.00%',
  );
});

test('public status snapshot strips private targets, internal IPs, ports, and heartbeat tokens', () => {
  const snapshot = toPublicStatusSnapshot(
    INITIAL_MONITORS,
    INITIAL_INCIDENTS,
    MOCK_NOW_EPOCH,
  );
  assert.equal(snapshot.overallState, 'OUTAGE');
  assert.ok(snapshot.monitors.length > 0);
  assert.ok(
    snapshot.monitors.every(
      (m) =>
        INITIAL_MONITORS.find((item) => item.key === m.key)
          ?.publishedOnStatusPage === true,
    ),
  );

  const serialized = JSON.stringify(snapshot);
  assert.equal(serialized.includes('https://'), false);
  assert.equal(serialized.includes('10.0.'), false);
  assert.equal(serialized.includes('5432'), false);
  assert.equal(serialized.includes('6379'), false);
  assert.equal(serialized.includes('hb_example_'), false);
  assert.equal(serialized.includes('expected_status'), false);
});

test('YAML, CLI check, and heartbeat curl generators produce valid developer snippets', () => {
  const httpMonitor = INITIAL_MONITORS[0];
  assert.ok(httpMonitor);
  const yaml = toKoruYamlSnippet(httpMonitor);
  assert.match(yaml, /key: billing-webhook-worker/);
  assert.match(yaml, /type: HTTP/);
  assert.match(yaml, /expected_status: 200/);

  const fullYaml = toFullKoruYaml(
    INITIAL_MONITORS,
    INITIAL_ENGINE_TELEMETRY.retention,
  );
  assert.match(fullYaml, /^version: 1/m);
  assert.match(fullYaml, /raw_hours: 24/);

  const checkCmd = toKoruCheckCommand(httpMonitor);
  assert.ok(checkCmd);
  assert.match(
    checkCmd,
    /^koru check https:\/\/billing\.internal\.acme\.dev\/webhooks\/health --status 200/,
  );

  const heartbeatMonitor = INITIAL_MONITORS.find(
    (m) => m.config.type === 'HEARTBEAT',
  );
  assert.ok(heartbeatMonitor);
  assert.equal(toKoruCheckCommand(heartbeatMonitor), null);
  const curl = toHeartbeatCurlSnippet(
    heartbeatMonitor,
    'https://koru.acme.dev',
  );
  assert.ok(curl);
  assert.match(
    curl.pingCommand,
    /POST https:\/\/koru\.acme\.dev\/api\/heartbeat\/hb_example_/,
  );
  assert.match(curl.failCommand, /\/fail$/);
});

test('stress dataset generator builds 220 monitors with 90 daily and 24 hourly roll-up buckets', () => {
  const monitors = createStressMonitors(220);
  assert.equal(monitors.length, 220);
  const sample = monitors[219];
  assert.ok(sample);
  assert.equal(sample.dailyRollups.length, 90);
  assert.equal(sample.hourlyRollups.length, 24);
});

test('clean target formatter strips HTTP scheme noise and projects group multiple monitored paths', () => {
  const httpMonitor = INITIAL_MONITORS[0];
  assert.ok(httpMonitor);
  assert.equal(
    formatCleanTarget(httpMonitor.config),
    'billing.internal.acme.dev/webhooks/health',
  );

  const storefrontPaths = INITIAL_MONITORS.filter(
    (m) => m.project === 'Storefront & Checkout',
  );
  assert.ok(storefrontPaths.length >= 4);
});

test('brand identity helpers encode semantic health state into SVG favicon URIs', () => {
  assert.equal(KORU_BRAND.name, 'Koru');
  assert.equal(KORU_BRAND.tagline, 'Quiet until something breaks.');

  const upSvg = buildKoruFaviconSvg('UP');
  const downSvg = buildKoruFaviconSvg('DOWN');
  assert.ok(upSvg.includes(KORU_BRAND.spiralPath));
  assert.ok(upSvg.includes(resolveStateHex('UP')));
  assert.ok(downSvg.includes(resolveStateHex('DOWN')));
  assert.notEqual(upSvg, downSvg);

  const uri = buildKoruFaviconDataUri('DEGRADED');
  assert.match(uri, /^data:image\/svg\+xml,/);
  assert.ok(decodeURIComponent(uri).includes(resolveStateHex('DEGRADED')));
});
