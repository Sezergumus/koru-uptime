# Koru architecture and product specification

Status: initial implementation agreement, 2026-11-07. Read with [context.md](context.md). Both documents are normative; update both when a shared decision changes. This document describes the target product, and the delivery table identifies what exists now.

## 1. Scope and delivery

Koru is a self-hosted, single-process monitoring engine with SQLite storage, a CLI, and an optional web adapter. The first delivery is a database-free one-shot checker. Do not imply that a monitoring daemon or UI already exists.

| Milestone         | Scope                                                                                          | Acceptance                                                                 |
| ----------------- | ---------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| First delivery    | Project scaffold; HTTP/TCP/DNS/SSL probes; `koru check`                                        | Offline integration tests, lint, typecheck, build, compiled CLI tests      |
| Phase 1 remainder | SQLite/migrations/ownership; scheduler; anti-flapping; buffer; roll-ups; YAML sync; `koru run` | Restart/ownership/retention/config tests, offline multi-monitor smoke test |
| Phase 2           | Durable notification outbox, SMTP/webhooks, heartbeats, authenticated headless HTTP server     | Delivery retry/idempotency, auth, redaction, heartbeat expiry tests        |
| Phase 3           | React/Vite UI, private/public SSE, sanitized status page                                       | Keyboard/accessibility checks; live-update performance with 200 monitors   |
| Phase 4           | Extensions and reassessment of `node:sqlite`                                                   | Written compatibility and resource measurements                            |

No runtime dependencies are needed for the first delivery. `better-sqlite3`, `yaml`, `express`, and `nodemailer` are installed for their respective features. The repository uses Business Source License 1.1 (`LICENSE`), granting free internal/self-hosted use while reserving commercial distribution and hosted/SaaS rights to the owner.

Delivered: Phase 1 (probes, `koru check`, SQLite storage/ownership, scheduler/anti-flapping/write-buffer engine, roll-ups/maintenance, YAML loader/sync, `koru validate`, `koru run`), Phase 2 (`notification_outbox` migration 3, AES-256-GCM secret storage via `KORU_SECRET_KEY`, console/webhook/SMTP delivery, heartbeats, local `koru setup`, authenticated `koru serve [--headless]`, and `koru status`), Phase 3 (live React/Vite SPA hydration, session auth, private/public SSE, and sanitized `/status`), and Phase 4 (200-monitor resource measurements and `node:sqlite` reassessment in [performance](docs/performance.md)).

## 2. Commands and modes

| Command                                 | Behavior                                                                             | HTTP listener | Database                    |
| --------------------------------------- | ------------------------------------------------------------------------------------ | ------------- | --------------------------- |
| `koru check <target> [options]`         | One isolated probe, structured or human output                                       | No            | No                          |
| `koru validate --config <file>`         | Validate schema, environment references, and mode compatibility; no probes or writes | No            | No                          |
| `koru run --config <file>`              | YAML-owned monitoring engine with console/notification subscribers                   | No            | Yes, exclusive engine owner |
| `koru serve --config <file>`            | Engine, authenticated management API, status page, UI                                | Yes           | Yes, exclusive engine owner |
| `koru serve --headless --config <file>` | Same HTTP and heartbeat capabilities, without the SPA                                | Yes           | Yes, exclusive engine owner |
| `koru status`                           | Read sanitized engine state from the authenticated API                               | No            | No direct database access   |

`check`, `validate`, `run`, `setup`, `serve`, `status`, `--help`, and `--version` are implemented. `run` configurations containing heartbeat monitors fail validation, because `run` cannot receive them. A notification channel unsupported in a selected mode also fails validation before the engine starts.

One-shot check interface:

```text
koru check https://example.com/health
koru check tcp://127.0.0.1:5432 --timeout 3000
koru check dns://example.com --record A --expect 192.0.2.1
koru check ssl://example.com:443 --warn-days 14
koru check http://127.0.0.1:8080/health --status 200 --contains ready --json
```

`--timeout` is an integer in milliseconds (default 10,000; range 1–300,000). HTTP defaults to GET and accepts 200–299; `--status` accepts one code from 100–599. Redirects are not followed automatically: a redirect is a response to assert explicitly, avoiding implicit requests to other targets. `--contains` checks case-sensitive UTF-8 text and rejects a body over 1 MiB; body reads share the overall timeout. Without a body assertion, cancel the response body after headers. Output never includes the target URL, body, DNS answers, or certificate subject; JSON includes status, UTC epoch-second start time, elapsed milliseconds, and safe diagnostics. Human output shows only status, duration, safe code, and available status/expiry metadata. Invalid options and credential-bearing URLs are rejected without echoing input.

