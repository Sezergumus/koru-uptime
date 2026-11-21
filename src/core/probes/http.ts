// Checks HTTP status and optional bounded body assertions without following redirects.
import type { ProbeResult, ResolvedHttpMonitor } from '../../shared/types.ts';
import { boundedProbe, ProbeFailure } from './common.ts';

export const MAX_BODY_BYTES = 1024 * 1024;

export function probeHttp(
  monitor: ResolvedHttpMonitor,
  signal: AbortSignal,
): Promise<ProbeResult> {
  return boundedProbe(
    monitor.timeoutMs,
    signal,
    'NETWORK_ERROR',
    async (abort) => {
      const url = new URL(monitor.url);
      if (
        !['http:', 'https:'].includes(url.protocol) ||
        url.username ||
        url.password
      ) {
        throw new ProbeFailure('INVALID_TARGET');
      }
      const response = await fetch(url, {
        signal: abort,
        redirect: 'manual',
        headers: {
          ...monitor.headers,
          'user-agent': 'koru/0.1',
        },
      });
      const metadata = { statusCode: response.status };
      const reader = response.body?.getReader();
      try {
        const matches =
          monitor.expectedStatus === undefined
            ? response.status >= 200 && response.status <= 299
            : response.status === monitor.expectedStatus;
        if (!matches) throw new ProbeFailure('HTTP_STATUS', metadata);
        if (monitor.contains !== undefined) {
          const chunks: Uint8Array[] = [];
          let bytes = 0;
          if (reader) {
            for (;;) {
              const chunk = await reader.read();
              if (chunk.done) break;
              bytes += chunk.value.byteLength;
              if (bytes > MAX_BODY_BYTES) {
                throw new ProbeFailure('BODY_TOO_LARGE', metadata);
              }
              chunks.push(chunk.value);
            }
          }
          if (
            !Buffer.concat(chunks, bytes)
              .toString('utf8')
              .includes(monitor.contains)
          ) {
            throw new ProbeFailure('BODY_MISMATCH', metadata);
          }
        }
        return { status: 'UP', ...metadata };
      } finally {
        await reader?.cancel().catch(() => undefined);
        reader?.releaseLock();
      }
    },
  );
}
