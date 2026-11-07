// Bounds probe lifetimes and maps failures to diagnostics without target secrets.
import type {
  ProbeErrorCode,
  ProbeMetadata,
  ProbeObservation,
  ProbeOutcome,
  ProbeResult,
} from '../../shared/types.ts';

export class ProbeFailure extends Error {
  readonly code: ProbeErrorCode;
  readonly metadata: ProbeMetadata;

  constructor(code: ProbeErrorCode, metadata: ProbeMetadata = {}) {
    super(code);
    this.name = 'ProbeFailure';
    this.code = code;
    this.metadata = metadata;
  }
}

export async function boundedProbe(
  timeoutMs: number,
  parent: AbortSignal,
  fallback: ProbeErrorCode,
  operation: (signal: AbortSignal) => Promise<ProbeObservation>,
): Promise<ProbeResult> {
  const checkedAt = Math.floor(Date.now() / 1000);
  const startedAt = performance.now();
  const controller = new AbortController();
  const cancel = () => controller.abort();
  parent.addEventListener('abort', cancel, { once: true });
  if (parent.aborted) cancel();
  const validTimeout =
    Number.isInteger(timeoutMs) && timeoutMs >= 1 && timeoutMs <= 300_000;
  const timeout = setTimeout(cancel, validTimeout ? timeoutMs : 1);
  let result: ProbeOutcome;
  try {
    if (!validTimeout) {
      throw new ProbeFailure('INVALID_TARGET');
    }
    controller.signal.throwIfAborted();
    result = await operation(controller.signal);
    controller.signal.throwIfAborted();
  } catch (error) {
    if (parent.aborted) {
      result = { status: 'CANCELLED' };
    } else if (controller.signal.aborted) {
      result = { status: 'DOWN', errorCode: 'TIMEOUT' };
    } else if (error instanceof ProbeFailure) {
      result = { status: 'DOWN', errorCode: error.code, ...error.metadata };
    } else {
      const code =
        error instanceof Error && 'code' in error ? error.code : undefined;
      result = {
        status: 'DOWN',
        errorCode:
          code === 'ECONNREFUSED'
            ? 'CONNECTION_REFUSED'
            : code === 'ETIMEOUT' || code === 'ETIMEDOUT'
              ? 'TIMEOUT'
              : fallback,
      };
    }
  } finally {
    clearTimeout(timeout);
    parent.removeEventListener('abort', cancel);
  }
  return {
    ...result,
    checkedAt,
    latencyMs: Math.round((performance.now() - startedAt) * 100) / 100,
  };
}
