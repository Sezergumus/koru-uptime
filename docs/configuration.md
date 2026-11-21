# YAML configuration and continuous CLI

Phase 1 step 6 adds a strict `koru.yml` loader, `koru validate`, an atomic idempotent monitor sync, and `koru run`. The loader lives in `src/core/config.ts` and the sync in `src/core/configSync.ts`; both are independent of CLI and server code.

## File format

```yaml
version: 1
defaults:
  interval_seconds: 60
  timeout_ms: 10000
  failure_threshold: 3
  recovery_threshold: 2
retention:
  raw_hours: 24
  hourly_days: 30
  daily_days: 400
monitors:
  - key: api-health
    name: API health
    type: HTTP
    url: https://example.com/health
    expected_status: 200
    contains: ok
  - key: postgres
    name: Postgres
    type: TCP
    host: 127.0.0.1
    port: 5432
  - key: public-dns
    name: Public DNS
    type: DNS
    host: example.com
    record: A # A (default) or AAAA
    expected_address: 192.0.2.1
    server: 192.0.2.53:53
  - key: api-certificate
    name: API certificate
    type: SSL
    host: example.com
    port: 443
    warn_days: 14
```

- `version` (must be `1`) and `monitors` are required. `defaults` and `retention` are optional; the values above are the defaults. An empty `monitors` list is valid and archives every YAML monitor on the next run.
- Every monitor requires `key` (letters, digits, `.`, `_`, `-`; unique) and `name`. `interval_seconds` (1–86400), `timeout_ms` (1–300000), `failure_threshold`, and `recovery_threshold` (1–100) override the defaults per monitor. The timeout must be shorter than the interval.
- Type-specific fields are listed above. HTTP accepts `http`/`https` URLs without credentials or fragments. Redirects are not followed.
- At most 1,000 monitors and 1 MiB per file.
- Retention limits: `raw_hours` 1–87600, `hourly_days` and `daily_days` 1–36500.

## Supported Features and Validation

Validation collects every issue before failing and supports:

- top-level `version: 1`, `defaults` (including default `channels`), `retention`, `channels` (`CONSOLE`, `WEBHOOK`, `SMTP`, `TELEGRAM`, `SLACK`, `DISCORD`), and `monitors` (`HTTP`, `TCP`, `DNS`, `SSL`, and `HEARTBEAT` in `serve` mode);
- `ca_file` on `SSL` monitors (resolved relative to `koru.yml`, read as UTF-8 PEM certificates up to 1 MiB);
- `${NAME}` environment references in HTTP/Webhook URLs, HTTP/Webhook `headers`, Webhook `secret`, SMTP `username`/`password`, Telegram `bot_token`, and Slack/Discord webhook `url` (resolved values are encrypted with AES-256-GCM under `KORU_SECRET_KEY`, while references stay preserved for display);
- monitor organization metadata: `project`, `group`, `published` (status page visibility), and `channels`.

Validation rejects:

- unknown or misplaced fields, including `mode` and fields of another monitor type;
- duplicate YAML mapping keys, duplicate monitor/channel keys, YAML aliases/anchors, custom tags, merge keys, and multiple documents;
- `HEARTBEAT` monitors when validating for `koru run` (which has no HTTP listener to receive pulses);
- references to absent channel keys in `defaults.channels` or `monitors[].channels`;
- literal (non-`${NAME}`) secrets in `headers`, Webhook `secret`, SMTP `password`, or credential-looking HTTP URL query parameters;
- invalid ranges, non-integer numbers, and rules shared with storage (URL credentials, hosts, DNS server syntax, record families).

Diagnostics contain only a field path (for example `monitors[2].timeout_ms`) or a `line N, column M` position plus a fixed message. They never include configured values or raw parser text. Storage-rule messages are static and also omit values.

## `koru validate --config <file> [--json]`

Reads and validates the file. It never probes, loads SQLite, reads the environment, or creates files. Exit codes: 0 valid; 2 invalid, unreadable (including invalid UTF-8 or over 1 MiB), or bad arguments. `--json` prints `{"valid":true,"monitors":N,"types":{...}}` or `{"valid":false,"issues":[{"path","message"}]}` on stdout.

## Sync semantics

`syncYamlMonitors` runs inside one immediate SQLite transaction and compares the validated file with every stored monitor, including archived ones:

| Situation                                        | Result                                                                                                |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------- |
| Key not stored                                   | Create a `yaml` monitor.                                                                              |
| Stored monitor identical to the file             | No write at all; repeated sync is a no-op.                                                            |
| Name-only change                                 | Update the name. Health, streaks, and open incidents are preserved.                                   |
| Target, assertion, interval, timeout, thresholds | Update; health resets to UNKNOWN and an open incident closes with `configuration_changed`.            |
| YAML monitor missing from the file               | Archive it (open incident closes, history stays).                                                     |
| Archived key returns                             | Same monitor row, mode ACTIVE, health UNKNOWN, history intact.                                        |
| YAML monitor paused or in maintenance            | Returned to ACTIVE: YAML owns the mode of its monitors.                                               |
| Key already used by a UI-created monitor         | Fail with `SOURCE_CONFLICT` and roll back the whole sync. UI monitors are never modified or archived. |
| Any other storage failure                        | Roll back everything; the previous configuration stays active.                                        |

Callers pass inputs produced by `parseConfig`, which already normalizes them with the storage rules.

## `koru run --config <file> [--data-dir <dir>] [--quiet | --log-level <level>] [--json]`

1. Read and validate the file. An invalid file exits 2 before the data directory is created.
2. Open the data directory (default `./data`), which acquires exclusive engine ownership. A directory owned by another engine exits 1 with the ownership message.
3. Sync the monitors. A UI key collision exits 2; other storage failures exit 1. Ownership is released on every failure.
4. Create the engine with the file's `retention` applied to maintenance, then start it. The engine takes over closing the storage handle.
5. Print events until SIGINT or SIGTERM, then shut down gracefully (five-second probe grace, final flush, ownership release). A signal-initiated graceful stop exits 0 so service managers treat it as success; an engine or shutdown failure exits 1.

Console events cover `started`, `check`, `state`, `incident` (opened/resolved), and `stopped`. They contain the stable monitor key, status, rounded latency, safe error code, and HTTP status only. Names, targets, headers, response data, and paths never appear. Output is human-readable on an interactive terminal and JSON lines with `--json`, `LOG_FORMAT=json`, or a non-terminal stdout (`LOG_FORMAT=pretty` forces human output). Fatal diagnostics go to stderr as `koru: <safe message>`.

No HTTP listener, notification delivery, or heartbeat receiver is part of `run`.

## Reload boundary

Reload is explicit and offline: stop `koru run` (SIGINT/SIGTERM), edit the file, and start it again. The engine uses a static monitor snapshot and cannot accept live target, schedule, or mode changes, so no in-process reload is exposed. Because `run` re-syncs on every start, restarting applies additions, changes, and removals atomically and keeps history. There is no filesystem watcher.

## Tests

`test/config.test.ts` covers validation and redaction. `test/validateCli.test.ts` covers the command, exit codes, and the no-SQLite/no-file guarantee. `test/configSync.test.ts` uses real SQLite for idempotence, history, ownership, and rollback. `test/run.test.ts` runs the command in-process with injected signals against loopback targets (child-process signal delivery is unreliable on Windows). `test/dist.test.ts` repeats validate and run against the compiled output. No test uses the internet.
