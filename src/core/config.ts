// Validates koru.yml into monitor inputs without touching storage, the network, or the environment.
import { isAlias, isNode, LineCounter, parseDocument, visit } from 'yaml';
import type { Retention } from '../shared/rollupTypes.ts';
import type { MonitorInput } from '../shared/storageTypes.ts';
import type { Monitor } from '../shared/types.ts';
import { StorageError } from './storageError.ts';
import { normalizeMonitorInput } from './storageValidation.ts';

export const MAX_CONFIG_BYTES = 1024 * 1024;
const MAX_MONITORS = 1000;

export type ConfigIssue = { readonly path: string; readonly message: string };

export class ConfigError extends Error {
  readonly issues: readonly ConfigIssue[];

  constructor(issues: readonly ConfigIssue[]) {
    super(
      `Configuration is invalid (${issues.length} ${issues.length === 1 ? 'issue' : 'issues'}).`,
    );
    this.name = 'ConfigError';
    this.issues = issues;
  }
}

export type KoruConfig = {
  readonly version: 1;
  readonly retention: Retention;
  readonly monitors: readonly (MonitorInput & { source: 'yaml' })[];
};

type Fields = Record<string, unknown>;

const DEFAULT_RETENTION: Retention = {
  rawHours: 24,
  hourlyDays: 30,
  dailyDays: 400,
};
const DEFAULTS = {
  intervalSeconds: 60,
  timeoutMs: 10_000,
  failureThreshold: 3,
  recoveryThreshold: 2,
};
const COMMON_FIELDS = [
  'key',
  'name',
  'type',
  'interval_seconds',
  'timeout_ms',
  'failure_threshold',
  'recovery_threshold',
];
const TYPE_FIELDS: Record<string, string[]> = {
  HTTP: ['url', 'expected_status', 'contains'],
  TCP: ['host', 'port'],
  DNS: ['host', 'record', 'expected_address', 'server'],
  SSL: ['host', 'port', 'warn_days'],
};
const ENV_REFERENCE = /\$\{[^}]*\}/;
// Query values under these names are almost always credentials, which must never be stored literally.
const SECRET_QUERY_NAME =
  /token|secret|passw(?:or)?d|api[-_]?key|authorization|signature|credential/i;

