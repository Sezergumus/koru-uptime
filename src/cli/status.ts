// Implements koru status: queries sanitized monitor and engine state via the authenticated HTTP API.
import { parseArgs } from 'node:util';
import { UsageError } from './arguments.ts';
import { resolveCommandEnvironment } from './envFile.ts';

export async function runStatus(
  args: string[],
  dependencies: {
    readonly environment?: NodeJS.ProcessEnv;
    readonly stdout?: { write(chunk: string): unknown };
    readonly stderr?: { write(chunk: string): unknown };
    readonly fetchFn?: typeof fetch;
  } = {},
): Promise<number> {
  const stdout = dependencies.stdout ?? process.stdout;
  const stderr = dependencies.stderr ?? process.stderr;
  const fetchFn = dependencies.fetchFn ?? fetch;

  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs({
      args,
      allowPositionals: false,
      strict: true,
      options: {
        url: { type: 'string' },
        token: { type: 'string' },
        'env-file': { type: 'string' },
        json: { type: 'boolean' },
      },
    });
  } catch {
    throw new UsageError('Invalid status options. Run koru --help for usage.');
  }

  const envFile =
    typeof parsed.values['env-file'] === 'string' &&
    parsed.values['env-file'] !== ''
      ? parsed.values['env-file']
      : undefined;
  const environment = resolveCommandEnvironment({
    ...(envFile !== undefined ? { envFile, hasExplicitEnvFile: true } : {}),
    injectedEnvironment: dependencies.environment,
  });

  const baseUrlRaw =
    typeof parsed.values.url === 'string' && parsed.values.url !== ''
      ? parsed.values.url
      : (environment.KORU_URL ?? 'http://127.0.0.1:3000');
  let baseUrl: URL;
  try {
    baseUrl = new URL(baseUrlRaw);
  } catch {
    throw new UsageError(
      'status --url must be a valid http:// or https:// URL.',
    );
  }
  const token =
    typeof parsed.values.token === 'string' && parsed.values.token !== ''
      ? parsed.values.token
      : environment.KORU_API_TOKEN;
  if (!token) {
    stderr.write(
      'koru: KORU_API_TOKEN or --token is required to query koru status.\n',
    );
    return 2;
  }

  const headers = {
    authorization: `Bearer ${token}`,
    accept: 'application/json',
  };

  try {
    const signal = AbortSignal.timeout(10_000);
    const [monitorsRes, telemetryRes] = await Promise.all([
      fetchFn(new URL('/api/monitors', baseUrl), { headers, signal }),
      fetchFn(new URL('/api/telemetry', baseUrl), { headers, signal }),
    ]);
    if (!monitorsRes.ok || !telemetryRes.ok) {
      const code = !monitorsRes.ok ? monitorsRes.status : telemetryRes.status;
      stderr.write(`koru: Management API request failed (HTTP ${code}).\n`);
      return 1;
    }
    const monitorsBody = (await monitorsRes.json()) as {
      monitors: {
        key: string;
        name: string;
        mode: string;
        health: string;
        latestLatencyMs: number | null;
        config: { type: string };
      }[];
      nowEpoch: number;
    };
    const telemetry = (await telemetryRes.json()) as {
      version: string;
      rssMb: number;
      schemaVersion: number;
    };

    if (parsed.values.json) {
      stdout.write(
        `${JSON.stringify({
          nowEpoch: monitorsBody.nowEpoch,
          telemetry,
          monitors: monitorsBody.monitors.map((m) => ({
            key: m.key,
            name: m.name,
            type: m.config.type,
            mode: m.mode,
            health: m.health,
            latestLatencyMs: m.latestLatencyMs,
          })),
        })}\n`,
      );
      return 0;
    }

    stdout.write(
      `Koru ${telemetry.version} · schema v${telemetry.schemaVersion} · RSS ${telemetry.rssMb.toFixed(1)} MB · ${monitorsBody.monitors.length} monitors\n`,
    );
    for (const m of monitorsBody.monitors) {
      const latency =
        m.latestLatencyMs === null ? '-' : `${Math.round(m.latestLatencyMs)}ms`;
      stdout.write(
        `  ${m.key.padEnd(24)} ${m.config.type.padEnd(10)} ${m.mode.padEnd(12)} ${m.health.padEnd(9)} ${latency}\n`,
      );
    }
    return 0;
  } catch {
    stderr.write(
      'koru: Unable to connect to the Koru management API. Verify --url and that koru serve is running.\n',
    );
    return 1;
  }
}
