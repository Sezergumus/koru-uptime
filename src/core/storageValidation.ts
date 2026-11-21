// Validates persisted inputs before they can introduce invalid state or secret fields.
import { X509Certificate } from 'node:crypto';
import { isIP } from 'node:net';
import type {
  ChannelConfig,
  ChannelInput,
  MonitorInput,
} from '../shared/storageTypes.ts';
import type {
  AnyErrorCode,
  MonitorConfig,
  ProbeResult,
} from '../shared/types.ts';
import { hasEnvReference, hasInvalidEnvSyntax } from './crypto.ts';
import { StorageError } from './storageError.ts';

const HEADER_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const KEY_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/;
const SECRET_QUERY_NAME =
  /token|secret|passw(?:or)?d|api[-_]?key|authorization|signature|credential/i;

export function invalid(message: string): never {
  throw new StorageError('INVALID_INPUT', message);
}

export function integer(
  value: unknown,
  label: string,
  minimum = 0,
  maximum = Number.MAX_SAFE_INTEGER,
): number {
  if (
    typeof value !== 'number' ||
    !Number.isSafeInteger(value) ||
    value < minimum ||
    value > maximum
  ) {
    invalid(`${label} must be an integer from ${minimum} to ${maximum}.`);
  }
  return value;
}

function text(value: unknown, label: string, maximum: number): string {
  if (typeof value !== 'string' || !value.trim() || value.length > maximum) {
    invalid(
      `${label} must be a nonempty string no longer than ${maximum} characters.`,
    );
  }
  return value;
}

function stableKey(value: unknown, label: string): string {
  const key = text(value, label, 128);
  if (!KEY_PATTERN.test(key)) {
    invalid(
      `${label} must start with a letter or digit and contain only letters, digits, dots, underscores, and hyphens.`,
    );
  }
  return key;
}

function host(value: unknown): string {
  const result = text(value, 'Host', 253);
  if (/[\s/?#@[\]]/.test(result))
    invalid(
      'Host must not contain credentials, whitespace, brackets, or a URL path.',
    );
  return result;
}

export function normalizeHeaderRefs(
  value: unknown,
  label = 'Header references',
): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    invalid(`${label} must be an object.`);
  }
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length > 32) {
    invalid(`${label} must contain at most 32 headers.`);
  }
  const normalized: Record<string, string> = {};
  for (const [name, raw] of entries) {
    if (!HEADER_NAME.test(name) || name.length > 128) {
      invalid('HTTP header name is invalid.');
    }
    const headerValue = text(raw, 'HTTP header value', 4096);
    if (hasInvalidEnvSyntax(headerValue)) {
      invalid('Environment reference syntax must use ${NAME}.');
    }
    if (headerValue !== '[encrypted]' && !hasEnvReference(headerValue)) {
      invalid(
        'HTTP header values must reference ${ENV_VAR} or use encrypted secret storage.',
      );
    }
    normalized[name] = headerValue;
  }
  return normalized;
}

export function validateHttpUrlTemplate(
  rawUrl: string,
  label = 'HTTP URL',
): { url: string; hasEnvRef: boolean } {
  const raw = text(rawUrl, label, 8192);
  if (hasInvalidEnvSyntax(raw)) {
    invalid('Environment reference syntax must use ${NAME}.');
  }
  const hasRef = hasEnvReference(raw);
  const parseTarget = hasRef
    ? raw.replace(/\$\{[A-Za-z_][A-Za-z0-9_]*\}/g, 'koru_env_ref')
    : raw;
  let url: URL;
  try {
    url = new URL(parseTarget);
  } catch {
    invalid(`${label} must be a valid http:// or https:// URL.`);
  }
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.hash
  ) {
    invalid(
      `${label} must use http or https and contain no URL credentials or fragment.`,
    );
  }
  if (!hasRef) {
    for (const [name, paramValue] of url.searchParams) {
      if (paramValue && SECRET_QUERY_NAME.test(name)) {
        invalid(
          `${label} query parameters that look like credentials must use \${ENV_VAR} references.`,
        );
      }
    }
    return { url: url.href, hasEnvRef: false };
  }
  const queryStart = raw.indexOf('?');
  if (queryStart >= 0) {
    const queryString = raw.slice(queryStart + 1);
    for (const pair of queryString.split('&')) {
      const eq = pair.indexOf('=');
      if (eq <= 0) continue;
      const paramName = decodeURIComponent(pair.slice(0, eq));
      const paramValue = pair.slice(eq + 1);
      if (
        paramValue &&
        SECRET_QUERY_NAME.test(paramName) &&
        !hasEnvReference(paramValue)
      ) {
        invalid(
          `${label} query parameters that look like credentials must use \${ENV_VAR} references.`,
        );
      }
    }
  }
  return { url: raw, hasEnvRef: true };
}

