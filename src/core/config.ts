// Validates koru.yml into monitor and channel inputs without touching storage or the network.
import { isAlias, isNode, LineCounter, parseDocument, visit } from 'yaml';
import type { Retention } from '../shared/rollupTypes.ts';
import type {
  ChannelConfig,
  ChannelInput,
  MonitorInput,
} from '../shared/storageTypes.ts';
import type { MonitorConfig } from '../shared/types.ts';
import {
  findEnvReferences,
  hasEnvReference,
  hasInvalidEnvSyntax,
  parseSecretKey,
  resolveEnvTemplate,
} from './crypto.ts';
import { StorageError } from './storageError.ts';
import {
  normalizeChannelInput,
  normalizeMonitorInput,
} from './storageValidation.ts';

export const MAX_CONFIG_BYTES = 1024 * 1024;
const MAX_MONITORS = 1000;
const MAX_CHANNELS = 64;

export type ConfigMode = 'run' | 'serve';
export type ParseConfigOptions = {
  readonly mode?: ConfigMode;
  readonly readCaFile?: (filePath: string) => string;
};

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

export type MonitorSecretTemplates = {
  readonly urlTemplate?: string;
  readonly headerTemplates?: Readonly<Record<string, string>>;
};

export type ChannelSecretTemplates = {
  readonly urlTemplate?: string;
  readonly secretTemplate?: string;
  readonly headerTemplates?: Readonly<Record<string, string>>;
  readonly usernameTemplate?: string;
  readonly passwordTemplate?: string;
  readonly botTokenTemplate?: string;
};

export type KoruConfig = {
  readonly version: 1;
  readonly retention: Retention;
  readonly channels: readonly (ChannelInput & { source: 'yaml' })[];
  readonly monitors: readonly (MonitorInput & { source: 'yaml' })[];
  readonly monitorSecrets: Readonly<Record<string, MonitorSecretTemplates>>;
  readonly channelSecrets: Readonly<Record<string, ChannelSecretTemplates>>;
  readonly requiresSecretKey: boolean;
};

export type ResolvedMonitorSecrets = {
  readonly url?: string;
  readonly headers?: Readonly<Record<string, string>>;
};

export type ResolvedChannelSecrets = {
  readonly url?: string;
  readonly secret?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly username?: string;
  readonly password?: string;
  readonly botToken?: string;
};

export type ResolvedConfigSecrets = {
  readonly secretKey: Buffer | undefined;
  readonly monitors: Readonly<Record<string, ResolvedMonitorSecrets>>;
  readonly channels: Readonly<Record<string, ResolvedChannelSecrets>>;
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
  channels: [] as string[],
};
const COMMON_FIELDS = [
  'key',
  'name',
  'type',
  'interval_seconds',
  'timeout_ms',
  'failure_threshold',
  'recovery_threshold',
  'project',
  'group',
  'published',
  'channels',
];
const TYPE_FIELDS: Record<string, string[]> = {
  HTTP: ['url', 'expected_status', 'contains', 'headers'],
  TCP: ['host', 'port'],
  DNS: ['host', 'record', 'expected_address', 'server'],
  SSL: ['host', 'port', 'warn_days', 'ca_file'],
  HEARTBEAT: ['expected_every_seconds', 'grace_seconds'],
};
const CHANNEL_FIELDS: Record<string, string[]> = {
  CONSOLE: ['key', 'name', 'type', 'enabled'],
  WEBHOOK: ['key', 'name', 'type', 'enabled', 'url', 'secret', 'headers'],
  SMTP: [
    'key',
    'name',
    'type',
    'enabled',
    'host',
    'port',
    'secure',
    'from',
    'to',
    'username',
    'password',
  ],
  TELEGRAM: ['key', 'name', 'type', 'enabled', 'chat_id', 'bot_token'],
  SLACK: ['key', 'name', 'type', 'enabled', 'url'],
  DISCORD: ['key', 'name', 'type', 'enabled', 'url'],
};
const SECRET_QUERY_NAME =
  /token|secret|passw(?:or)?d|api[-_]?key|authorization|signature|credential/i;
const SECRET_HEADER_NAME =
  /authorization|cookie|token|secret|api[-_]?key|signature|credential|passw/i;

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

  boolean(value: unknown, path: string): boolean | undefined {
    if (typeof value !== 'boolean') {
      this.add(path, 'Must be a boolean.');
      return undefined;
    }
    return value;
  }
}

