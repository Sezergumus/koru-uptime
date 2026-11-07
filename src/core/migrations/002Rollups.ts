// Adds resumable aggregation and immutable, confirmed coverage without rewriting schema 1.
export const rollupSchema = `
CREATE TABLE coverage_cursor (
  monitor_id INTEGER PRIMARY KEY REFERENCES monitors(id) ON DELETE RESTRICT,
  at INTEGER NOT NULL CHECK(at >= 0),
  kind TEXT NOT NULL CHECK(kind IN ('UP','DEGRADED','DOWN','UNKNOWN','UNOBSERVED','PAUSED','MAINTENANCE','ARCHIVED')),
  stale_after INTEGER CHECK(stale_after >= 0)
) STRICT;
CREATE TABLE coverage_spans (
  id INTEGER PRIMARY KEY,
  monitor_id INTEGER NOT NULL REFERENCES monitors(id) ON DELETE RESTRICT,
  start_at INTEGER NOT NULL CHECK(start_at >= 0),
  end_at INTEGER NOT NULL CHECK(end_at > start_at),
  kind TEXT NOT NULL CHECK(kind IN ('UP','DEGRADED','DOWN','UNKNOWN','UNOBSERVED','PAUSED','MAINTENANCE','ARCHIVED'))
) STRICT;
CREATE INDEX coverage_monitor_end ON coverage_spans(monitor_id, end_at);
CREATE INDEX coverage_retention ON coverage_spans(end_at, id);
CREATE INDEX checks_retention ON checks(checked_at, id);

CREATE TABLE rollup_progress (
  monitor_id INTEGER PRIMARY KEY REFERENCES monitors(id) ON DELETE RESTRICT,
  hourly_next INTEGER NOT NULL CHECK(hourly_next >= 0 AND hourly_next % 3600 = 0),
  daily_next INTEGER NOT NULL CHECK(daily_next >= 0 AND daily_next % 86400 = 0),
  sealed_before INTEGER NOT NULL CHECK(sealed_before >= 0)
) STRICT;
CREATE INDEX rollup_hourly_progress ON rollup_progress(hourly_next, monitor_id);
CREATE INDEX rollup_daily_progress ON rollup_progress(daily_next, monitor_id);
CREATE TABLE hourly_rollups (
  id INTEGER PRIMARY KEY,
  monitor_id INTEGER NOT NULL REFERENCES monitors(id) ON DELETE RESTRICT,
  bucket_start INTEGER NOT NULL CHECK(bucket_start >= 0 AND bucket_start % 3600 = 0),
  aggregate TEXT NOT NULL CHECK(json_valid(aggregate)),
  UNIQUE(monitor_id, bucket_start)
) STRICT;
CREATE TABLE daily_rollups (
  id INTEGER PRIMARY KEY,
  monitor_id INTEGER NOT NULL REFERENCES monitors(id) ON DELETE RESTRICT,
  bucket_start INTEGER NOT NULL CHECK(bucket_start >= 0 AND bucket_start % 86400 = 0),
  aggregate TEXT NOT NULL CHECK(json_valid(aggregate)),
  UNIQUE(monitor_id, bucket_start)
) STRICT;
CREATE TABLE rollup_work (
  monitor_id INTEGER PRIMARY KEY REFERENCES monitors(id) ON DELETE RESTRICT,
  bucket_start INTEGER NOT NULL CHECK(bucket_start >= 0 AND bucket_start % 3600 = 0),
  stage TEXT NOT NULL CHECK(stage IN ('checks','coverage','percentile')),
  cursor_time REAL NOT NULL,
  cursor_id INTEGER NOT NULL,
  seen INTEGER NOT NULL CHECK(seen >= 0),
  aggregate TEXT NOT NULL CHECK(json_valid(aggregate))
) STRICT;
CREATE INDEX hourly_retention ON hourly_rollups(bucket_start, id);
CREATE INDEX daily_retention ON daily_rollups(bucket_start, id);
CREATE TABLE rollup_latency_work (
  monitor_id INTEGER NOT NULL REFERENCES monitors(id) ON DELETE RESTRICT,
  latency_ms REAL NOT NULL CHECK(latency_ms >= 0),
  count INTEGER NOT NULL CHECK(count > 0),
  PRIMARY KEY(monitor_id, latency_ms)
) STRICT;

-- Schema 1 lacks historical confirmation and process boundaries: never reconstruct them from samples.
INSERT INTO coverage_cursor SELECT id, created_at, 'UNOBSERVED', NULL FROM monitors;
INSERT INTO rollup_progress
  SELECT id, first_at / 3600 * 3600, first_at / 86400 * 86400, 0
  FROM (SELECT m.id, min(m.created_at, coalesce((SELECT min(checked_at) FROM checks WHERE monitor_id = m.id), m.created_at)) AS first_at FROM monitors m);

CREATE TRIGGER initialize_monitor_aggregation AFTER INSERT ON monitors BEGIN
  INSERT INTO coverage_cursor VALUES (new.id, new.created_at, 'UNKNOWN', NULL);
  INSERT INTO rollup_progress VALUES (new.id, new.created_at / 3600 * 3600,
    new.created_at / 86400 * 86400, 0);
END;
`;
