// Attempts a TCP connection and closes the socket on every completion path.
import { createConnection } from 'node:net';
import type { ProbeResult, TcpMonitor } from '../../shared/types.ts';
import { boundedProbe } from './common.ts';

export function probeTcp(
  monitor: TcpMonitor,
  signal: AbortSignal,
): Promise<ProbeResult> {
  return boundedProbe(
    monitor.timeoutMs,
    signal,
    'NETWORK_ERROR',
    (abort) =>
      new Promise((resolve, reject) => {
        const socket = createConnection({
          host: monitor.host,
          port: monitor.port,
        });
        const cancel = () => {
          socket.destroy();
          reject(abort.reason);
        };
        abort.addEventListener('abort', cancel, { once: true });
        socket.once('error', reject);
        socket.once('connect', () => {
          socket.destroy();
          resolve({ status: 'UP' });
        });
        socket.once('close', () => abort.removeEventListener('abort', cancel));
        if (abort.aborted) cancel();
      }),
  );
}