function rejectDisallowedEnvReferences(
  value: unknown,
  path: string,
  collector: Collector,
): void {
  if (typeof value === 'string') {
    if (hasInvalidEnvSyntax(value)) {
      collector.add(path, 'Environment references must use ${NAME} syntax.');
      return;
    }
    if (hasEnvReference(value)) {
      const allowField =
        /^(monitors\[\d+\]\.(url|headers\.[^.]+)|channels\[\d+\]\.(url|secret|username|password|bot_token|headers\.[^.]+))$/.test(
          path,
        );
      if (!allowField) {
        collector.add(
          path,
          'Environment references are only allowed in URL, header, and credential fields.',
        );
      }
    }
  } else if (Array.isArray(value)) {
    value.forEach((item, index) => {
      rejectDisallowedEnvReferences(item, `${path}[${index}]`, collector);
    });
  } else if (isFields(value)) {
    for (const [field, item] of Object.entries(value)) {
      rejectDisallowedEnvReferences(
        item,
        path ? `${path}.${field}` : field,
        collector,
      );
    }
  }
}

function defaultsFrom(value: unknown, collector: Collector) {
  const result = { ...DEFAULTS, channels: [...DEFAULTS.channels] };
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
      'channels',
    ],
    'defaults',
  );
  const read = (
    field: string,
    target:
      | 'intervalSeconds'
      | 'timeoutMs'
      | 'failureThreshold'
      | 'recoveryThreshold',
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
  if (value.channels !== undefined) {
    if (!Array.isArray(value.channels)) {
      collector.add('defaults.channels', 'Must be a list of channel keys.');
    } else {
      result.channels = value.channels
        .map((ch, idx) => collector.string(ch, `defaults.channels[${idx}]`))
        .filter((ch): ch is string => ch !== undefined);
    }
  }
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

function checkLiteralSecretsInUrl(
  url: string,
  path: string,
  collector: Collector,
): void {
  const parseTarget = hasEnvReference(url)
    ? url.replace(/\$\{[A-Za-z_][A-Za-z0-9_]*\}/g, 'koru_env_ref')
    : url;
  let parsed: URL;
  try {
    parsed = new URL(parseTarget);
  } catch {
    return;
  }
  if (!hasEnvReference(url)) {
    for (const [name, value] of parsed.searchParams) {
      if (value && SECRET_QUERY_NAME.test(name)) {
        collector.add(
          `${path}.url`,
          'URL query parameters that look like credentials must use ${ENV_VAR} references.',
        );
        return;
      }
    }
    return;
  }
  const queryStart = url.indexOf('?');
  if (queryStart >= 0) {
    for (const pair of url.slice(queryStart + 1).split('&')) {
      const eq = pair.indexOf('=');
      if (eq <= 0) continue;
      const name = decodeURIComponent(pair.slice(0, eq));
      const paramValue = pair.slice(eq + 1);
      if (
        paramValue &&
        SECRET_QUERY_NAME.test(name) &&
        !hasEnvReference(paramValue)
      ) {
        collector.add(
          `${path}.url`,
          'URL query parameters that look like credentials must use ${ENV_VAR} references.',
        );
        return;
      }
    }
  }
}

function parseHeadersField(
  raw: unknown,
  path: string,
  collector: Collector,
  requireAllEnvRefs = true,
): Record<string, string> | undefined {
  if (raw === undefined) return undefined;
  if (!isFields(raw)) {
    collector.add(path, 'Must be a mapping of header names to values.');
    return undefined;
  }
  const result: Record<string, string> = {};
  for (const [name, value] of Object.entries(raw)) {
    const val = collector.string(value, `${path}.${name}`);
    if (!val) continue;
    if (
      (requireAllEnvRefs || SECRET_HEADER_NAME.test(name)) &&
      !hasEnvReference(val)
    ) {
      collector.add(
        `${path}.${name}`,
        'Header secrets must use ${ENV_VAR} references, never literal values.',
      );
      continue;
    }
    result[name] = val;
  }
  return result;
}

function channelFrom(
  value: unknown,
  path: string,
  collector: Collector,
):
  | {
      channel: ChannelInput & { source: 'yaml' };
      secrets: ChannelSecretTemplates;
    }
  | undefined {
  if (!isFields(value)) {
    collector.add(path, 'Must be a mapping.');
    return undefined;
  }
  const before = collector.issues.length;
  const type = value.type;
  if (typeof type !== 'string' || !Object.hasOwn(CHANNEL_FIELDS, type)) {
    collector.add(
      `${path}.type`,
      'Type must be CONSOLE, WEBHOOK, SMTP, TELEGRAM, SLACK, or DISCORD.',
    );
    return undefined;
  }
  collector.unknownFields(value, CHANNEL_FIELDS[type] ?? [], path);
  const key = collector.string(value.key, `${path}.key`);
  const name = collector.string(value.name, `${path}.name`);
  const enabled =
    value.enabled === undefined
      ? true
      : collector.boolean(value.enabled, `${path}.enabled`);
  let config: ChannelConfig | undefined;
  let secrets: ChannelSecretTemplates = {};

  switch (type) {
    case 'CONSOLE':
      config = { type: 'CONSOLE' };
      break;
    case 'WEBHOOK': {
      const url = collector.string(value.url, `${path}.url`);
      if (url) checkLiteralSecretsInUrl(url, path, collector);
      let hasSecret = false;
      let secretTemplate: string | undefined;
      if (value.secret !== undefined) {
        const s = collector.string(value.secret, `${path}.secret`);
        if (s && !hasEnvReference(s)) {
          collector.add(
            `${path}.secret`,
            'Webhook secret must use an ${ENV_VAR} reference, never a literal value.',
          );
        } else if (s) {
          hasSecret = true;
          secretTemplate = s;
        }
      }
      const headers = parseHeadersField(
        value.headers,
        `${path}.headers`,
        collector,
        true,
      );
      if (url) {
        config = {
          type: 'WEBHOOK',
          url,
          hasSecret,
          ...(headers && Object.keys(headers).length > 0
            ? { headerRefs: headers }
            : {}),
        };
        secrets = {
          ...(hasEnvReference(url) ? { urlTemplate: url } : {}),
          ...(secretTemplate ? { secretTemplate } : {}),
          ...(headers && Object.keys(headers).length > 0
            ? { headerTemplates: headers }
            : {}),
        };
      }
      break;
    }
    case 'SMTP': {
      const host = collector.string(value.host, `${path}.host`);
      const port = collector.integer(value.port, `${path}.port`, 1, 65_535);
      const secure =
        value.secure === undefined
          ? port === 465
          : collector.boolean(value.secure, `${path}.secure`);
      const from = collector.string(value.from, `${path}.from`);
      let to: string[] | undefined;
      if (!Array.isArray(value.to) || value.to.length === 0) {
        collector.add(
          `${path}.to`,
          'Must be a nonempty list of email addresses.',
        );
      } else {
        to = value.to
          .map((item, idx) => collector.string(item, `${path}.to[${idx}]`))
          .filter((item): item is string => item !== undefined);
      }
      const username =
        value.username === undefined
          ? undefined
          : collector.string(value.username, `${path}.username`);
      let hasPassword = false;
      let passwordTemplate: string | undefined;
      if (value.password !== undefined) {
        const pw = collector.string(value.password, `${path}.password`);
        if (pw && !hasEnvReference(pw)) {
          collector.add(
            `${path}.password`,
            'SMTP password must use an ${ENV_VAR} reference, never a literal value.',
          );
        } else if (pw) {
          hasPassword = true;
          passwordTemplate = pw;
        }
      }
      if (
        host &&
        port !== undefined &&
        secure !== undefined &&
        from &&
        to &&
        to.length > 0
      ) {
        config = {
          type: 'SMTP',
          host,
          port,
          secure,
          from,
          to,
          ...(username === undefined ? {} : { username }),
          hasPassword,
        };
        secrets = {
          ...(username && hasEnvReference(username)
            ? { usernameTemplate: username }
            : {}),
          ...(passwordTemplate ? { passwordTemplate } : {}),
        };
      }
      break;
    }
    case 'TELEGRAM': {
      const chatId = collector.string(value.chat_id, `${path}.chat_id`);
      const botToken = collector.string(value.bot_token, `${path}.bot_token`);
      if (botToken && !hasEnvReference(botToken)) {
        collector.add(
          `${path}.bot_token`,
          // biome-ignore lint/suspicious/noTemplateCurlyInString: documentation reference syntax
          'Telegram bot_token must use an ${ENV_VAR} reference, never a literal value.',
        );
      }
      if (chatId && botToken && hasEnvReference(botToken)) {
        config = {
          type: 'TELEGRAM',
          chatId,
          hasBotToken: true,
        };
        secrets = { botTokenTemplate: botToken };
      }
      break;
    }
    case 'SLACK':
    case 'DISCORD': {
      const url = collector.string(value.url, `${path}.url`);
      if (url) {
        const hasRef = hasEnvReference(url);
        if (!hasRef) {
          checkLiteralSecretsInUrl(url, path, collector);
        }
        config = {
          type,
          url,
          hasEncryptedUrl: hasRef,
        };
        if (hasRef) {
          secrets = { urlTemplate: url };
        }
      }
      break;
    }
  }

  if (
    !config ||
    !key ||
    !name ||
    enabled === undefined ||
    collector.issues.length > before
  ) {
    return undefined;
  }
  try {
    const normalized = normalizeChannelInput({
      key,
      name,
      source: 'yaml',
      enabled,
      config,
    });
    return {
      channel: { ...normalized, source: 'yaml' },
      secrets,
    };
  } catch (error) {
    if (!(error instanceof StorageError)) throw error;
    collector.add(path, error.message);
    return undefined;
  }
}

function monitorFrom(
  value: unknown,
  path: string,
  defaults: typeof DEFAULTS,
  mode: ConfigMode,
  knownChannels: ReadonlySet<string>,
  collector: Collector,
  readCaFile?: (filePath: string) => string,
):
  | {
      monitor: MonitorInput & { source: 'yaml' };
      secrets: MonitorSecretTemplates;
    }
  | undefined {
  if (!isFields(value)) {
    collector.add(path, 'Must be a mapping.');
    return undefined;
  }
  const before = collector.issues.length;
  const type = value.type;
  if (type === 'HEARTBEAT' && mode === 'run') {
    collector.add(
      `${path}.type`,
      'Heartbeat monitors need an HTTP listener and are not supported by koru run.',
    );
    return undefined;
  }
  if (typeof type !== 'string' || !Object.hasOwn(TYPE_FIELDS, type)) {
    collector.add(
      `${path}.type`,
      mode === 'run'
        ? 'Type must be HTTP, TCP, DNS, or SSL.'
        : 'Type must be HTTP, TCP, DNS, SSL, or HEARTBEAT.',
    );
    return undefined;
  }
  collector.unknownFields(
    value,
    [...COMMON_FIELDS, ...(TYPE_FIELDS[type] ?? [])],
    path,
  );
  const key = collector.string(value.key, `${path}.key`);
  const name = collector.string(value.name, `${path}.name`);
  const project =
    value.project === undefined
      ? 'Default'
      : collector.string(value.project, `${path}.project`);
  const group =
    value.group === undefined
      ? 'General'
      : collector.string(value.group, `${path}.group`);
  const published =
    value.published === undefined
      ? false
      : collector.boolean(value.published, `${path}.published`);

  let channels = [...defaults.channels];
  if (value.channels !== undefined) {
    if (!Array.isArray(value.channels)) {
      collector.add(`${path}.channels`, 'Must be a list of channel keys.');
    } else {
      channels = [];
      value.channels.forEach((ch, idx) => {
        const chKey = collector.string(ch, `${path}.channels[${idx}]`);
        if (chKey) {
          if (!knownChannels.has(chKey)) {
            collector.add(
              `${path}.channels[${idx}]`,
              'Channel key does not exist in top-level channels.',
            );
          } else {
            channels.push(chKey);
          }
        }
      });
    }
  }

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

  let intervalSeconds: number | undefined;
  let config: MonitorConfig | undefined;
  let secrets: MonitorSecretTemplates = {};

  if (type === 'HEARTBEAT') {
    const expectedEverySeconds = collector.integer(
      value.expected_every_seconds,
      `${path}.expected_every_seconds`,
      1,
      86_400,
    );
    const graceSeconds =
      value.grace_seconds === undefined
        ? 60
        : collector.integer(
            value.grace_seconds,
            `${path}.grace_seconds`,
            0,
            86_400,
          );
    intervalSeconds =
      value.interval_seconds === undefined
        ? expectedEverySeconds
        : collector.integer(
            value.interval_seconds,
            `${path}.interval_seconds`,
            1,
            86_400,
          );
    if (expectedEverySeconds !== undefined && graceSeconds !== undefined) {
      config = {
        type: 'HEARTBEAT',
        expectedEverySeconds,
        graceSeconds,
      };
    }
  } else {
    intervalSeconds =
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
    if (timeoutMs !== undefined) {
      switch (type) {
        case 'HTTP': {
          const url = text('url');
          if (url) checkLiteralSecretsInUrl(url, path, collector);
          const expectedStatus = optionalInteger('expected_status', 100, 599);
          const contains = optionalText('contains');
          const headerRefs = parseHeadersField(
            value.headers,
            `${path}.headers`,
            collector,
            true,
          );
          if (url) {
            config = {
              type,
              timeoutMs,
              url,
              ...(expectedStatus === undefined ? {} : { expectedStatus }),
              ...(contains === undefined ? {} : { contains }),
              ...(headerRefs && Object.keys(headerRefs).length > 0
                ? { headerRefs }
                : {}),
            };
            secrets = {
              ...(hasEnvReference(url) ? { urlTemplate: url } : {}),
              ...(headerRefs && Object.keys(headerRefs).length > 0
                ? { headerTemplates: headerRefs }
                : {}),
            };
          }
          break;
        }
        case 'TCP': {
          const host = text('host');
          const port = collector.integer(value.port, `${path}.port`, 1, 65_535);
          if (host && port !== undefined)
            config = { type, timeoutMs, host, port };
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
          const caFile = optionalText('ca_file');
          let ca: string | undefined;
          if (caFile !== undefined) {
            if (!readCaFile) {
              collector.add(
                `${path}.ca_file`,
                'Unable to resolve ca_file without a configuration file base path.',
              );
            } else {
              try {
                ca = readCaFile(caFile);
              } catch {
                collector.add(
                  `${path}.ca_file`,
                  'Unable to read the PEM certificate file. Check its path and permissions.',
                );
              }
            }
          }
          if (host && port !== undefined) {
            config = {
              type,
              timeoutMs,
              host,
              port,
              warnDays,
              ...(ca === undefined ? {} : { ca }),
            };
          }
          break;
        }
      }
    }
  }

  if (
    !config ||
    !key ||
    !name ||
    !project ||
    !group ||
    published === undefined ||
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
    project,
    group,
    publishedOnStatusPage: published,
    channels,
  };
  try {
    const normalized = normalizeMonitorInput(input);
    return { monitor: { ...normalized, source: 'yaml' }, secrets };
  } catch (error) {
    if (!(error instanceof StorageError)) throw error;
    collector.add(path, error.message);
    return undefined;
  }
}

export function parseConfig(
  source: string,
  options: ParseConfigOptions = {},
): KoruConfig {
  const mode = options.mode ?? 'run';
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
    ['version', 'defaults', 'retention', 'channels', 'monitors'],
    '',
  );
  if (root.version !== 1) collector.add('version', 'Must be 1.');
  rejectDisallowedEnvReferences(root, '', collector);

  const channels: (ChannelInput & { source: 'yaml' })[] = [];
  const channelSecrets: Record<string, ChannelSecretTemplates> = {};
  const knownChannels = new Set<string>();
  if (root.channels !== undefined) {
    if (!Array.isArray(root.channels)) {
      collector.add('channels', 'Must be a list of channels.');
    } else if (root.channels.length > MAX_CHANNELS) {
      collector.add(
        'channels',
        `Must contain at most ${MAX_CHANNELS} channels.`,
      );
    } else {
      root.channels.forEach((raw: unknown, index: number) => {
        const parsed = channelFrom(raw, `channels[${index}]`, collector);
        if (!parsed) return;
        if (knownChannels.has(parsed.channel.key)) {
          collector.add(`channels[${index}].key`, 'Channel key is duplicated.');
          return;
        }
        knownChannels.add(parsed.channel.key);
        channels.push(parsed.channel);
        if (Object.keys(parsed.secrets).length > 0) {
          channelSecrets[parsed.channel.key] = parsed.secrets;
        }
      });
    }
  }

  const defaults = defaultsFrom(root.defaults, collector);
  defaults.channels.forEach((chKey, idx) => {
    if (!knownChannels.has(chKey)) {
      collector.add(
        `defaults.channels[${idx}]`,
        'Channel key does not exist in top-level channels.',
      );
    }
  });

  const retention = retentionFrom(root.retention, collector);
  const monitors: (MonitorInput & { source: 'yaml' })[] = [];
  const monitorSecrets: Record<string, MonitorSecretTemplates> = {};
  if (!Array.isArray(root.monitors)) {
    collector.add('monitors', 'Must be a list of monitors.');
  } else if (root.monitors.length > MAX_MONITORS) {
    collector.add('monitors', `Must contain at most ${MAX_MONITORS} monitors.`);
  } else {
    const seen = new Set<string>();
    root.monitors.forEach((raw: unknown, index: number) => {
      const parsed = monitorFrom(
        raw,
        `monitors[${index}]`,
        defaults,
        mode,
        knownChannels,
        collector,
        options.readCaFile,
      );
      if (!parsed) return;
      if (seen.has(parsed.monitor.key)) {
        collector.add(`monitors[${index}].key`, 'Monitor key is duplicated.');
        return;
      }
      seen.add(parsed.monitor.key);
      monitors.push(parsed.monitor);
      if (Object.keys(parsed.secrets).length > 0) {
        monitorSecrets[parsed.monitor.key] = parsed.secrets;
      }
    });
  }
  if (collector.issues.length > 0) throw new ConfigError(collector.issues);
  const requiresSecretKey =
    Object.keys(monitorSecrets).length > 0 ||
    Object.keys(channelSecrets).length > 0;
  return {
    version: 1,
    retention,
    channels,
    monitors,
    monitorSecrets,
    channelSecrets,
    requiresSecretKey,
  };
}

