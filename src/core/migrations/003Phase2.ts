// Adds Phase 2 tables for notification outbox, encrypted secrets, channels, heartbeats, and auth.
export const phase2Schema = `
CREATE TABLE monitors_new (
  id INTEGER PRIMARY KEY,
  key TEXT NOT NULL UNIQUE CHECK(length(key) BETWEEN 1 AND 128),
  name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 200),
  source TEXT NOT NULL CHECK(source IN ('yaml', 'ui')),
  type TEXT NOT NULL CHECK(type IN ('HTTP', 'TCP', 'DNS', 'SSL', 'HEARTBEAT')),
  config TEXT NOT NULL CHECK(json_valid(config)),
  mode TEXT NOT NULL DEFAULT 'ACTIVE' CHECK(mode IN ('ACTIVE', 'PAUSED', 'MAINTENANCE', 'ARCHIVED')),
  interval_seconds INTEGER NOT NULL CHECK(interval_seconds BETWEEN 1 AND 86400),
  failure_threshold INTEGER NOT NULL CHECK(failure_threshold BETWEEN 1 AND 100),
  recovery_threshold INTEGER NOT NULL CHECK(recovery_threshold BETWEEN 1 AND 100),
  project TEXT NOT NULL DEFAULT 'Default' CHECK(length(project) BETWEEN 1 AND 128),
  group_name TEXT NOT NULL DEFAULT 'General' CHECK(length(group_name) BETWEEN 1 AND 128),
  published_on_status_page INTEGER NOT NULL DEFAULT 0 CHECK(published_on_status_page IN (0, 1)),
  channels TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(channels)),
  created_at INTEGER NOT NULL CHECK(created_at >= 0),
  updated_at INTEGER NOT NULL CHECK(updated_at >= created_at),
  CHECK(json_extract(config, '$.type') IS type),
  CHECK(
    type = 'HEARTBEAT' OR (
      json_type(config, '$.timeoutMs') IS 'integer' AND
      json_extract(config, '$.timeoutMs') BETWEEN 1 AND 300000 AND
      json_extract(config, '$.timeoutMs') < interval_seconds * 1000
    )
  ),
  CHECK(
    type <> 'HEARTBEAT' OR (
      json_type(config, '$.expectedEverySeconds') IS 'integer' AND
      json_extract(config, '$.expectedEverySeconds') BETWEEN 1 AND 86400 AND
      json_type(config, '$.graceSeconds') IS 'integer' AND
      json_extract(config, '$.graceSeconds') BETWEEN 0 AND 86400
    )
  )
) STRICT;

INSERT INTO monitors_new (
  id, key, name, source, type, config, mode, interval_seconds,
  failure_threshold, recovery_threshold, created_at, updated_at
)
SELECT id, key, name, source, type, config, mode, interval_seconds,
       failure_threshold, recovery_threshold, created_at, updated_at
FROM monitors;

DROP TABLE monitors;
ALTER TABLE monitors_new RENAME TO monitors;

CREATE TRIGGER initialize_monitor_aggregation AFTER INSERT ON monitors BEGIN
  INSERT INTO coverage_cursor VALUES (new.id, new.created_at, 'UNKNOWN', NULL);
  INSERT INTO rollup_progress VALUES (new.id, new.created_at / 3600 * 3600,
    new.created_at / 86400 * 86400, 0);
END;

CREATE TABLE checks_new (
  id INTEGER PRIMARY KEY,
  monitor_id INTEGER NOT NULL REFERENCES monitors(id) ON DELETE RESTRICT,
  checked_at INTEGER NOT NULL CHECK(checked_at >= 0),
  latency_ms REAL NOT NULL CHECK(latency_ms >= 0),
  status TEXT NOT NULL CHECK(status IN ('UP', 'DEGRADED', 'DOWN')),
  error_code TEXT CHECK(error_code IN (
    'TIMEOUT', 'CONNECTION_REFUSED', 'NETWORK_ERROR', 'DNS_ERROR', 'DNS_MISMATCH',
    'TLS_ERROR', 'CERTIFICATE_EXPIRING', 'HTTP_STATUS', 'BODY_MISMATCH',
    'BODY_TOO_LARGE', 'INVALID_TARGET', 'HEARTBEAT_MISSED', 'HEARTBEAT_FAILED_SIGNAL'
  )),
  status_code INTEGER CHECK(status_code BETWEEN 100 AND 599),
  days_remaining INTEGER CHECK(days_remaining >= 0),
  CHECK((status = 'UP' AND error_code IS NULL) OR (status <> 'UP' AND error_code IS NOT NULL))
) STRICT;

INSERT INTO checks_new SELECT * FROM checks;
DROP TABLE checks;
ALTER TABLE checks_new RENAME TO checks;

CREATE INDEX checks_monitor_time ON checks(monitor_id, checked_at);
CREATE INDEX checks_monitor_id ON checks(monitor_id, id);
CREATE INDEX checks_retention ON checks(checked_at, id);

CREATE TABLE secrets (
  scope TEXT NOT NULL CHECK(scope IN ('monitor', 'channel')),
  owner_key TEXT NOT NULL CHECK(length(owner_key) BETWEEN 1 AND 128),
  field TEXT NOT NULL CHECK(length(field) BETWEEN 1 AND 128),
  ciphertext TEXT NOT NULL,
  updated_at INTEGER NOT NULL CHECK(updated_at >= 0),
  PRIMARY KEY (scope, owner_key, field)
) STRICT;

CREATE TABLE channels (
  id INTEGER PRIMARY KEY,
  key TEXT NOT NULL UNIQUE CHECK(length(key) BETWEEN 1 AND 128),
  name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 200),
  source TEXT NOT NULL CHECK(source IN ('yaml', 'ui')),
  type TEXT NOT NULL CHECK(type IN ('WEBHOOK', 'SMTP', 'CONSOLE')),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0, 1)),
  config TEXT NOT NULL CHECK(json_valid(config)),
  created_at INTEGER NOT NULL CHECK(created_at >= 0),
  updated_at INTEGER NOT NULL CHECK(updated_at >= created_at),
  CHECK(json_extract(config, '$.type') IS type)
) STRICT;

CREATE TABLE notification_outbox (
  id INTEGER PRIMARY KEY,
  idempotency_key TEXT NOT NULL UNIQUE,
  monitor_id INTEGER NOT NULL REFERENCES monitors(id) ON DELETE RESTRICT,
  monitor_key TEXT NOT NULL,
  channel_key TEXT NOT NULL,
  incident_id INTEGER REFERENCES incidents(id) ON DELETE RESTRICT,
  transition TEXT NOT NULL CHECK(transition IN ('INCIDENT_OPENED', 'INCIDENT_RESOLVED')),
  payload TEXT NOT NULL CHECK(json_valid(payload)),
  state TEXT NOT NULL DEFAULT 'PENDING' CHECK(state IN ('PENDING', 'RETRYING', 'DELIVERED', 'FAILED')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts >= 0),
  next_retry_at INTEGER CHECK(next_retry_at >= 0),
  last_error TEXT,
  delivered_at INTEGER CHECK(delivered_at >= 0),
  created_at INTEGER NOT NULL CHECK(created_at >= 0),
  updated_at INTEGER NOT NULL CHECK(updated_at >= created_at)
) STRICT;

CREATE INDEX outbox_pending ON notification_outbox(state, next_retry_at, id);
CREATE INDEX outbox_channel ON notification_outbox(channel_key, created_at);

CREATE TABLE heartbeat_tokens (
  monitor_id INTEGER PRIMARY KEY REFERENCES monitors(id) ON DELETE RESTRICT,
  token_hash TEXT NOT NULL UNIQUE,
  token_preview TEXT NOT NULL,
  created_at INTEGER NOT NULL CHECK(created_at >= 0),
  rotated_at INTEGER CHECK(rotated_at >= 0)
) STRICT;

CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  username TEXT NOT NULL UNIQUE CHECK(length(username) BETWEEN 1 AND 64),
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'admin' CHECK(role IN ('admin')),
  created_at INTEGER NOT NULL CHECK(created_at >= 0),
  updated_at INTEGER NOT NULL CHECK(updated_at >= created_at)
) STRICT;

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL CHECK(expires_at >= 0),
  created_at INTEGER NOT NULL CHECK(created_at >= 0),
  revoked_at INTEGER CHECK(revoked_at >= 0)
) STRICT;

CREATE INDEX sessions_user ON sessions(user_id);
`;
