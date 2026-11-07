// Validates persisted inputs before they can introduce invalid state or secret fields.
import { X509Certificate } from 'node:crypto';
import { isIP } from 'node:net';
import type { MonitorInput } from '../shared/storageTypes.ts';
import type { Monitor, ProbeErrorCode, ProbeResult } from '../shared/types.ts';
import { StorageError } from './storageError.ts';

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

function host(value: unknown): string {
  const result = text(value, 'Host', 253);
  if (/[\s/?#@[\]]/.test(result))
    invalid(
      'Host must not contain credentials, whitespace, brackets, or a URL path.',
    );
  return result;
}

export function normalizeMonitorConfig(value: unknown): Monitor {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    invalid('Monitor configuration must be an object.');
  const config = value as Record<string, unknown>;
  const timeoutMs = integer(config.timeoutMs, 'Probe timeout', 1, 300_000);
  const fields: Record<string, string[]> = {
    HTTP: ['url', 'expectedStatus', 'contains'],
    TCP: ['host', 'port'],
    DNS: ['host', 'record', 'expectedAddress', 'server'],
    SSL: ['host', 'port', 'warnDays', 'ca'],
  };
  const type = config.type;
  if (typeof type !== 'string' || !Object.hasOwn(fields, type))
    invalid('Monitor type must be HTTP, TCP, DNS, or SSL.');
  const allowed = new Set(['type', 'timeoutMs', ...(fields[type] ?? [])]);
  if (Object.keys(config).some((field) => !allowed.has(field)))
    invalid('Monitor configuration contains unsupported fields.');
  switch (type) {
    case 'HTTP': {
      let url: URL;
      try {
        url = new URL(text(config.url, 'HTTP URL', 8192));
      } catch {
        invalid('HTTP URL must be a valid http:// or https:// URL.');
      }
      if (
        !['http:', 'https:'].includes(url.protocol) ||
        url.username ||
        url.password ||
        url.hash
      ) {
        invalid(
          'HTTP URL must use http or https and contain no URL credentials or fragment.',
        );
      }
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
      return {
        type,
        timeoutMs,
        url: url.href,
        ...(expectedStatus === undefined ? {} : { expectedStatus }),
        ...(config.contains === undefined
          ? {}
          : { contains: config.contains as string }),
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
  const key = text(input.key, 'Monitor key', 128);
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(key))
    invalid(
      'Monitor key must start with a letter or digit and contain only letters, digits, dots, underscores, and hyphens.',
    );
  const name = text(input.name, 'Monitor name', 200).trim();
  if (input.source !== 'yaml' && input.source !== 'ui')
    invalid('Monitor source must be yaml or ui.');
  const config = normalizeMonitorConfig(input.config);
  const intervalSeconds = integer(
    input.intervalSeconds ?? 60,
    'Monitor interval',
    1,
    86400,
  );
  if (config.timeoutMs >= intervalSeconds * 1000)
    invalid('Probe timeout must be shorter than the monitor interval.');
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
  };
}

const ERROR_CODES = new Set<ProbeErrorCode>([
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