function isFields(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function syntaxIssues(source: string) {
  const lineCounter = new LineCounter();
  const document = parseDocument(source, {
    version: '1.2',
    uniqueKeys: true,
    merge: false,
    prettyErrors: false,
    lineCounter,
  });
  const issues: ConfigIssue[] = [];
  // Parser messages quote source text, so report only a stable code and position.
  for (const error of [...document.errors, ...document.warnings]) {
    const offset = error.pos[0];
    const position = lineCounter.linePos(offset);
    const message =
      error.code === 'DUPLICATE_KEY'
        ? 'Duplicate mapping key.'
        : error.code === 'BAD_ALIAS' || error.code === 'ALIAS_PROPS'
          ? 'YAML aliases and anchors are not supported.'
          : error.code === 'TAG_RESOLVE_FAILED'
            ? 'Unsupported YAML tag.'
            : 'Invalid YAML syntax.';
    issues.push({
      path: position ? `line ${position.line}, column ${position.col}` : '',
      message,
    });
  }
  // Aliases allow exponential expansion and hide values from per-field validation.
  visit(document, (_key, node) => {
    if (!isNode(node)) return;
    if (isAlias(node) || (node as { anchor?: string }).anchor) {
      const offset = node.range?.[0];
      const position =
        offset === undefined ? undefined : lineCounter.linePos(offset);
      issues.push({
        path: position ? `line ${position.line}, column ${position.col}` : '',
        message: 'YAML aliases and anchors are not supported.',
      });
    }
  });
  return { document, issues };
}

class Collector {
  readonly issues: ConfigIssue[] = [];

  add(path: string, message: string): void {
    this.issues.push({ path, message });
  }

  unknownFields(value: Fields, allowed: readonly string[], path: string): void {
    for (const field of Object.keys(value)) {
      if (!allowed.includes(field)) {
        this.add(
          path ? `${path}.${field}` : field,
          'Unknown or unsupported field.',
        );
      }
    }
  }

  integer(
    value: unknown,
    path: string,
    minimum: number,
    maximum: number,
  ): number | undefined {
    if (
      typeof value !== 'number' ||
      !Number.isSafeInteger(value) ||
      value < minimum ||
      value > maximum
    ) {
      this.add(path, `Must be an integer from ${minimum} to ${maximum}.`);
      return undefined;
    }
    return value;
  }

  string(value: unknown, path: string): string | undefined {
    if (typeof value !== 'string' || !value.trim()) {
      this.add(path, 'Must be a nonempty string.');
      return undefined;
    }
    return value;
  }
}

function rejectEnvironmentReferences(
  value: unknown,
  path: string,
  collector: Collector,
): void {
  if (typeof value === 'string') {
    if (ENV_REFERENCE.test(value)) {
      collector.add(
        path,
        'Environment references are not supported in this field yet; secret storage is a later milestone.',
      );
    }
  } else if (Array.isArray(value)) {
    value.forEach((item, index) => {
      rejectEnvironmentReferences(item, `${path}[${index}]`, collector);
    });
  } else if (isFields(value)) {
    for (const [field, item] of Object.entries(value)) {
      rejectEnvironmentReferences(
        item,
        path ? `${path}.${field}` : field,
        collector,
      );
    }
  }
}

function defaultsFrom(value: unknown, collector: Collector): typeof DEFAULTS {
  const result = { ...DEFAULTS };
  if (value === undefined) return result;
  if (!isFields(value)) {
    collector.add('defaults', 'Must be a mapping.');
    return result;
  }
  collector.unknownFields(
    value,
    [
      'interval_seconds',
      'timeout_ms',
      'failure_threshold',
      'recovery_threshold',
    ],
    'defaults',
  );
  const read = (
    field: string,
    target: keyof typeof DEFAULTS,
    minimum: number,
    maximum: number,
  ) => {
    if (value[field] === undefined) return;
    result[target] =
      collector.integer(value[field], `defaults.${field}`, minimum, maximum) ??
      result[target];
  };
  read('interval_seconds', 'intervalSeconds', 1, 86_400);
  read('timeout_ms', 'timeoutMs', 1, 300_000);
  read('failure_threshold', 'failureThreshold', 1, 100);
  read('recovery_threshold', 'recoveryThreshold', 1, 100);
  return result;
}

function retentionFrom(value: unknown, collector: Collector): Retention {
  const result = { ...DEFAULT_RETENTION };
  if (value === undefined) return result;
  if (!isFields(value)) {
    collector.add('retention', 'Must be a mapping.');
    return result;
  }
  collector.unknownFields(
    value,
    ['raw_hours', 'hourly_days', 'daily_days'],
    'retention',
  );
  const read = (field: string, target: keyof Retention, maximum: number) => {
    if (value[field] === undefined) return;
    result[target] =
      collector.integer(value[field], `retention.${field}`, 1, maximum) ??
      result[target];
  };
  read('raw_hours', 'rawHours', 87_600);
  read('hourly_days', 'hourlyDays', 36_500);
  read('daily_days', 'dailyDays', 36_500);
  return result;
}

function checkLiteralSecrets(url: string, path: string, collector: Collector) {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return;
  }
  for (const [name, value] of parsed.searchParams) {
    if (value && SECRET_QUERY_NAME.test(name)) {
      collector.add(
        `${path}.url`,
        'URL query parameters that look like credentials are not allowed; secret storage is a later milestone.',
      );
      return;
    }
  }
}