`dns://` supports A and AAAA records, with optional `--expect` exact-address membership and `--server <ip[:port]>` for a chosen resolver. A per-probe Resolver is cancelled on timeout/shutdown. DNS failure messages never echo the hostname or resolver. SSL means a TLS handshake with certificate chain and hostname validation; no verification bypass. `--ca <file>` explicitly adds a PEM trust anchor for a private CA to the default system trust. `--warn-days` defaults to 14; a valid certificate with remaining lifetime at or below this threshold returns `DEGRADED`. IPv6 TCP/SSL targets use brackets, e.g. `tcp://[::1]:5432`.

Exit codes: 0 = UP; 1 = DOWN or DEGRADED; 2 = usage, configuration, or unavailable command; 130 = SIGINT cancellation; 143 = SIGTERM cancellation. Signals abort the current probe; cancellation is never a DOWN sample.

## 3. Monitor and probe contracts

The shared module contains types only. Probe functions receive immutable configuration and a caller-owned AbortSignal. They return a discriminated result (`UP`, `DEGRADED`, `DOWN`, `CANCELLED`) and own/close every socket, timer, resolver, and stream they create. They never log, persist, or mutate monitor state. Latency uses monotonic time; timestamps use integer UTC epoch seconds. Durations remain milliseconds and are not rounded to whole seconds.

Health is `UNKNOWN | UP | DEGRADED | DOWN`; operating mode is separately `ACTIVE | PAUSED | MAINTENANCE | ARCHIVED`. All modes may display the last known health, with a timestamp. `PAUSED`, `MAINTENANCE`, and `ARCHIVED` do not schedule checks in v1. Editing a target/assertion resets health to UNKNOWN and closes any incident with reason `configuration_changed`, preserving history.

Defaults: interval 60 seconds, timeout 10 seconds, failure threshold 3 consecutive DOWN results, recovery threshold 2 consecutive successful results. Timeout must be shorter than the interval. A successful result is UP or DEGRADED. Initial health remains UNKNOWN until either threshold is reached. Any success resets the failure streak; DOWN resets the recovery streak. From UP/DEGRADED, a successful result immediately selects UP/DEGRADED. From UNKNOWN/DOWN, two successful results select the latest successful health. Three failures select DOWN. CANCELLED changes no counters or health.

Only entry into DOWN opens an incident; only recovery from DOWN resolves it. Its start is the first failure in the confirmed streak, with a separate confirmation time. Effective DOWN begins at confirmation for uptime accounting, so already-finalized buckets are never rewritten by later confirmation. At most one open incident per monitor. Pausing, archiving, or entering maintenance closes an open incident with the corresponding reason and resets counters; resuming resets health to UNKNOWN. DEGRADED means a successful check exceeded an explicit latency/certificate warning threshold; failures waiting for confirmation do not become DEGRADED implicitly.

Scheduler: one min-heap, one wake-up timer, default global concurrency 10, jitter ±10%, no concurrent checks for the same key, no queue of missed checks. Due work coalesces after pauses. Scheduling uses monotonic time. On restart, stagger checks and start health at UNKNOWN until revalidated; retain previous incidents/history and reconcile any existing open incident instead of opening a duplicate. Clock discontinuities never create negative durations.

The delivered scheduler spreads initial checks across up to 1,000 ms, caps interval jitter at ±10%, and schedules the next interval from the last launch. A long-running check may have one immediately due successor after completion; missed intervals never allocate extra work. A full worker pool waits for completion rather than scheduling repeated zero-delay wakeups. Engine observation timestamps are clamped to a nondecreasing sequence per monitor when the wall clock goes backwards; monotonic due times/durations remain independent of wall-clock adjustments. Confirmation streaks are held in memory and restart from zero; the persisted state keeps the last confirmed transition plus flushed check/freshness metadata.

The current engine takes a static configuration snapshot on start, checks ownership/configuration before and after each probe, and fails safely if target/schedule/mode settings change while it is active. Stop the engine before applying those changes. `koru run` re-syncs the file on every start; live in-process reload is not implemented. Persisted data events are emitted only after commit; synchronous or asynchronous subscriber failures are isolated and reported as listenerError without replaying committed writes.

