// Implements koru run: sync YAML, own the data directory, and stream sanitized console events.
import { once } from 'node:events';
import { ConfigError } from '../core/config.ts';
import { syncYamlMonitors } from '../core/configSync.ts';
import { openDatabase } from '../core/db.ts';
import {
  bindProcessSignals,
  type EngineEvents,
  type EngineOptions,
  MonitoringEngine,
} from '../core/engine.ts';
import { EngineError } from '../core/engineError.ts';
import { StorageError } from '../core/storageError.ts';
import type { Retention } from '../shared/rollupTypes.ts';
import {
  parseConfigOptions,
  readConfigFile,
  reportConfigIssues,
} from './configFile.ts';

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
  const environment = dependencies.environment ?? process.env;
  const now = dependencies.now ?? (() => new Date());
  const { options, values } = parseConfigOptions('run', args, {
    'data-dir': { type: 'string' },
  });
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
    config = await readConfigFile(options.configPath);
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
  let summary: ReturnType<typeof syncYamlMonitors>;
  try {
    summary = syncYamlMonitors(storage, config.monitors);
  } catch (error) {
    storage.close();
    fail(error);
    return error instanceof StorageError && error.code === 'SOURCE_CONFLICT'
      ? EXIT_CONFIGURATION
      : EXIT_FAILURE;
  }

  // The engine owns the storage handle from here and closes it on shutdown.
  let engine: MonitoringEngine;
  try {
    engine = new MonitoringEngine(
      storage,
      engineOptions(dependencies.engine, config.retention),
    );
  } catch (error) {
    storage.close();
    fail(error);
    return EXIT_FAILURE;
  }

  let failed = false;
  engine.on('check', ({ key, result }) => {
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
  }
  log({ event: 'stopped', failed: failed ? 1 : 0 });
  return failed ? EXIT_FAILURE : 0;
}
