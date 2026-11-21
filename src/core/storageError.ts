// Gives storage and ownership failures stable codes without exposing raw inputs.
export type StorageErrorCode =
  | 'INVALID_INPUT'
  | 'DIRECTORY_LOCKED'
  | 'OWNERSHIP_LOST'
  | 'LOCK_IO_ERROR'
  | 'DATABASE_CLOSED'
  | 'DATABASE_ERROR'
  | 'SCHEMA_INVALID'
  | 'SCHEMA_TOO_NEW'
  | 'MIGRATION_FAILED'
  | 'CONSTRAINT_VIOLATION'
  | 'MONITOR_NOT_FOUND'
  | 'MONITOR_INACTIVE'
  | 'INVALID_TRANSITION'
  | 'SOURCE_CONFLICT'
  | 'SECRET_KEY_INVALID'
  | 'SECRET_DECRYPT_FAILED'
  | 'ENV_REFERENCE_UNRESOLVED'
  | 'CHANNEL_NOT_FOUND'
  | 'OUTBOX_NOT_FOUND'
  | 'USER_NOT_FOUND';

export class StorageError extends Error {
  readonly code: StorageErrorCode;

  constructor(code: StorageErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'StorageError';
    this.code = code;
  }
}