function monitorFrom(
  value: unknown,
  path: string,
  defaults: typeof DEFAULTS,
  collector: Collector,
): (MonitorInput & { source: 'yaml' }) | undefined {
  if (!isFields(value)) {
    collector.add(path, 'Must be a mapping.');
    return undefined;
  }
  const before = collector.issues.length;
  const type = value.type;
  if (type === 'HEARTBEAT') {
    collector.add(
      `${path}.type`,
      'Heartbeat monitors need an HTTP listener and are not supported by koru run.',
    );
    return undefined;
  }
  if (typeof type !== 'string' || !Object.hasOwn(TYPE_FIELDS, type)) {
    collector.add(`${path}.type`, 'Type must be HTTP, TCP, DNS, or SSL.');
    return undefined;
  }
  collector.unknownFields(
    value,
    [...COMMON_FIELDS, ...(TYPE_FIELDS[type] ?? [])],
    path,
  );
  const key = collector.string(value.key, `${path}.key`);
  const name = collector.string(value.name, `${path}.name`);
  const intervalSeconds =
    value.interval_seconds === undefined
      ? defaults.intervalSeconds
      : collector.integer(
          value.interval_seconds,
          `${path}.interval_seconds`,
          1,
          86_400,
        );
  const timeoutMs =
    value.timeout_ms === undefined
      ? defaults.timeoutMs
      : collector.integer(value.timeout_ms, `${path}.timeout_ms`, 1, 300_000);
  const failureThreshold =
    value.failure_threshold === undefined
      ? defaults.failureThreshold
      : collector.integer(
          value.failure_threshold,
          `${path}.failure_threshold`,
          1,
          100,
        );
  const recoveryThreshold =
    value.recovery_threshold === undefined
      ? defaults.recoveryThreshold
      : collector.integer(
          value.recovery_threshold,
          `${path}.recovery_threshold`,
          1,
          100,
        );
  const text = (field: string) =>
    collector.string(value[field], `${path}.${field}`);
  const optionalText = (field: string) =>
    value[field] === undefined ? undefined : text(field);
  const optionalInteger = (field: string, minimum: number, maximum: number) =>
    value[field] === undefined
      ? undefined
      : collector.integer(value[field], `${path}.${field}`, minimum, maximum);
  if (timeoutMs === undefined) return undefined;
  let config: Monitor | undefined;
  switch (type) {
    case 'HTTP': {
      const url = text('url');
      if (url) checkLiteralSecrets(url, path, collector);
      const expectedStatus = optionalInteger('expected_status', 100, 599);
      const contains = optionalText('contains');
      if (url) {
        config = {
          type,
          timeoutMs,
          url,
          ...(expectedStatus === undefined ? {} : { expectedStatus }),
          ...(contains === undefined ? {} : { contains }),
        };
      }
      break;
    }
    case 'TCP': {
      const host = text('host');
      const port = collector.integer(value.port, `${path}.port`, 1, 65_535);
      if (host && port !== undefined) config = { type, timeoutMs, host, port };
      break;
    }
    case 'DNS': {
      const host = text('host');
      const record = value.record === undefined ? 'A' : value.record;
      if (record !== 'A' && record !== 'AAAA') {
        collector.add(`${path}.record`, 'Must be A or AAAA.');
        break;
      }
      const expectedAddress = optionalText('expected_address');
      const server = optionalText('server');
      if (host) {
        config = {
          type,
          timeoutMs,
          host,
          record,
          ...(expectedAddress === undefined ? {} : { expectedAddress }),
          ...(server === undefined ? {} : { server }),
        };
      }
      break;
    }
    case 'SSL': {
      const host = text('host');
      const port = collector.integer(value.port, `${path}.port`, 1, 65_535);
      const warnDays = optionalInteger('warn_days', 0, 36_500) ?? 14;
      if (host && port !== undefined) {
        config = { type, timeoutMs, host, port, warnDays };
      }
      break;
    }
  }
  if (
    !config ||
    !key ||
    !name ||
    intervalSeconds === undefined ||
    failureThreshold === undefined ||
    recoveryThreshold === undefined ||
    collector.issues.length > before
  ) {
    return undefined;
  }
  const input = {
    key,
    name,
    source: 'yaml' as const,
    config,
    intervalSeconds,
    failureThreshold,
    recoveryThreshold,
  };
  try {
    // Storage owns the semantic rules (URL, host, DNS server), so config cannot drift from it.
    const normalized = normalizeMonitorInput(input);
    return { ...normalized, source: 'yaml' };
  } catch (error) {
    if (!(error instanceof StorageError)) throw error;
    collector.add(path, error.message);
    return undefined;
  }
}

export function parseConfig(source: string): KoruConfig {
  if (Buffer.byteLength(source) > MAX_CONFIG_BYTES) {
    throw new ConfigError([
      { path: '', message: 'Configuration must not exceed 1 MiB.' },
    ]);
  }
  const { document, issues: syntax } = syntaxIssues(source);
  if (syntax.length > 0) throw new ConfigError(syntax);
  const root: unknown = document.toJS();
  const collector = new Collector();
  if (!isFields(root)) {
    throw new ConfigError([
      { path: '', message: 'Configuration must be a mapping.' },
    ]);
  }
  collector.unknownFields(
    root,
    ['version', 'defaults', 'retention', 'monitors'],
    '',
  );
  if (root.version !== 1) collector.add('version', 'Must be 1.');
  rejectEnvironmentReferences(root, '', collector);
  const defaults = defaultsFrom(root.defaults, collector);
  const retention = retentionFrom(root.retention, collector);
  const monitors: (MonitorInput & { source: 'yaml' })[] = [];
  if (!Array.isArray(root.monitors)) {
    collector.add('monitors', 'Must be a list of monitors.');
  } else if (root.monitors.length > MAX_MONITORS) {
    collector.add('monitors', `Must contain at most ${MAX_MONITORS} monitors.`);
  } else {
    const seen = new Set<string>();
    root.monitors.forEach((raw: unknown, index: number) => {
      const monitor = monitorFrom(
        raw,
        `monitors[${index}]`,
        defaults,
        collector,
      );
      if (!monitor) return;
      if (seen.has(monitor.key)) {
        collector.add(`monitors[${index}].key`, 'Monitor key is duplicated.');
        return;
      }
      seen.add(monitor.key);
      monitors.push(monitor);
    });
  }
  if (collector.issues.length > 0) throw new ConfigError(collector.issues);
  return { version: 1, retention, monitors };
}
