// Applies immutable numbered migrations and advances their version only after commit.
import type Database from 'better-sqlite3';
import { StorageError } from '../storageError.ts';
import { initialSchema } from './001Initial.ts';
import { rollupSchema } from './002Rollups.ts';
import { phase2Schema } from './003Phase2.ts';
import { extensionsSchema } from './004Extensions.ts';

export type Migration = {
  readonly version: number;
  readonly name: string;
  readonly sql: string;
  readonly disableForeignKeys?: boolean;
};

export const MIGRATIONS: readonly Migration[] = [
  { version: 1, name: 'initial', sql: initialSchema },
  { version: 2, name: 'rollups', sql: rollupSchema },
  {
    version: 3,
    name: 'phase2',
    sql: phase2Schema,
    disableForeignKeys: true,
  },
  {
    version: 4,
    name: 'extensions',
    sql: extensionsSchema,
  },
];

export function schemaVersion(db: Database.Database): number {
  const settings = db
    .prepare(
      "SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'settings'",
    )
    .get();
  if (!settings) return 0;
  const row = db
    .prepare<[string], { value: string }>(
      'SELECT value FROM settings WHERE key = ?',
    )
    .get('schema_version');
  if (
    !row ||
    !/^(0|[1-9]\d*)$/.test(row.value) ||
    !Number.isSafeInteger(Number(row.value))
  ) {
    throw new StorageError(
      'SCHEMA_INVALID',
      'Database schema version is missing or invalid. Restore a valid backup before starting.',
    );
  }
  return Number(row.value);
}

export function applyMigrations(
  db: Database.Database,
  migrations: readonly Migration[] = MIGRATIONS,
): number {
  if (
    migrations.length === 0 ||
    migrations.some((migration, index) => migration.version !== index + 1)
  ) {
    throw new StorageError(
      'SCHEMA_INVALID',
      'Migrations must be a nonempty contiguous sequence starting at version 1.',
    );
  }
  const current = schemaVersion(db);
  if (current > migrations.length) {
    throw new StorageError(
      'SCHEMA_TOO_NEW',
      'Database was created by a newer Koru version. Upgrade Koru before opening it.',
    );
  }
  for (const migration of migrations.slice(current)) {
    const restoreFk =
      migration.disableForeignKeys &&
      db.pragma('foreign_keys', { simple: true }) === 1;
    if (restoreFk) {
      db.pragma('foreign_keys = OFF');
    }
    try {
      db.transaction(() => {
        db.exec(migration.sql);
        if (migration.disableForeignKeys) {
          const violations = db.pragma('foreign_key_check') as unknown[];
          if (violations.length > 0) {
            throw new Error(
              'Foreign key integrity check failed after schema migration.',
            );
          }
        }
        db.prepare(
          'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
        ).run('schema_version', String(migration.version));
      }).immediate();
    } catch (cause) {
      throw new StorageError(
        'MIGRATION_FAILED',
        `Migration ${migration.version} failed and was rolled back. Check database integrity before retrying.`,
        { cause },
      );
    } finally {
      if (restoreFk) {
        db.pragma('foreign_keys = ON');
      }
    }
  }
  return migrations.length;
}
