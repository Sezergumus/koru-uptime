// Verifies TLS identity and trust before evaluating certificate expiry warnings.
import { isIP } from 'node:net';
import { connect, getCACertificates } from 'node:tls';
import type { ProbeResult, SslMonitor } from '../../shared/types.ts';
import { boundedProbe, ProbeFailure } from './common.ts';

export function probeSsl(
  monitor: SslMonitor,
  signal: AbortSignal,
): Promise<ProbeResult> {
  return boundedProbe(
    monitor.timeoutMs,
    signal,
    'TLS_ERROR',
    (abort) =>
      new Promise((resolve, reject) => {
        const socket = connect({
          host: monitor.host,
          port: monitor.port,
          ...(isIP(monitor.host) ? {} : { servername: monitor.host }),
          ...(monitor.ca
            ? { ca: [...getCACertificates('default'), monitor.ca] }
            : {}),
          rejectUnauthorized: true,
        });
        const cancel = () => {
          socket.destroy();
          reject(abort.reason);
        };
        abort.addEventListener('abort', cancel, { once: true });
        socket.once('error', reject);
        socket.once('secureConnect', () => {
          const expiry = Date.parse(socket.getPeerCertificate().valid_to);
          socket.destroy();
          if (!Number.isFinite(expiry)) {
            reject(new ProbeFailure('TLS_ERROR'));
            return;
          }
          const remainingMs = expiry - Date.now();
          const daysRemaining = Math.max(
            0,
            Math.floor(remainingMs / 86_400_000),
          );
          resolve(
            remainingMs <= monitor.warnDays * 86_400_000
              ? {
                  status: 'DEGRADED',
                  errorCode: 'CERTIFICATE_EXPIRING',
                  daysRemaining,
                }
              : { status: 'UP', daysRemaining },
          );
        });
        socket.once('close', () => abort.removeEventListener('abort', cancel));
        if (abort.aborted) cancel();
      }),
  );
}
