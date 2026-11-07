// Provides safe failure messages for engine lifecycle and asynchronous boundaries.
export type EngineErrorCode =
  | 'INVALID_OPTIONS'
  | 'ENGINE_STATE'
  | 'BUFFER_CLOSED'
  | 'BUFFER_FULL'
  | 'STORAGE_FAILED'
  | 'PROBE_FAILED'
  | 'CONFIGURATION_CHANGED'
  | 'LISTENER_FAILED';

export class EngineError extends Error {
  readonly code: EngineErrorCode;

  constructor(code: EngineErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'EngineError';
    this.code = code;
  }
}

export function optionInteger(
  value: number,
  name: string,
  minimum: number,
  maximum: number,
): number {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new EngineError(
      'INVALID_OPTIONS',
      `${name} must be an integer from ${minimum} to ${maximum}.`,
    );
  }
  return value;
}
