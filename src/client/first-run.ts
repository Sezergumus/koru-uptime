// Turns a typed address into a monitor and tells whether anyone would hear about an outage.
import type {
  ClientMonitor,
  ClientMonitorConfig,
  NotificationChannel,
} from './types.ts';

export type QuickMonitor = {
  readonly key: string;
  readonly name: string;
  readonly config: ClientMonitorConfig;
};

const TIMEOUT_MS = 10_000;
const HELP = 'Enter an address such as example.com or tcp://localhost:5432.';

// Private addresses rarely have a certificate, so they start with plain HTTP.
function isLocal(host: string): boolean {
  return (
    host === 'localhost' ||
    host.startsWith('[') ||
    /^(10|127|192\.168|172\.(1[6-9]|2\d|3[01]))\./.test(host) ||
    /\.(local|localhost|lan|internal|home\.arpa)$/.test(host)
  );
}

export function parseQuickAddress(
  text: string,
): { readonly monitor: QuickMonitor } | { readonly error: string } {
  const typed = text.trim();
  const hasScheme = /^[a-z][a-z\d+.-]*:\/\//i.test(typed);
  let url: URL;
  try {
    // TCP addresses are read as HTTP, which gives them the same host and port rules.
    url = new URL(
      hasScheme ? typed.replace(/^tcp:/i, 'http:') : `http://${typed}`,
    );
  } catch {
    return { error: HELP };
  }
  if (typed === '' || !/^https?:$/.test(url.protocol)) return { error: HELP };
  if (url.username || url.password) {
    return { error: 'Leave the user name and password out of the address.' };
  }
  const isTcp = /^tcp:/i.test(typed);
  if (!hasScheme) {
    if (!isLocal(url.hostname) && !url.hostname.includes('.')) {
      return { error: HELP };
    }
    if (!isLocal(url.hostname)) url.protocol = 'https:';
  }
  const port = isTcp ? (typed.match(/:(\d+)\/?$/)?.[1] ?? '') : url.port;
  if (isTcp && port === '') {
    return { error: 'Add the port, for example tcp://localhost:5432.' };
  }
  const path = isTcp || url.pathname === '/' ? '' : url.pathname;
  const name =
    `${url.hostname.replace(/^www\./, '')}${port ? `:${port}` : ''}${path}`.slice(
      0,
      200,
    );
  const key =
    name
      .toLowerCase()
      .replace(/[^a-z\d]+/g, '-')
      .slice(0, 60)
      .replace(/^-|-$/g, '') || 'monitor';
  return {
    monitor: {
      key,
      name,
      config: isTcp
        ? {
            type: 'TCP',
            host: url.hostname.replace(/^\[|\]$/g, ''),
            port: Number(port),
            timeoutMs: TIMEOUT_MS,
          }
        : { type: 'HTTP', url: url.href, timeoutMs: TIMEOUT_MS },
    },
  };
}

// Console channels only write to the server log, so nobody is told by them.
export function channelsThatReachSomeone(
  channels: readonly NotificationChannel[],
): string[] {
  return channels
    .filter((c) => c.enabled && c.type !== 'CONSOLE')
    .map((c) => c.key);
}

export function notificationGap(
  monitors: readonly ClientMonitor[],
  channels: readonly NotificationChannel[],
): 'no-channel' | 'unused' | null {
  if (monitors.length === 0) return null;
  const reachable = channelsThatReachSomeone(channels);
  if (reachable.length === 0) return 'no-channel';
  // Monitors from koru.yml choose their channels in the file, so they are left out here.
  const editable = monitors.filter((m) => m.source === 'ui');
  const isUnused = (m: ClientMonitor) =>
    m.channels !== undefined && !m.channels.some((k) => reachable.includes(k));
  return editable.length > 0 && monitors.every(isUnused) ? 'unused' : null;
}
