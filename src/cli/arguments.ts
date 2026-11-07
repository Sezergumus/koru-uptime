// Validates one-shot CLI arguments without echoing credential-bearing input.
import { readFile } from 'node:fs/promises';
import { isIP } from 'node:net';
import { parseArgs } from 'node:util';
import type { Monitor } from '../shared/types.ts';

export class UsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UsageError';
  }
}

function integer(
  value: string,
  name: string,
  minimum: number,
  maximum: number,
) {
  if (!/^\d+$/.test(value)) {
    throw new UsageError(
      `${name} must be an integer from ${minimum} to ${maximum}.`,
    );
  }
  const result = Number(value);
  if (!Number.isSafeInteger(result) || result < minimum || result > maximum) {
    throw new UsageError(
      `${name} must be an integer from ${minimum} to ${maximum}.`,
    );
  }
  return result;
}

function validateServer(server: string): void {
  if (isIP(server)) return;
  const match = /^(?:\[([^\]]+)\]|([^:]+)):(\d+)$/.exec(server);
  const host = match?.[1] ?? match?.[2];
  if (!host || !isIP(host) || !match?.[3]) {
    throw new UsageError(
      '--server must be an IP address with an optional port.',
    );
  }
  integer(match[3], '--server port', 1, 65535);
}

export async function parseCheck(args: string[]): Promise<{
  monitor: Monitor;
  json: boolean;
}> {
  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs({
      args,
      allowPositionals: true,
      strict: true,
      options: {
        timeout: { type: 'string' },
        status: { type: 'string' },
        contains: { type: 'string' },
        record: { type: 'string' },
        expect: { type: 'string' },
        server: { type: 'string' },
        'warn-days': { type: 'string' },
        ca: { type: 'string' },
        json: { type: 'boolean' },
      },
    });
  } catch {
    throw new UsageError('Invalid check options. Run koru --help for usage.');
  }
  const { values, positionals } = parsed;
  if (positionals.length !== 1 || !positionals[0]) {
    throw new UsageError(
      'Provide exactly one target URL. Run koru --help for usage.',
    );
  }
  const stringValue = (key: string): string | undefined => {
    const value = values[key];
    return typeof value === 'string' ? value : undefined;
  };
  let url: URL;
  try {
    url = new URL(positionals[0]);
  } catch {
    throw new UsageError(
      'Target must be an http://, https://, tcp://, dns://, or ssl:// URL.',
    );
  }
  if (url.username || url.password || url.hash || !url.hostname) {
    throw new UsageError(
      'Target must have a hostname and no URL credentials or fragment.',
    );
  }
  const timeoutMs = integer(
    stringValue('timeout') ?? '10000',
    '--timeout',
    1,
    300_000,
  );
  const json = values.json === true;
  const allowed = new Set(['timeout', 'json']);
  switch (url.protocol) {
    case 'http:':
    case 'https:':
      allowed.add('status');
      allowed.add('contains');
      break;
    case 'tcp:':
      break;
    case 'dns:':
      allowed.add('record');
      allowed.add('expect');
      allowed.add('server');
      break;
    case 'ssl:':
      allowed.add('warn-days');
      allowed.add('ca');
      break;
    default:
      throw new UsageError(
        'Supported target protocols are http, https, tcp, dns, and ssl.',
      );
  }
  for (const key of Object.keys(values)) {
    if (!allowed.has(key)) {
      throw new UsageError(`--${key} is not supported for this protocol.`);
    }
  }
  if (url.protocol === 'http:' || url.protocol === 'https:') {
    const expectedStatus = stringValue('status');
    const contains = stringValue('contains');
    if (contains !== undefined && Buffer.byteLength(contains) > 1024 * 1024) {
      throw new UsageError('--contains must not exceed 1 MiB.');
    }
    return {
      json,
      monitor: {
        type: 'HTTP',
        url: url.href,
        timeoutMs,
        ...(expectedStatus === undefined
          ? {}
          : { expectedStatus: integer(expectedStatus, '--status', 100, 599) }),
        ...(contains === undefined ? {} : { contains }),
      },
    };
  }
  if (url.pathname && url.pathname !== '/') {
    throw new UsageError('TCP, DNS, and SSL targets must not include a path.');
  }
  if (url.search) {
    throw new UsageError('TCP, DNS, and SSL targets must not include a query.');
  }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (url.protocol === 'dns:') {
    if (url.port)
      throw new UsageError('Set a DNS resolver port with --server.');
    const record = stringValue('record') ?? 'A';
    if (record !== 'A' && record !== 'AAAA') {
      throw new UsageError('--record must be A or AAAA.');
    }
    const expectedAddress = stringValue('expect');
    if (
      expectedAddress !== undefined &&
      isIP(expectedAddress) !== (record === 'A' ? 4 : 6)
    ) {
      throw new UsageError('--expect must be an IP address matching --record.');
    }
    const server = stringValue('server');
    if (server !== undefined) validateServer(server);
    return {
      json,
      monitor: {
        type: 'DNS',
        host,
        record,
        timeoutMs,
        ...(expectedAddress === undefined ? {} : { expectedAddress }),
        ...(server === undefined ? {} : { server }),
      },
    };
  }
  if (url.protocol === 'tcp:' && !url.port) {
    throw new UsageError('TCP targets require an explicit port.');
  }
  const port = integer(url.port || '443', 'Target port', 1, 65535);
  if (url.protocol === 'tcp:') {
    return { json, monitor: { type: 'TCP', host, port, timeoutMs } };
  }
  const warnDays = integer(
    stringValue('warn-days') ?? '14',
    '--warn-days',
    0,
    36500,
  );
  const caPath = stringValue('ca');
  let ca: string | undefined;
  if (caPath !== undefined) {
    try {
      ca = await readFile(caPath, 'utf8');
    } catch {
      throw new UsageError(
        'Unable to read the --ca PEM file. Check its path and permissions.',
      );
    }
    if (!ca.includes('-----BEGIN CERTIFICATE-----')) {
      throw new UsageError('--ca must contain a PEM certificate.');
    }
  }
  return {
    json,
    monitor: {
      type: 'SSL',
      host,
      port,
      timeoutMs,
      warnDays,
      ...(ca === undefined ? {} : { ca }),
    },
  };
}
