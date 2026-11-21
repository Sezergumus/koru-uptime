// Extends notification channel types to include Telegram, Slack, and Discord.
export const extensionsSchema = `
CREATE TABLE channels_new (
  id INTEGER PRIMARY KEY,
  key TEXT NOT NULL UNIQUE CHECK(length(key) BETWEEN 1 AND 128),
  name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 200),
  source TEXT NOT NULL CHECK(source IN ('yaml', 'ui')),
  type TEXT NOT NULL CHECK(type IN ('WEBHOOK', 'SMTP', 'CONSOLE', 'TELEGRAM', 'SLACK', 'DISCORD')),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0, 1)),
  config TEXT NOT NULL CHECK(json_valid(config)),
  created_at INTEGER NOT NULL CHECK(created_at >= 0),
  updated_at INTEGER NOT NULL CHECK(updated_at >= created_at),
  CHECK(json_extract(config, '$.type') IS type)
) STRICT;

INSERT INTO channels_new SELECT * FROM channels;
DROP TABLE channels;
ALTER TABLE channels_new RENAME TO channels;
`;