export function normalizeMonitorConfig(value: unknown): MonitorConfig {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    invalid('Monitor configuration must be an object.');
  const config = value as Record<string, unknown>;
  const fields: Record<string, string[]> = {
    HTTP: ['timeoutMs', 'url', 'expectedStatus', 'contains', 'headerRefs'],
    TCP: ['timeoutMs', 'host', 'port'],
    DNS: ['timeoutMs', 'host', 'record', 'expectedAddress', 'server'],
    SSL: ['timeoutMs', 'host', 'port', 'warnDays', 'ca'],
    HEARTBEAT: ['expectedEverySeconds', 'graceSeconds'],
  };
  const type = config.type;
  if (typeof type !== 'string' || !Object.hasOwn(fields, type))
    invalid('Monitor type must be HTTP, TCP, DNS, SSL, or HEARTBEAT.');
  const allowed = new Set(['type', ...(fields[type] ?? [])]);
  if (Object.keys(config).some((field) => !allowed.has(field)))
    invalid('Monitor configuration contains unsupported fields.');
  if (type === 'HEARTBEAT') {
    return {
      type,
      expectedEverySeconds: integer(
        config.expectedEverySeconds,
        'Expected heartbeat interval',
        1,
        86_400,
      ),
      graceSeconds: integer(
        config.graceSeconds ?? 60,
        'Heartbeat grace window',
        0,
        86_400,
      ),
    };
  }
  const timeoutMs = integer(config.timeoutMs, 'Probe timeout', 1, 300_000);
  switch (type) {
    case 'HTTP': {
      const { url } = validateHttpUrlTemplate(
        text(config.url, 'HTTP URL', 8192),
      );
      const expectedStatus =
        config.expectedStatus === undefined
          ? undefined
          : integer(config.expectedStatus, 'Expected status', 100, 599);
      if (
        config.contains !== undefined &&
        (typeof config.contains !== 'string' ||
          Buffer.byteLength(config.contains) > 1024 * 1024)
      ) {
        invalid('HTTP body assertion must be a string no larger than 1 MiB.');
      }
      const headerRefs =
        config.headerRefs === undefined
          ? undefined
          : normalizeHeaderRefs(config.headerRefs, 'HTTP header references');
      return {
        type,
        timeoutMs,
        url,
        ...(expectedStatus === undefined ? {} : { expectedStatus }),
        ...(config.contains === undefined
          ? {}
          : { contains: config.contains as string }),
        ...(headerRefs && Object.keys(headerRefs).length > 0
          ? { headerRefs }
          : {}),
      };
    }
    case 'TCP':
      return {
        type,
        timeoutMs,
        host: host(config.host),
        port: integer(config.port, 'TCP port', 1, 65535),
      };
    case 'DNS': {
      const record = config.record;
      if (record !== 'A' && record !== 'AAAA')
        invalid('DNS record must be A or AAAA.');
      const expectedAddress = config.expectedAddress;
      if (
        expectedAddress !== undefined &&
        (typeof expectedAddress !== 'string' ||
          isIP(expectedAddress) !== (record === 'A' ? 4 : 6))
      ) {
        invalid('Expected DNS address must match the record family.');
      }
      const server = config.server;
      if (server !== undefined) {
        if (typeof server !== 'string')
          invalid('DNS server must be an IP address with an optional port.');
        if (!isIP(server)) {
          const match = /^(?:\[([^\]]+)\]|([^:]+)):(\d+)$/.exec(server);
          if (!match || !isIP(match[1] ?? match[2] ?? '') || !match[3])
            invalid('DNS server must be an IP address with an optional port.');
          integer(Number(match[3]), 'DNS server port', 1, 65535);
        }
      }
      return {
        type,
        timeoutMs,
        host: host(config.host),
        record,
        ...(expectedAddress === undefined
          ? {}
          : { expectedAddress: expectedAddress as string }),
        ...(server === undefined ? {} : { server }),
      };
    }
    case 'SSL': {
      const ca = config.ca;
      if (ca !== undefined) {
        if (typeof ca !== 'string' || Buffer.byteLength(ca) > 1024 * 1024)
          invalid('Private CA must be PEM text no larger than 1 MiB.');
        try {
          new X509Certificate(ca);
        } catch {
          invalid('Private CA must contain a valid PEM certificate.');
        }
      }
      return {
        type,
        timeoutMs,
        host: host(config.host),
        port: integer(config.port, 'SSL port', 1, 65535),
        warnDays: integer(
          config.warnDays,
          'Certificate warning days',
          0,
          36500,
        ),
        ...(ca === undefined ? {} : { ca }),
      };
    }
    default:
      return invalid('Unsupported monitor type.');
  }
}

