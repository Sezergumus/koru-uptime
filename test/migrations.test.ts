// Proves migration atomicity, restart idempotence, and version compatibility checks.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import Database from 'better-sqlite3';
import {
  applyMigrations,
  MIGRATIONS,
  schemaVersion,
} from '../src/core/migrations/index.ts';

function seedSchemaOne(db: Database.Database) {
  applyMigrations(db, MIGRATIONS.slice(0, 1));
  db.prepare(`INSERT INTO monitors (key, name, source, type, config, interval_seconds, failure_threshold, recovery_threshold, created_at, updated_at)
    VALUES ('api', 'API', 'yaml', 'HTTP', ?, 60, 3, 2, 7200, 7200)`).run(
    JSON.stringify({ type: 'HTTP', url: 'http://127.0.0.1/', timeoutMs: 1000 }),
  );
  db.prepare(
    "INSERT INTO monitor_state (monitor_id, health, last_checked_at, stale_after) VALUES (1, 'DOWN', 7300, 7420)",
  ).run();
  db.prepare(
    "INSERT INTO checks (monitor_id, checked_at, latency_ms, status, error_code) VALUES (1, 7300, 1000, 'DOWN', 'TIMEOUT')",
  ).run();
}

test('schema 1 upgrades without inventing historical confirmation and the upgrade is idempotent', (t) => {
  const db = new Database(':memory:');
  t.after(() => db.close());
  seedSchemaOne(db);
  assert.equal(applyMigrations(db, MIGRATIONS.slice(0, 2)), 2);
  assert.deepEqual(db.prepare('SELECT * FROM coverage_cursor').get(), {
    monitor_id: 1,
    at: 7200,
    kind: 'UNOBSERVED',
    stale_after: null,
  });
  assert.deepEqual(db.prepare('SELECT * FROM rollup_progress').get(), {
    monitor_id: 1,
    hourly_next: 7200,
    daily_next: 0,
    sealed_before: 0,
  });
  assert.equal(
    db
      .prepare<[], { count: number }>('SELECT count(*) AS count FROM checks')
      .get()?.count,
    1,
  );
  assert.deepEqual(db.prepare('SELECT * FROM coverage_spans').all(), []);
  assert.equal(applyMigrations(db, MIGRATIONS.slice(0, 2)), 2);
  assert.equal(
    db
      .prepare<[], { count: number }>(
        'SELECT count(*) AS count FROM coverage_cursor',
      )
      .get()?.count,
    1,
  );
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('migration 2 failure rolls back coverage/progress bootstrap and preserves schema 1 data', (t) => {
  const db = new Database(':memory:');
  t.after(() => db.close());
  seedSchemaOne(db);
  db.exec(
    'CREATE TABLE hourly_rollups (sentinel INTEGER) STRICT; INSERT INTO hourly_rollups VALUES (42);',
  );
  assert.throws(() => applyMigrations(db), { code: 'MIGRATION_FAILED' });
  assert.equal(schemaVersion(db), 1);
  assert.equal(
    db
      .prepare("SELECT name FROM sqlite_schema WHERE name = 'coverage_cursor'")
      .get(),
    undefined,
  );
  assert.equal(
    db
      .prepare("SELECT name FROM sqlite_schema WHERE name = 'rollup_progress'")
      .get(),
    undefined,
  );
  assert.deepEqual(db.prepare('SELECT * FROM hourly_rollups').all(), [
    { sentinel: 42 },
  ]);
  assert.equal(
    db
      .prepare<[], { count: number }>('SELECT count(*) AS count FROM checks')
      .get()?.count,
    1,
  );
  db.exec('DROP TABLE hourly_rollups');
  assert.equal(applyMigrations(db, MIGRATIONS.slice(0, 2)), 2);
  assert.equal(applyMigrations(db), 4);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('a fresh database receives schema 1 exactly once', (t) => {
  const db = new Database(':memory:');
  t.after(() => db.close());
  assert.equal(schemaVersion(db), 0);
  assert.equal(applyMigrations(db, MIGRATIONS.slice(0, 1)), 1);
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run(
    'sentinel',
    'preserve',
  );
  assert.equal(applyMigrations(db, MIGRATIONS.slice(0, 1)), 1);
  assert.deepEqual(
    db.prepare('SELECT value FROM settings WHERE key = ?').get('sentinel'),
    { value: 'preserve' },
  );
  const tables = db
    .prepare(
      "SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name",
    )
    .all();
  assert.deepEqual(
    tables.map((row) => (row as { name: string }).name),
    ['checks', 'incidents', 'monitor_state', 'monitors', 'settings'],
  );
});

test('a failed first migration rolls back its schema and version bootstrap', (t) => {
  const db = new Database(':memory:');
  t.after(() => db.close());
  assert.throws(
    () =>
      applyMigrations(db, [
        {
          version: 1,
          name: 'broken',
          sql: 'CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL); CREATE TABLE partial (id INTEGER); INSERT INTO absent VALUES (1);',
        },
      ]),
    { code: 'MIGRATION_FAILED' },
  );
  assert.equal(schemaVersion(db), 0);
  assert.deepEqual(
    db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all(),
    [],
  );
  assert.equal(db.inTransaction, false);
});

test('a failed later migration preserves committed schema, data, and version', (t) => {
  const db = new Database(':memory:');
  t.after(() => db.close());
  applyMigrations(db);
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run(
    'sentinel',
    'before',
  );
  assert.throws(
    () =>
      applyMigrations(db, [
        ...MIGRATIONS,
        {
          version: MIGRATIONS.length + 1,
          name: 'broken',
          sql: "CREATE TABLE partial (id INTEGER); UPDATE settings SET value = 'changed' WHERE key = 'sentinel'; INSERT INTO absent VALUES (1);",
        },
      ]),
    { code: 'MIGRATION_FAILED' },
  );
  assert.equal(schemaVersion(db), MIGRATIONS.length);
  assert.deepEqual(
    db.prepare('SELECT value FROM settings WHERE key = ?').get('sentinel'),
    { value: 'before' },
  );
  assert.equal(
    db.prepare("SELECT name FROM sqlite_schema WHERE name = 'partial'").get(),
    undefined,
  );
});

test('successful earlier migrations remain committed when the next migration fails', (t) => {
  const db = new Database(':memory:');
  t.after(() => db.close());
  assert.throws(
    () =>
      applyMigrations(db, [
        ...MIGRATIONS,
        {
          version: MIGRATIONS.length + 1,
          name: 'good',
          sql: 'CREATE TABLE committed (id INTEGER PRIMARY KEY);',
        },
        {
          version: MIGRATIONS.length + 2,
          name: 'bad',
          sql: 'CREATE TABLE partial (id INTEGER); INSERT INTO absent VALUES (1);',
        },
      ]),
    { code: 'MIGRATION_FAILED' },
  );
  assert.equal(schemaVersion(db), MIGRATIONS.length + 1);
  assert.ok(
    db.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'committed'").get(),
  );
  assert.equal(
    db.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'partial'").get(),
    undefined,
  );
});

test('newer, invalid, and noncontiguous schema versions fail without applying changes', (t) => {
  const db = new Database(':memory:');
  t.after(() => db.close());
  assert.throws(
    () => applyMigrations(db, [{ version: 2, name: 'gap', sql: '' }]),
    { code: 'SCHEMA_INVALID' },
  );
  applyMigrations(db);
  db.prepare('UPDATE settings SET value = ? WHERE key = ?').run(
    '99',
    'schema_version',
  );
  assert.throws(() => applyMigrations(db), { code: 'SCHEMA_TOO_NEW' });
  for (const value of ['-1', '1.5', '01', 'NaN', '9007199254740992']) {
    db.prepare('UPDATE settings SET value = ? WHERE key = ?').run(
      value,
      'schema_version',
    );
    assert.throws(() => applyMigrations(db), { code: 'SCHEMA_INVALID' });
  }
  db.prepare('DELETE FROM settings WHERE key = ?').run('schema_version');
  assert.throws(() => applyMigrations(db), { code: 'SCHEMA_INVALID' });
});
