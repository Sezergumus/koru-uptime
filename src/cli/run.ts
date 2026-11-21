// Implements koru run: sync YAML, own the data directory, deliver notifications, and stream console events.
import { once } from 'node:events';
import { ConfigError } from '../core/config.ts';
import { syncYamlConfiguration } from '../core/configSync.ts';
import { openDatabase } from '../core/db.ts';
import {
  bindProcessSignals,
  type EngineEvents,
  type EngineOptions,
  MonitoringEngine,
} from '../core/engine.ts';
import { EngineError } from '../core/engineError.ts';
import {
  NotificationDispatcher,
  resolveRuntimeMonitor,
} from '../core/notifier.ts';
import { StorageError } from '../core/storageError.ts';
import type { Retention } from '../shared/rollupTypes.ts';
import {
  parseConfigOptions,
  readConfigFile,
  reportConfigIssues,
} from './configFile.ts';
import { resolveCommandEnvironment } from './envFile.ts';

type Writer = { write(chunk: string): unknown };
type SignalSource = Parameters<typeof bindProcessSignals>[1];

export type RunDependencies = {
  readonly stdout?: Writer;
  readonly stderr?: Writer;
  readonly signals?: SignalSource;
  readonly engine?: EngineOptions;
  readonly environment?: NodeJS.ProcessEnv;
  readonly interactive?: boolean;
  readonly now?: () => Date;
};

export const DEFAULT_DATA_DIRECTORY = './data';
const EXIT_FAILURE = 1;
const EXIT_CONFIGURATION = 2;

type LogRecord = { readonly event: string } & Record<
  string,
  string | number | null
>;

function pretty(record: LogRecord, time: string): string {
  const { event, key, ...rest } = record;
  const fields = Object.entries(rest)
    .filter(([, value]) => value !== null)
    .map(([name, value]) => `${name}=${value}`);
  return [time, event.padEnd(8), key ?? '', ...fields].join(' ').trimEnd();
}

function safeMessage(error: unknown): string {
  return error instanceof StorageError || error instanceof EngineError
    ? error.message
    : 'Unexpected error. Check configuration and retry.';
}

// Configured retention always wins over programmatic maintenance defaults.
export function engineOptions(
  base: EngineOptions = {},
  retention: Retention,
): EngineOptions {
  return {
    ...base,
    maintenance:
      base.maintenance === false ? false : { ...base.maintenance, retention },
  };
}

export async function runContinuous(
  args: string[],
  dependencies: RunDependencies = {},
): Promise<number> {
  const stdout = dependencies.stdout ?? process.stdout;
  const stderr = dependencies.stderr ?? process.stderr;
  const now = dependencies.now ?? (() => new Date());
  const { options, values } = parseConfigOptions('run', args, {
    'data-dir': { type: 'string' },
    'env-file': { type: 'string' },
    'log-level': { type: 'string' },
    quiet: { type: 'boolean' },
  });
  const envFile =
    typeof values['env-file'] === 'string' && values['env-file'] !== ''
      ? values['env-file']
      : undefined;
  const environment = resolveCommandEnvironment({
    ...(envFile !== undefined ? { envFile, hasExplicitEnvFile: true } : {}),
    injectedEnvironment: dependencies.environment,
  });
  const logLevelRaw =
    values.quiet === true
      ? 'warn'
      : typeof values['log-level'] === 'string' && values['log-level'] !== ''
        ? values['log-level']
        : (environment.LOG_LEVEL ?? 'info');
  const quietChecks = logLevelRaw === 'warn' || logLevelRaw === 'error';
  const dataDirectory =
    typeof values['data-dir'] === 'string' && values['data-dir'] !== ''
      ? values['data-dir']
      : DEFAULT_DATA_DIRECTORY;
  const json =
    options.json ||
    environment.LOG_FORMAT === 'json' ||
    (environment.LOG_FORMAT !== 'pretty' &&
      !(dependencies.interactive ?? process.stdout.isTTY === true));
  const log = (record: LogRecord) => {
    const time = now().toISOString();
    stdout.write(
      json
        ? `${JSON.stringify({ time, ...record })}\n`
        : `${pretty(record, time)}\n`,
    );
  };
  const fail = (error: unknown) => {
    stderr.write(`koru: ${safeMessage(error)}\n`);
  };

  let config: Awaited<ReturnType<typeof readConfigFile>>;
  try {
    config = await readConfigFile(options.configPath, 'run');
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    reportConfigIssues(error, json, stdout, stderr);
    return EXIT_CONFIGURATION;
  }

  let storage: ReturnType<typeof openDatabase>;
  try {
    storage = openDatabase(dataDirectory);
  } catch (error) {
    fail(error);
    return EXIT_FAILURE;
  }
  let syncResult: ReturnType<typeof syncYamlConfiguration>;
  try {
    syncResult = syncYamlConfiguration(storage, config, {
      env: environment,
      secretKey: environment.KORU_SECRET_KEY,
    });
  } catch (error) {
    storage.close();
    if (error instanceof ConfigError) {
      reportConfigIssues(error, json, stdout, stderr);
      return EXIT_CONFIGURATION;
    }
    fail(error);
    return error instanceof StorageError &&
      (error.code === 'SOURCE_CONFLICT' || error.code === 'SECRET_KEY_INVALID')
      ? EXIT_CONFIGURATION
      : EXIT_FAILURE;
  }
  const { summary, secretKey } = syncResult;

  let engine: MonitoringEngine;
  try {
    engine = new MonitoringEngine(storage, {
      ...engineOptions(dependencies.engine, config.retention),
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
    demoMode: environment.DEMO_MODE === 'true',
    consoleWriter: stdout,
  });
  notifier.on('error', (error) => {
    fail(error);
  });

  let failed = false;
  engine.on('check', ({ key, result }) => {
    if (quietChecks) return;
    log({
      event: 'check',
      key,
      status: result.status,
      latencyMs: Math.round(result.latencyMs),
      code: 'errorCode' in result ? result.errorCode : null,
      http: result.statusCode ?? null,
    });
  });
  engine.on('stateChange', ({ key, previousHealth, state }) => {
    log({ event: 'state', key, from: previousHealth, to: state.health });
  });
  engine.on('incidentOpened', ({ key, incident }) => {
    log({ event: 'incident', key, state: 'opened', id: incident.id });
  });
  engine.on('incidentResolved', ({ key, incident }) => {
    log({
      event: 'incident',
      key,
      state: 'resolved',
      id: incident.id,
      reason: incident.resolutionReason,
    });
  });
  engine.on('outboxEnqueued', () => {
    notifier.wake();
  });
  engine.on('failure', (error: EngineEvents['failure'][0]) => {
    failed = true;
    fail(error);
  });
  engine.on('listenerError', ({ error }) => {
    fail(error);
  });

  const detachSignals = bindProcessSignals(engine, dependencies.signals);
  const stopped = once(engine, 'stopped');
  try {
    engine.start();
    notifier.start();
    notifier.wake();
    log({
      event: 'started',
      monitors: config.monitors.length,
      created: summary.created.length,
      updated: summary.updated.length + summary.reactivated.length,
      archived: summary.archived.length,
    });
    await stopped;
  } catch (error) {
    failed = true;
    if (!(error instanceof EngineError)) fail(error);
  } finally {
    detachSignals();
    await engine.shutdown().catch((error: unknown) => {
      failed = true;
      if (!engine.failure) fail(error);
    });
    await notifier.stop().catch(() => undefined);
    storage.close();
  }
  log({ event: 'stopped', failed: failed ? 1 : 0 });
  return failed ? EXIT_FAILURE : 0;
}