export function normalizeMonitorInput(input: MonitorInput) {
  const key = stableKey(input.key, 'Monitor key');
  const name = text(input.name, 'Monitor name', 200).trim();
  if (input.source !== 'yaml' && input.source !== 'ui')
    invalid('Monitor source must be yaml or ui.');
  const config = normalizeMonitorConfig(input.config);
  const defaultInterval =
    config.type === 'HEARTBEAT' ? config.expectedEverySeconds : 60;
  const intervalSeconds = integer(
    input.intervalSeconds ?? defaultInterval,
    'Monitor interval',
    1,
    86400,
  );
  if (config.type !== 'HEARTBEAT' && config.timeoutMs >= intervalSeconds * 1000)
    invalid('Probe timeout must be shorter than the monitor interval.');
  const project =
    input.project === undefined
      ? 'Default'
      : text(input.project, 'Project', 128).trim();
  const group =
    input.group === undefined
      ? 'General'
      : text(input.group, 'Group', 128).trim();
  if (
    input.publishedOnStatusPage !== undefined &&
    typeof input.publishedOnStatusPage !== 'boolean'
  ) {
    invalid('Status page publication flag must be a boolean.');
  }
  const channels: string[] = [];
  if (input.channels !== undefined) {
    if (!Array.isArray(input.channels) || input.channels.length > 64) {
      invalid('Monitor channels must be a list of at most 64 channel keys.');
    }
    const seen = new Set<string>();
    for (const ch of input.channels) {
      const k = stableKey(ch, 'Channel key');
      if (!seen.has(k)) {
        seen.add(k);
        channels.push(k);
      }
    }
  }
  return {
    key,
    name,
    source: input.source,
    config,
    intervalSeconds,
    failureThreshold: integer(
      input.failureThreshold ?? 3,
      'Failure threshold',
      1,
      100,
    ),
    recoveryThreshold: integer(
      input.recoveryThreshold ?? 2,
      'Recovery threshold',
      1,
      100,
    ),
    project,
    group,
    publishedOnStatusPage: input.publishedOnStatusPage ?? false,
    channels,
  };
}

