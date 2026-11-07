// Resolves addresses with a private cancellable resolver for each check.
import { Resolver } from 'node:dns/promises';
import type { DnsMonitor, ProbeResult } from '../../shared/types.ts';
import { boundedProbe, ProbeFailure } from './common.ts';

export function probeDns(
  monitor: DnsMonitor,
  signal: AbortSignal,
): Promise<ProbeResult> {
  return boundedProbe(monitor.timeoutMs, signal, 'DNS_ERROR', async (abort) => {
    const resolver = new Resolver({ timeout: monitor.timeoutMs, tries: 1 });
    if (monitor.server) resolver.setServers([monitor.server]);
    const cancel = () => resolver.cancel();
    abort.addEventListener('abort', cancel, { once: true });
    try {
      abort.throwIfAborted();
      const addresses =
        monitor.record === 'A'
          ? await resolver.resolve4(monitor.host)
          : await resolver.resolve6(monitor.host);
      if (addresses.length === 0) throw new ProbeFailure('DNS_ERROR');
      if (
        monitor.expectedAddress !== undefined &&
        !addresses.some((address) =>
          monitor.record === 'AAAA'
            ? new URL(`http://[${address}]/`).hostname ===
              new URL(`http://[${monitor.expectedAddress}]/`).hostname
            : address === monitor.expectedAddress,
        )
      ) {
        throw new ProbeFailure('DNS_MISMATCH');
      }
      return { status: 'UP' };
    } finally {
      abort.removeEventListener('abort', cancel);
      resolver.cancel();
    }
  });
}
