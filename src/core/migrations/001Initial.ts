// Creates the first durable monitor, observation, state, and incident schema.
export const initialSchema = `
CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
) STRICT;

CREATE TABLE monitors (
  id INTEGER PRIMARY KEY,
  key TEXT NOT NULL UNIQUE CHECK(length(key) BETWEEN 1 AND 128),
  name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 200),
  source TEXT NOT NULL CHECK(source IN ('yaml', 'ui')),
  type TEXT NOT NULL CHECK(type IN ('HTTP', 'TCP', 'DNS', 'SSL')),
  config TEXT NOT NULL CHECK(json_valid(config)),
  mode TEXT NOT NULL DEFAULT 'ACTIVE' CHECK(mode IN ('ACTIVE', 'PAUSED', 'MAINTENANCE', 'ARCHIVED')),
  interval_seconds INTEGER NOT NULL CHECK(interval_seconds BETWEEN 1 AND 86400),
  failure_threshold INTEGER NOT NULL CHECK(failure_threshold BETWEEN 1 AND 100),
  recovery_threshold INTEGER NOT NULL CHECK(recovery_threshold BETWEEN 1 AND 100),
  created_at INTEGER NOT NULL CHECK(created_at >= 0),
  updated_at INTEGER NOT NULL CHECK(updated_at >= created_at),
  CHECK(json_extract(config, '$.type') IS type),
  CHECK(json_type(config, '$.timeoutMs') IS 'integer'),
  CHECK(json_extract(config, '$.timeoutMs') BETWEEN 1 AND 300000),
  CHECK(json_extract(config, '$.timeoutMs') < interval_seconds * 1000)
) STRICT;

CREATE TABLE monitor_state (
  monitor_id INTEGER PRIMARY KEY REFERENCES monitors(id) ON DELETE RESTRICT,
  health TEXT NOT NULL DEFAULT 'UNKNOWN' CHECK(health IN ('UNKNOWN', 'UP', 'DEGRADED', 'DOWN')),
  failure_streak INTEGER NOT NULL DEFAULT 0 CHECK(failure_streak >= 0),
  recovery_streak INTEGER NOT NULL DEFAULT 0 CHECK(recovery_streak >= 0),
  first_failure_at INTEGER CHECK(first_failure_at >= 0),
  last_checked_at INTEGER CHECK(last_checked_at >= 0),
  last_transition_at INTEGER CHECK(last_transition_at >= 0),
  observed_since INTEGER CHECK(observed_since >= 0),
  stale_after INTEGER CHECK(stale_after >= last_checked_at)
) STRICT;

CREATE TABLE checks (
  id INTEGER PRIMARY KEY,
  monitor_id INTEGER NOT NULL REFERENCES monitors(id) ON DELETE RESTRICT,
  checked_at INTEGER NOT NULL CHECK(checked_at >= 0),
  latency_ms REAL NOT NULL CHECK(latency_ms >= 0),
  status TEXT NOT NULL CHECK(status IN ('UP', 'DEGRADED', 'DOWN')),
  error_code TEXT CHECK(error_code IN (
    'TIMEOUT', 'CONNECTION_REFUSED', 'NETWORK_ERROR', 'DNS_ERROR', 'DNS_MISMATCH',
    'TLS_ERROR', 'CERTIFICATE_EXPIRING', 'HTTP_STATUS', 'BODY_MISMATCH',
    'BODY_TOO_LARGE', 'INVALID_TARGET'
  )),
  status_code INTEGER CHECK(status_code BETWEEN 100 AND 599),
  days_remaining INTEGER CHECK(days_remaining >= 0),
  CHECK((status = 'UP' AND error_code IS NULL) OR (status <> 'UP' AND error_code IS NOT NULL))
) STRICT;
CREATE INDEX checks_monitor_time ON checks(monitor_id, checked_at);
CREATE INDEX checks_monitor_id ON checks(monitor_id, id);

CREATE TABLE incidents (
  id INTEGER PRIMARY KEY,
  monitor_id INTEGER NOT NULL REFERENCES monitors(id) ON DELETE RESTRICT,
  first_failure_at INTEGER NOT NULL CHECK(first_failure_at >= 0),
  confirmed_at INTEGER NOT NULL CHECK(confirmed_at >= first_failure_at),
  resolved_at INTEGER CHECK(resolved_at >= confirmed_at),
  resolution_reason TEXT CHECK(resolution_reason IN (
    'recovered', 'configuration_changed', 'paused', 'maintenance', 'archived'
  )),
  CHECK((resolved_at IS NULL AND resolution_reason IS NULL) OR
        (resolved_at IS NOT NULL AND resolution_reason IS NOT NULL))
) STRICT;
CREATE UNIQUE INDEX incidents_one_open ON incidents(monitor_id) WHERE resolved_at IS NULL;
CREATE INDEX incidents_monitor_time ON incidents(monitor_id, confirmed_at);
`;