## 4. Configuration ownership

Phase 1 YAML shape, consumed by `koru validate` and `koru run` (full rules in [configuration](docs/configuration.md)):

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
    headers:
      Authorization: ${API_AUTHORIZATION}
  - key: postgres
    name: Postgres
    type: TCP
    host: 127.0.0.1
    port: 5432
  - key: public-dns
    name: Public DNS
    type: DNS
    host: example.com
    record: A
  - key: api-certificate
    name: API certificate
    type: SSL
    host: example.com
    port: 443
    warn_days: 14
```

Stable keys are unique within the instance. Configuration is validated fully before a transaction applies an idempotent diff. Reject unknown fields, duplicate keys, invalid timeouts, unsupported protocols, unresolved environment references, and references to absent channels. Environment interpolation accepts `${NAME}` references; secrets must be references, never literal YAML values. Preserve the reference for display/export; resolved values stay out of logs. Until encrypted secret storage ships with notifications, Phase 1 rejects every `${NAME}` reference and credential-looking URL query value, and does not support `headers`; see [configuration](docs/configuration.md).

Each monitor has `source = yaml | ui`. YAML owns YAML monitor settings; UI/API edits to them return 409 and direct the administrator to the file. UI-created monitors have independent keys; a collision fails the whole sync. Removing a YAML entry archives its monitor without deleting history. Re-adding the same key reactivates the same monitor with UNKNOWN health. The UI may run an immediate check for a YAML monitor but may not change its configuration/mode. Failed validation or sync leaves the previous configuration active. Reloads are explicit in v1, without a filesystem watcher.

## 5. Storage model and ownership

Use INTEGER row IDs internally and stable keys externally. All timestamps are integer UTC epoch seconds. A migration runs atomically and advances `settings.schema_version` only after success. Bootstrap `settings` in migration 1; an absent settings table means version zero. Run PRAGMAs from context before migrations; `auto_vacuum=INCREMENTAL` precedes any table creation.

Initial logical tables (final DDL ships with the database milestone):

Migration 1 ships `settings`, `monitors`, `monitor_state`, `checks`, and `incidents` as STRICT tables. Its unchanged DDL lives in `src/core/migrations/001Initial.ts`. Migration 2 adds confirmed coverage spans/cursors, hourly/daily aggregates, progress, and resumable aggregation work. Existing schema 1 health history cannot be reconstructed honestly and remains UNOBSERVED; retained raw samples still supply latency/outcome counts. The notification outbox remains deferred to its feature migration.

| Table                 | Required contents and constraints                                                                                                      |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `settings`            | Unique setting key and value, including schema version                                                                                 |
| `monitors`            | Unique stable key, source, type, validated configuration, mode, timestamps                                                             |
| `monitor_state`       | One row per monitor, health, streaks, last check, last transition, staleness/restart markers                                           |
| `checks`              | Monitor FK, checked_at, latency_ms, outcome, safe error/status/expiry metadata; index `(monitor_id, checked_at)`                       |
| `incidents`           | Monitor FK, first failure/confirmed/resolved times, resolution reason; partial unique index for one open incident per monitor          |
| `hourly_rollups`      | Unique `(monitor_id, bucket_start)`, outcome counts, covered health seconds, latency count/sum/min/max, exact p95, mergeable histogram |
| `daily_rollups`       | Unique `(monitor_id, bucket_start)`, summed counts/durations, merged latency histogram, approximate p95                                |
| `rollup_progress`     | Per-monitor completed bucket watermark, updated atomically with roll-ups                                                               |
| `notification_outbox` | Unique transition/channel delivery key, encrypted payload secrets/references, attempt count, retry time, delivery state                |

Prepared statements belong to a database connection, not a singleton shared across reopened databases. Foreign keys preserve history on archival; deleting a monitor's history is an explicit later operation.

The delivered storage API accepts stable monitor keys of 1–128 ASCII letters, digits, dots, underscores, and hyphens, starting with a letter or digit; names contain 1–200 characters. Intervals are 1–86,400 seconds, timeouts 1–300,000 milliseconds and strictly shorter than the interval, and confirmation thresholds 1–100. Unknown probe fields, URL credentials, invalid diagnostic codes, and nonfinite latency are rejected. Request headers and notification secrets are not accepted by this initial API; adding them requires the specified secret handling first.

`openDatabase(dataDirectory)` acquires `engine.lock` before opening or migrating `koru.db`. Opening preserves saved state for inspection; the engine calls `resetForRestart()` before scheduling. That reset invalidates active health/freshness while retaining incidents and historical samples. `commitTransition()` validates supplied thresholds and commits the triggering check, health, and incident changes in one transaction; the returned committed state and newly opened/resolved incident records support accurate post-commit events. The storage layer does not implement anti-flapping or send events/notifications; the engine owns those decisions and event subscriptions. Later notification support must extend this transaction with the outbox before it can deliver alerts. Raw check writes do not infer health and ignore CANCELLED samples.

One engine owns a data directory using an exclusive-create lock file with a random owner token and periodic heartbeat. A second engine exits before migrations or scheduling. Never automatically delete a lock solely because its heartbeat is old: PID reuse and suspended processes are possible. Crash recovery requires an explicit operator unlock after verifying the recorded process/host is inactive. Release only a lock whose token matches this engine. `check` does not acquire this lock. Data directories and SQLite files must reside on a local filesystem; network-shared storage is unsupported.

Ordinary samples flush within 5 s or 1,000 samples, whichever comes first; the total pending buffer is capped at 10,000. On a full buffer, stop scheduling, attempt a flush, and report a storage failure rather than grow memory or silently drop data. Critical transitions atomically persist the triggering check, state, incident, and outbox entry. Publish transition events only after commit. Recovered samples cannot be emitted twice just because subscribers reconnect. Outbox delivery is at least once, with a stable idempotency key; downstream receivers may see duplicates. Disk failures pause scheduling and never claim a successful save.

The delivered synchronous write buffer flushes an ordered prefix of ordinary samples before each critical transition, and the trigger is saved only by its transition transaction. Pending entries are removed only after commit. A failure rejects new samples, stops/aborts engine work, and starts cleanup; shutdown attempts one final flush of uncommitted entries and still reports the first failure even if that attempt succeeds. Already committed samples/events are not retried. Failed pending data is not a durable queue and may be lost when the process exits. Notification outbox entries remain deferred until Phase 2.

`synchronous=NORMAL` allows loss of recent commits on power failure. Unexpected process exit can also lose the ordinary sample buffer. Document those limits; shutdown flushing is not a durability guarantee.

## 6. Aggregation, uptime, retention

UTC buckets are half-open (`[start, end)`) and use clock-aligned hours/days. Uptime is time-weighted: `UP seconds / (UP + DEGRADED + DOWN seconds)`. DEGRADED is reported separately and reduces full-health uptime. UNKNOWN, PAUSED, MAINTENANCE, ARCHIVED, and unobserved periods are excluded from that denominator and reported as coverage gaps; an empty denominator returns null, never 100%.

A confirmed health observation covers time from its confirmation until the next transition or until `last_completed_check + 2 * interval`, whichever comes first. For heartbeat monitors, their configured deadline/grace defines freshness. No observations fill a process downtime gap. Restart begins a new observation period; historical incidents do not prove availability during downtime. Build duration buckets incrementally, splitting at boundaries and never extending coverage past the freshness deadline.

Exact hourly latency p95 uses finite, nonnegative latencies from UP/DEGRADED samples only, sorted ascending: element `ceil(0.95 * n) - 1`; no samples gives null. The implementation walks durable exact-value frequencies in bounded pages to select the same rank in JavaScript. Persist a fixed 1 ms histogram for 0–300,000 ms (sparse encoded counts, identical bounds/version across all buckets). Daily and multi-hour quantiles merge counts and report the upper edge of the selected bucket; label these approximate, with at most 1 ms quantization error when the selected rank is within the nominal range. Larger finite latencies increment a separate overflow count/maximum; if the selected rank lies there, report the maximum as a conservative upper bound without the 1 ms guarantee. Exact hourly p95 retains the original values. Never average p95 values. Average latency uses summed latency divided by summed sample count.

Roll-ups upsert whole completed buckets in a transaction with progress watermarks. Re-running a bucket cannot double-count it. Retention deletes only after all dependent summaries are committed: raw samples feed completed hourly buckets, which feed completed daily buckets. If work is delayed, retain source data beyond the nominal window until catch-up succeeds. Bound catch-up batches so synchronous SQLite work does not starve probes. Defaults are raw 24 h, hourly 30 d, daily 400 d. Incremental vacuum/checkpoints run as bounded maintenance work, not on every sample.

Coverage updates share their sample/transition/mode/configuration transaction. The unproven ACTIVE cursor tail becomes UNOBSERVED on restart; graceful shutdown closes coverage through its known stop boundary. Maintenance uses one timer and holds its horizon behind buffered/in-flight observations, preserving normal write deadlines. Hourly stages seal source timestamps before processing and persist exact-value/coverage cursors; late samples before that seal are rejected. Physical work reclaims at most one free page per minute. Automatic SQLite checkpoints are disabled; NOOP reads active WAL counters and PASSIVE runs only for logs of at most 1,024 frames. Larger logs report deferral for offline recovery, while blocked readers are retried later. Row/page bounds do not impose a hard I/O deadline. See [maintenance limits and API details](docs/rollups.md).

## 7. Server, notifications, and secrets

All management routes and private streams require authentication, including reads. Default bind address is loopback. Production cookies require HTTPS at the app or a configured trusted reverse proxy; never trust forwarded headers from arbitrary peers. First admin setup uses a local CLI flow; no open setup endpoint. Sessions expire, can be revoked, and login/heartbeat/public endpoints receive rate limits. Validate Origin on browser mutations; API tokens are server-side credentials, never embedded in the SPA.

Only `/status`, its explicitly sanitized SSE stream, `/healthz`, and `/api/heartbeat/:token[/fail]` are public. The status page is opt-in and includes only explicitly published monitors. `/healthz` returns process readiness only. Heartbeat tokens are high-entropy bearer secrets, stored hashed, redacted from access logs and restricted to POST; invalid tokens return indistinguishable failures. Define exact heartbeat schedules/time zones/grace windows in Phase 2 before implementation.

Notification credentials and persisted request header secrets use AES-256-GCM with a unique random 96-bit nonce per encryption, authenticated metadata, and a versioned envelope. `KORU_SECRET_KEY` is a base64-encoded 32-byte key; reject missing/invalid keys before accepting secret-bearing config, never regenerate automatically over an existing database. Rotation is an explicit later operation requiring both keys. Passwords use per-user salts and scrypt; API token comparison checks equal buffer lengths before timingSafeEqual.

Public payloads never contain targets, internal addresses, headers, response bodies, raw network errors, or secrets. Private diagnostics also redact credentials and URL queries. Demo mode rejects user mutations, permits only seeded targets, and disables notification delivery. The one-shot checker permits operator-selected private targets; the future management API does so only for authenticated administrators. HTTP target schemes are restricted, TLS verification stays enabled, and redirects require an explicit assertion in v1.

## 8. Shutdown and operational limits

On SIGINT/SIGTERM: stop accepting/scheduling new checks, wait at most 5 s for in-flight work, abort and await remaining probes, flush final samples and transitions, stop notification delivery, close HTTP/SSE, close SQLite, and release the matching ownership lock. Use one shutdown promise for repeated signals. A failed final flush is an error exit. An externally cancelled result never changes health or uptime. A SIGKILL cannot flush; recovery follows the storage policy above.

Idle RSS under 100 MB for `serve` is a target, not a measured claim. Benchmark scripts must state runtime, OS, monitor count, intervals, concurrency, retained history, and workload. The 200-monitor UI goal is separate from any maximum engine capacity claim. Performance claims wait for reproducible measurements.

## 9. Build and verification agreement

Maintained Node LTS versions are the support policy. Current baseline is Node >=24, with a CI matrix for 24 and 26. Pin pnpm via `packageManager`; commit its lockfile. Backend uses TypeScript 5.8+ with strict NodeNext, erasable syntax, explicit `.ts` imports rewritten for JS output, and type-only imports. A future Vite/React client uses a separate JSX/Bundler config; never send `.tsx` directly to Node.

Required checks: `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`, `pnpm test:dist`. Probe tests use loopback HTTP, TCP, UDP DNS and TLS servers, including failure, timeout, cancellation, assertion, redaction, and resource-cleanup cases. Fixtures must not require an internet service, external openssl binary, or the machine's DNS. Test both native source execution and compiled CLI behavior. CI installs with `--frozen-lockfile`.

Source-available license is `BUSL-1.1` (`LICENSE`, reserving commercial distribution and hosted/SaaS rights to the project owner). No publication, deployment, or remote push is performed automatically.

Primary runtime references: [Node TypeScript execution](https://nodejs.org/api/typescript.html), [Node release support policy](https://nodejs.org/en/about/previous-releases), [Node DNS Resolver API](https://nodejs.org/api/dns.html).
