// Implements koru serve [--headless]: runs the engine, notifier, and authenticated HTTP/SSE server.
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { ConfigError } from '../core/config.ts';
import { syncYamlConfiguration } from '../core/configSync.ts';
import { parseSecretKey } from '../core/crypto.ts';
import { openDatabase } from '../core/db.ts';
import { type EngineOptions, MonitoringEngine } from '../core/engine.ts';
import { EngineError } from '../core/engineError.ts';
import {
  NotificationDispatcher,
  resolveRuntimeMonitor,
} from '../core/notifier.ts';
import { StorageError } from '../core/storageError.ts';
import { createKoruServerApp } from '../server/app.ts';
import type { Retention } from '../shared/rollupTypes.ts';
import { UsageError } from './arguments.ts';
import {
  parseOptionalConfigOptions,
  readConfigFile,
  reportConfigIssues,
} from './configFile.ts';
import { resolveCommandEnvironment } from './envFile.ts';
import { DEFAULT_DATA_DIRECTORY, engineOptions } from './run.ts';

type Writer = { write(chunk: string): unknown };
type SignalSource = {
  on(event: 'SIGINT' | 'SIGTERM', listener: () => void): unknown;
  off(event: 'SIGINT' | 'SIGTERM', listener: () => void): unknown;
};

export type ServeDependencies = {
  readonly stdout?: Writer;
  readonly stderr?: Writer;
  readonly signals?: SignalSource;
  readonly engine?: EngineOptions;
  readonly environment?: NodeJS.ProcessEnv;
  readonly interactive?: boolean;
  readonly cookieSecure?: boolean;
  readonly clientDistDir?: string;
  readonly cwd?: string;
  readonly onReady?: (info: {
    readonly port: number;
    readonly host: string;
    readonly url: string;
  }) => void;
};

const EXIT_FAILURE = 1;
const EXIT_CONFIGURATION = 2;
const DEFAULT_RETENTION: Retention = {
  rawHours: 24,
  hourlyDays: 30,
  dailyDays: 400,
};