export function resolveConfigSecrets(
  config: KoruConfig,
  env: NodeJS.ProcessEnv = process.env,
  secretKeyRaw: string | undefined = env.KORU_SECRET_KEY,
): ResolvedConfigSecrets {
  if (!config.requiresSecretKey) {
    const secretKey =
      secretKeyRaw !== undefined && secretKeyRaw !== ''
        ? parseSecretKey(secretKeyRaw)
        : undefined;
    return { secretKey, monitors: {}, channels: {} };
  }
  const secretKey = parseSecretKey(secretKeyRaw);
  const issues: ConfigIssue[] = [];
  const resolveField = (template: string, path: string): string | undefined => {
    for (const name of findEnvReferences(template)) {
      if (env[name] === undefined || env[name] === '') {
        issues.push({
          path,
          message: `Environment variable ${name} is not set or empty.`,
        });
        return undefined;
      }
    }
    return resolveEnvTemplate(template, env);
  };

  const monitors: Record<string, ResolvedMonitorSecrets> = {};
  for (const [key, templates] of Object.entries(config.monitorSecrets)) {
    const url =
      templates.urlTemplate === undefined
        ? undefined
        : resolveField(templates.urlTemplate, `monitors[${key}].url`);
    let headers: Record<string, string> | undefined;
    if (templates.headerTemplates) {
      headers = {};
      for (const [name, template] of Object.entries(
        templates.headerTemplates,
      )) {
        const val = resolveField(template, `monitors[${key}].headers.${name}`);
        if (val !== undefined) headers[name] = val;
      }
    }
    monitors[key] = {
      ...(url === undefined ? {} : { url }),
      ...(headers === undefined ? {} : { headers }),
    };
  }

  const channels: Record<string, ResolvedChannelSecrets> = {};
  for (const [key, templates] of Object.entries(config.channelSecrets)) {
    const url =
      templates.urlTemplate === undefined
        ? undefined
        : resolveField(templates.urlTemplate, `channels[${key}].url`);
    const secret =
      templates.secretTemplate === undefined
        ? undefined
        : resolveField(templates.secretTemplate, `channels[${key}].secret`);
    const username =
      templates.usernameTemplate === undefined
        ? undefined
        : resolveField(templates.usernameTemplate, `channels[${key}].username`);
    const password =
      templates.passwordTemplate === undefined
        ? undefined
        : resolveField(templates.passwordTemplate, `channels[${key}].password`);
    const botToken =
      templates.botTokenTemplate === undefined
        ? undefined
        : resolveField(
            templates.botTokenTemplate,
            `channels[${key}].bot_token`,
          );
    let headers: Record<string, string> | undefined;
    if (templates.headerTemplates) {
      headers = {};
      for (const [name, template] of Object.entries(
        templates.headerTemplates,
      )) {
        const val = resolveField(template, `channels[${key}].headers.${name}`);
        if (val !== undefined) headers[name] = val;
      }
    }
    channels[key] = {
      ...(url === undefined ? {} : { url }),
      ...(secret === undefined ? {} : { secret }),
      ...(headers === undefined ? {} : { headers }),
      ...(username === undefined ? {} : { username }),
      ...(password === undefined ? {} : { password }),
      ...(botToken === undefined ? {} : { botToken }),
    };
  }

  if (issues.length > 0) {
    throw new ConfigError(issues);
  }
  return { secretKey, monitors, channels };
}