export function normalizeChannelConfig(value: unknown): ChannelConfig {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    invalid('Channel configuration must be an object.');
  const config = value as Record<string, unknown>;
  const type = config.type;
  if (type === 'CONSOLE') {
    const allowed = new Set(['type']);
    if (Object.keys(config).some((field) => !allowed.has(field)))
      invalid('Console channel configuration contains unsupported fields.');
    return { type: 'CONSOLE' };
  }
  if (type === 'WEBHOOK') {
    const allowed = new Set(['type', 'url', 'hasSecret', 'headerRefs']);
    if (Object.keys(config).some((field) => !allowed.has(field)))
      invalid('Webhook channel configuration contains unsupported fields.');
    const { url } = validateHttpUrlTemplate(
      text(config.url, 'Webhook URL', 8192),
      'Webhook URL',
    );
    if (typeof config.hasSecret !== 'boolean') {
      invalid('Webhook secret presence flag must be a boolean.');
    }
    const headerRefs =
      config.headerRefs === undefined
        ? undefined
        : normalizeHeaderRefs(config.headerRefs, 'Webhook header references');
    return {
      type: 'WEBHOOK',
      url,
      hasSecret: config.hasSecret,
      ...(headerRefs && Object.keys(headerRefs).length > 0
        ? { headerRefs }
        : {}),
    };
  }
  if (type === 'SMTP') {
    const allowed = new Set([
      'type',
      'host',
      'port',
      'secure',
      'from',
      'to',
      'username',
      'hasPassword',
    ]);
    if (Object.keys(config).some((field) => !allowed.has(field)))
      invalid('SMTP channel configuration contains unsupported fields.');
    const smtpHost = host(config.host);
    const port = integer(config.port, 'SMTP port', 1, 65535);
    if (typeof config.secure !== 'boolean')
      invalid('SMTP secure flag must be a boolean.');
    const from = text(config.from, 'SMTP sender address', 320).trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(from)) {
      invalid('SMTP sender address must be a valid email address.');
    }
    if (
      !Array.isArray(config.to) ||
      config.to.length === 0 ||
      config.to.length > 32
    ) {
      invalid('SMTP recipients must contain 1 to 32 email addresses.');
    }
    const to = config.to.map((entry) => {
      const addr = text(entry, 'SMTP recipient address', 320).trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(addr)) {
        invalid('SMTP recipient address must be a valid email address.');
      }
      return addr;
    });
    const username =
      config.username === undefined
        ? undefined
        : text(config.username, 'SMTP username', 320);
    if (username !== undefined && hasInvalidEnvSyntax(username)) {
      invalid('Environment reference syntax must use ${NAME}.');
    }
    if (typeof config.hasPassword !== 'boolean') {
      invalid('SMTP password presence flag must be a boolean.');
    }
    return {
      type: 'SMTP',
      host: smtpHost,
      port,
      secure: config.secure,
      from,
      to,
      ...(username === undefined ? {} : { username }),
      hasPassword: config.hasPassword,
    };
  }
  if (type === 'TELEGRAM') {
    const allowed = new Set(['type', 'chatId', 'hasBotToken']);
    if (Object.keys(config).some((field) => !allowed.has(field)))
      invalid('Telegram channel configuration contains unsupported fields.');
    const chatId = text(config.chatId, 'Telegram chat ID', 128).trim();
    if (typeof config.hasBotToken !== 'boolean' || !config.hasBotToken) {
      invalid('Telegram channel requires an encrypted bot token.');
    }
    return { type: 'TELEGRAM', chatId, hasBotToken: true };
  }
  if (type === 'SLACK' || type === 'DISCORD') {
    const allowed = new Set(['type', 'url', 'hasEncryptedUrl']);
    if (Object.keys(config).some((field) => !allowed.has(field)))
      invalid(`${type} channel configuration contains unsupported fields.`);
    const urlValue = text(config.url, `${type} webhook URL`, 8192);
    if (hasInvalidEnvSyntax(urlValue)) {
      invalid('Environment reference syntax must use ${NAME}.');
    }
    if (typeof config.hasEncryptedUrl !== 'boolean') {
      invalid(`${type} encrypted URL flag must be a boolean.`);
    }
    if (
      !config.hasEncryptedUrl &&
      urlValue !== '[encrypted]' &&
      !hasEnvReference(urlValue)
    ) {
      validateHttpUrlTemplate(urlValue, `${type} webhook URL`);
    }
    return {
      type,
      url: urlValue,
      hasEncryptedUrl: config.hasEncryptedUrl,
    };
  }
  return invalid(
    'Channel type must be WEBHOOK, SMTP, CONSOLE, TELEGRAM, SLACK, or DISCORD.',
  );
}

export function normalizeChannelInput(input: ChannelInput) {
  const key = stableKey(input.key, 'Channel key');
  const name = text(input.name, 'Channel name', 200).trim();
  if (input.source !== 'yaml' && input.source !== 'ui')
    invalid('Channel source must be yaml or ui.');
  if (input.enabled !== undefined && typeof input.enabled !== 'boolean')
    invalid('Channel enabled flag must be a boolean.');
  const config = normalizeChannelConfig(input.config);
  return {
    key,
    name,
    source: input.source,
    enabled: input.enabled ?? true,
    config,
  };
}

const ERROR_CODES = new Set<AnyErrorCode>([
  'TIMEOUT',
  'CONNECTION_REFUSED',
  'NETWORK_ERROR',
  'DNS_ERROR',
  'DNS_MISMATCH',
  'TLS_ERROR',
  'CERTIFICATE_EXPIRING',
  'HTTP_STATUS',
  'BODY_MISMATCH',
  'BODY_TOO_LARGE',
  'INVALID_TARGET',
  'HEARTBEAT_MISSED',
  'HEARTBEAT_FAILED_SIGNAL',
]);

export function validateResult(result: ProbeResult): void {
  integer(result.checkedAt, 'Check timestamp');
  if (!Number.isFinite(result.latencyMs) || result.latencyMs < 0)
    invalid('Check latency must be a finite nonnegative number.');
  if (!['UP', 'DEGRADED', 'DOWN', 'CANCELLED'].includes(result.status))
    invalid('Check status is invalid.');
  if (
    (result.status === 'DOWN' || result.status === 'DEGRADED') &&
    !ERROR_CODES.has(result.errorCode)
  )
    invalid('Check error code is invalid.');
  if (result.statusCode !== undefined)
    integer(result.statusCode, 'HTTP status', 100, 599);
  if (result.daysRemaining !== undefined)
    integer(result.daysRemaining, 'Certificate days remaining');
}