export async function runServe(
  args: string[],
  dependencies: ServeDependencies = {},
): Promise<number> {
  const stdout = dependencies.stdout ?? process.stdout;
  const stderr = dependencies.stderr ?? process.stderr;
  const signals = dependencies.signals ?? process;
  const cwd = dependencies.cwd ?? process.cwd();

  const { options, values } = parseOptionalConfigOptions('serve', args, {
    'data-dir': { type: 'string' },
    'env-file': { type: 'string' },
    host: { type: 'string' },
    port: { type: 'string' },
    headless: { type: 'boolean' },
    'trust-proxy': { type: 'boolean' },
    demo: { type: 'boolean' },
    'tls-cert': { type: 'string' },
    'tls-key': { type: 'string' },
  });

  const envFile =
    typeof values['env-file'] === 'string' && values['env-file'] !== ''
      ? values['env-file']
      : undefined;
  const environment = resolveCommandEnvironment({
    ...(envFile !== undefined ? { envFile, hasExplicitEnvFile: true } : {}),
    injectedEnvironment: dependencies.environment,
    cwd,
  });

  const tlsCertPath =
    typeof values['tls-cert'] === 'string' && values['tls-cert'] !== ''
      ? values['tls-cert']
      : undefined;
  const tlsKeyPath =
    typeof values['tls-key'] === 'string' && values['tls-key'] !== ''
      ? values['tls-key']
      : undefined;
  if ((tlsCertPath && !tlsKeyPath) || (!tlsCertPath && tlsKeyPath)) {
    throw new UsageError(
      'serve requires both --tls-cert and --tls-key when enabling direct TLS.',
    );
  }
  let tlsCredentials: { cert: Buffer; key: Buffer } | undefined;
  if (tlsCertPath && tlsKeyPath) {
    try {
      tlsCredentials = {
        cert: readFileSync(tlsCertPath),
        key: readFileSync(tlsKeyPath),
      };
    } catch {
      throw new UsageError(
        'Unable to read --tls-cert or --tls-key PEM files. Check their paths and permissions.',
      );
    }
  }

  const dataDirectory =
    typeof values['data-dir'] === 'string' && values['data-dir'] !== ''
      ? values['data-dir']
      : DEFAULT_DATA_DIRECTORY;
  const host =
    typeof values.host === 'string' && values.host !== ''
      ? values.host
      : (environment.HOST ?? '127.0.0.1');
  const rawPort =
    typeof values.port === 'string' && values.port !== ''
      ? values.port
      : (environment.PORT ?? '3000');
  if (!/^\d+$/.test(rawPort)) {
    throw new UsageError('serve --port must be an integer from 0 to 65535.');
  }
  const port = Number(rawPort);
  if (!Number.isSafeInteger(port) || port < 0 || port > 65535) {
    throw new UsageError('serve --port must be an integer from 0 to 65535.');
  }

  const headless = values.headless === true;
  const trustProxy =
    values['trust-proxy'] === true || environment.KORU_TRUST_PROXY === 'true';
  const demoMode = values.demo === true || environment.DEMO_MODE === 'true';
  const json =
    options.json ||
    environment.LOG_FORMAT === 'json' ||
    (environment.LOG_FORMAT !== 'pretty' &&
      !(dependencies.interactive ?? process.stdout.isTTY === true));

  const log = (event: string, fields: Record<string, unknown> = {}) => {
    const time = new Date().toISOString();
    if (json) {
      stdout.write(`${JSON.stringify({ time, event, ...fields })}\n`);
    } else {
      const rest = Object.entries(fields)
        .filter(([, v]) => v !== undefined && v !== null)
        .map(([k, v]) => `${k}=${String(v)}`);
      stdout.write(`${[time, event.padEnd(8), ...rest].join(' ')}\n`);
    }
  };
  const fail = (error: unknown) => {
    const message =
      error instanceof StorageError || error instanceof EngineError
        ? error.message
        : 'Unexpected server error. Check configuration and retry.';
    stderr.write(`koru: ${message}\n`);
  };

  let resolvedConfigPath = options.configPath;
  if (!resolvedConfigPath) {
    const defaultConfigPath = resolve(cwd, 'koru.yml');
    if (
      existsSync(defaultConfigPath) &&
      lstatSync(defaultConfigPath).isFile()
    ) {
      resolvedConfigPath = defaultConfigPath;
    }
  }

  let config: Awaited<ReturnType<typeof readConfigFile>> | undefined;
  if (resolvedConfigPath) {
    try {
      config = await readConfigFile(resolvedConfigPath, 'serve');
    } catch (error) {
      if (!(error instanceof ConfigError)) throw error;
      reportConfigIssues(error, json, stdout, stderr);
      return EXIT_CONFIGURATION;
    }
  }

  let storage: ReturnType<typeof openDatabase>;
  try {
    storage = openDatabase(dataDirectory);
  } catch (error) {
    fail(error);
    return EXIT_FAILURE;
  }

  let summary: ReturnType<typeof syncYamlConfiguration>['summary'] = {
    created: [],
    updated: [],
    reactivated: [],
    archived: [],
    unchanged: 0,
  };
  let secretKey: Buffer | undefined;
  if (config) {
    try {
      const syncResult = syncYamlConfiguration(storage, config, {
        env: environment,
        secretKey: environment.KORU_SECRET_KEY,
      });
      summary = syncResult.summary;
      secretKey = syncResult.secretKey;
    } catch (error) {
      storage.close();
      if (error instanceof ConfigError) {
        reportConfigIssues(error, json, stdout, stderr);
        return EXIT_CONFIGURATION;
      }
      fail(error);
      return error instanceof StorageError &&
        (error.code === 'SOURCE_CONFLICT' ||
          error.code === 'SECRET_KEY_INVALID')
        ? EXIT_CONFIGURATION
        : EXIT_FAILURE;
    }
  } else if (
    environment.KORU_SECRET_KEY !== undefined &&
    environment.KORU_SECRET_KEY !== ''
  ) {
    try {
      secretKey = parseSecretKey(environment.KORU_SECRET_KEY);
    } catch (error) {
      storage.close();
      fail(error);
      return EXIT_CONFIGURATION;
    }
  }

  if (!storage.hasAdminUser()) {
    stderr.write(
      'koru: No admin user exists yet. Run "koru setup" or "koru init" to configure login credentials.\n',
    );
  }

  const retention = config ? config.retention : DEFAULT_RETENTION;
  const activeMonitorCount = storage.listMonitors().length;
  const pkg = JSON.parse(
    readFileSync(new URL('../../package.json', import.meta.url), 'utf8'),
  ) as { version: string };

  let engine: MonitoringEngine;
  try {
    engine = new MonitoringEngine(storage, {
      ...engineOptions(dependencies.engine, retention),
      closeStorageOnShutdown: false,
      resolveMonitor: (monitor) =>
        resolveRuntimeMonitor(storage, monitor, secretKey),
    });
  } catch (error) {
    storage.close();
    fail(error);
    return EXIT_FAILURE;
  }

  const notifier = new NotificationDispatcher(storage, {
    ...(secretKey ? { secretKey } : {}),
    demoMode,
    consoleWriter: stdout,
  });
  notifier.on('error', (error) => fail(error));
  engine.on('outboxEnqueued', () => notifier.wake());

  const allowedOrigins = environment.KORU_ORIGIN
    ? new Set(
        environment.KORU_ORIGIN.split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      )
    : undefined;

  const { app, closeServer } = createKoruServerApp({
    storage,
    engine,
    notifier,
    retention,
    version: pkg.version,
    headless,
    demoMode,
    trustProxy,
    ...(dependencies.cookieSecure !== undefined
      ? { cookieSecure: dependencies.cookieSecure }
      : tlsCredentials
        ? { cookieSecure: true }
        : {}),
    ...(environment.KORU_API_TOKEN
      ? { apiToken: environment.KORU_API_TOKEN }
      : {}),
    ...(secretKey ? { secretKey } : {}),
    ...(allowedOrigins ? { allowedOrigins } : {}),
    ...(dependencies.clientDistDir
      ? { clientDistDir: dependencies.clientDistDir }
      : {}),
    onAccessLog: (line) => log('http', { request: line }),
  });

  const httpServer: Server = tlsCredentials
    ? createHttpsServer(tlsCredentials, app)
    : createServer(app);
  let failed = false;
  let shutdownPromise: Promise<void> | undefined;

  const shutdown = (): Promise<void> => {
    if (shutdownPromise) return shutdownPromise;
    shutdownPromise = (async () => {
      try {
        await engine.shutdown();
      } catch (error) {
        failed = true;
        if (!engine.failure) fail(error);
      }
      await notifier.stop().catch(() => undefined);
      closeServer();
      await new Promise<void>((resolve) => {
        httpServer.close(() => resolve());
      });
      storage.close();
    })();
    return shutdownPromise;
  };

  const onSignal = () => {
    void shutdown();
  };
  signals.on('SIGINT', onSignal);
  signals.on('SIGTERM', onSignal);
  engine.on('failure', (error) => {
    failed = true;
    fail(error);
    void shutdown();
  });

  try {
    engine.start();
    notifier.start();
    notifier.wake();
    await new Promise<void>((resolve, reject) => {
      httpServer.once('error', reject);
      httpServer.listen(port, host, () => {
        httpServer.off('error', reject);
        resolve();
      });
    });
    const addr = httpServer.address() as AddressInfo;
    const scheme = tlsCredentials ? 'https' : 'http';
    const listenUrl = `${scheme}://${host.includes(':') ? `[${host}]` : host}:${addr.port}`;
    log('started', {
      url: listenUrl,
      headless,
      demoMode,
      configMode: config ? 'yaml' : 'zero-config',
      monitors: config ? config.monitors.length : activeMonitorCount,
      created: summary.created.length,
      updated: summary.updated.length + summary.reactivated.length,
      archived: summary.archived.length,
    });
    dependencies.onReady?.({ port: addr.port, host, url: listenUrl });
    await new Promise<void>((resolve) => {
      httpServer.once('close', () => resolve());
    });
  } catch (error) {
    failed = true;
    fail(error);
    await shutdown();
  } finally {
    signals.off('SIGINT', onSignal);
    signals.off('SIGTERM', onSignal);
    await shutdown();
  }

  log('stopped', { failed: failed ? 1 : 0 });
  return failed ? EXIT_FAILURE : 0;
}
