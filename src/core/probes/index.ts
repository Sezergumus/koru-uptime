// Dispatches monitor types without importing storage, HTTP adapters, or UI code.
import type { Monitor, ProbeResult } from '../../shared/types.ts';
import { probeDns } from './dns.ts';
import { probeHttp } from './http.ts';
import { probeSsl } from './ssl.ts';
import { probeTcp } from './tcp.ts';

export function runProbe(
  monitor: Monitor,
  signal: AbortSignal,
): Promise<ProbeResult> {
  switch (monitor.type) {
    case 'HTTP':
      return probeHttp(monitor, signal);
    case 'TCP':
      return probeTcp(monitor, signal);
    case 'DNS':
      return probeDns(monitor, signal);
    case 'SSL':
      return probeSsl(monitor, signal);
  }
}
