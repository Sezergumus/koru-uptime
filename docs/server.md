# HTTP Server, Secrets, Notifications, and Heartbeats

Phase 2 and Phase 3 introduce encrypted secret storage, durable notification delivery, heartbeat monitoring, the authenticated Express adapter (`koru serve`), local admin setup (`koru setup`), remote API inspection (`koru status`), and live React workspace hydration.

## CLI Commands

- `koru init [--dir <dir>] [--data-dir <dir>] [--config <file>] [--env-file <file>] [--username <name>] [--password-stdin] [--force]`
  - Scaffolds a workspace with starter `koru.yml`, `.env` containing a generated 32-byte base64 `KORU_SECRET_KEY`, and local `admin` credentials.
- `koru setup [--data-dir <dir>] [--env-file <file>] [--username <name>] [--password-stdin] [--if-missing]`
  - Creates or resets an `admin` account locally (hashed with per-user random salt and `scrypt`). Never exposes an open HTTP setup endpoint. `--if-missing` skips setup when an admin user already exists (used by container entrypoints).
- `koru serve [--config <file>] [--data-dir <dir>] [--env-file <file>] [--host <addr>] [--port <port>] [--headless] [--trust-proxy] [--tls-cert <pem> --tls-key <pem>] [--demo] [--json]`
  - Binds `127.0.0.1:3000` by default.
  - Automatically loads `.env` from the current working directory (without overriding shell environment variables; configurable via `--env-file <file>`).
  - If `--config` is omitted, loads `./koru.yml` when present or starts in zero-config UI mode cleanly without requiring a YAML file.
  - Syncs YAML channels, monitors, and `${ENV}` secrets atomically when configured, starts the monitoring engine and outbox notification dispatcher, and serves REST/SSE endpoints plus the static SPA (unless `--headless` is passed).
  - `--tls-cert` and `--tls-key` enable direct HTTPS termination without requiring an external reverse proxy (`NODE_ENV` or `Secure` cookies follow TLS automatically).
  - `--trust-proxy` enables Express trusted proxy header handling when deployed behind TLS-terminating reverse proxies (never enabled by default).
  - `--demo` (or `DEMO_MODE=true`) rejects all state-changing management requests with `403` and suppresses external notification delivery.
- `koru status [--url <baseUrl>] [--token <apiToken>] [--json]`
  - Queries `/api/monitors` and `/api/telemetry` with `Authorization: Bearer <KORU_API_TOKEN>` using `timingSafeEqual` on equal-length buffers. Does not load SQLite or Express.
- Operational maintenance commands (offline/local SQLite):
  - `koru backup --data-dir <dir> --out <file>`: creates a consistent SQLite online backup snapshot cleanly while WAL is active.
  - `koru unlock --data-dir <dir> --confirm [--force]`: inspects `engine.lock`, refuses if the local owner PID is alive unless `--force` is passed, and clears stale locks after crashes.
  - `koru rotate-key --data-dir <dir>`: re-encrypts all `secrets` rows from `KORU_OLD_SECRET_KEY` to `KORU_NEW_SECRET_KEY` (or `KORU_SECRET_KEY`) in a single transaction.
  - `koru purge-history --data-dir <dir> --key <monitorKey> --confirm`: permanently deletes an `ARCHIVED` monitor and all cascade-linked history.

## Encrypted Secrets (`KORU_SECRET_KEY`)

- Set `KORU_SECRET_KEY` to a base64-encoded 32-byte key (`node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`).
- Secrets (HTTP headers, `${ENV}` URL query tokens, webhook signing secrets/headers, SMTP passwords) are encrypted with AES-256-GCM using a unique random 96-bit nonce and authenticated metadata (`scope:ownerKey:field`) in a versioned `v1:` envelope.
- Missing or invalid `KORU_SECRET_KEY` values fail before mutating storage when secret-bearing configuration is present.

## Durable Notification Outbox

- Confirmed `INCIDENT_OPENED` and `INCIDENT_RESOLVED` transitions atomically insert `notification_outbox` rows in the same SQLite transaction as the triggering check, state update, and incident lifecycle change.
- Each row carries a unique `idempotency_key` (`incident:<id>:<opened|resolved>:<channelKey>`).
- `NotificationDispatcher` delivers via:
  - `CONSOLE`: sanitized JSON lines to stdout.
  - `WEBHOOK`: JSON POST with `X-Koru-Delivery`, `X-Koru-Event`, and optional `X-Koru-Signature-256` (`sha256=<hmac>`).
  - `SMTP`: lazy-loaded `nodemailer` transport (`import('nodemailer')` only on delivery).
  - `TELEGRAM`: Bot API `POST /bot<token>/sendMessage` using an AES-256-GCM encrypted `bot_token` secret.
  - `SLACK` & `DISCORD`: JSON webhook POSTs formatted cleanly for Slack (`text`/`attachments`) and Discord (`embeds`), with webhook URLs encrypted via `KORU_SECRET_KEY`.
- Failures retry with capped exponential backoff up to 10 attempts before transitioning to `FAILED`; error messages are sanitized.
- UI-managed channels support full runtime CRUD via `POST /api/channels`, `PATCH /api/channels/:key`, and `DELETE /api/channels/:key` (`409 Conflict` when YAML-owned), and archived UI monitor history can be permanently purged via `DELETE /api/monitors/:key/history`.
- `POST /api/channels/:key/attach` adds a channel to every dashboard monitor and returns the changed monitors. Monitors from `koru.yml` keep the channels listed in the file. A channel sends nothing until a monitor uses it.
- `POST /api/resolve-address` accepts `{ "url": "https://example.com" }` and returns the address to check, because checks never follow redirects. It follows up to five redirects within five seconds, and only on the same site (a leading `www.` is ignored). If a redirect leaves the site or changes the query, the original address is returned.

## Heartbeat Monitors

- Type `HEARTBEAT` accepts `expected_every_seconds` (1-86400) and `grace_seconds` (0-86400, default `60`) in `koru serve` mode (rejected in `koru run`).
- Incoming pulses arrive via `POST /api/heartbeat/:token` (healthy `UP`) or `POST /api/heartbeat/:token/fail` (explicit `DOWN` with `HEARTBEAT_FAILED_SIGNAL`).
- Tokens are `khb_...` high-entropy bearer secrets stored SHA-256 hashed (`heartbeat_tokens`), redacted from access logs (`/api/heartbeat/[REDACTED]`), and return uniform `404` responses when invalid or inactive.
- If no pulse arrives within `expected_every_seconds + grace_seconds` from engine start or the previous pulse, the engine records `HEARTBEAT_MISSED` (`DOWN`) through the standard anti-flapping state machine.

## Metrics and Badges

- `GET /metrics` returns the Prometheus text format and requires the same authentication as the management API. Set `authorization.credentials` to `KORU_API_TOKEN` in the scrape config. Labels are `key`, `name`, `project`, and `type`; targets are never included. `koru_monitor_up` has no sample for paused, maintenance, or unconfirmed monitors.
- `GET /status/badge/:key.svg` returns a public SVG badge with state and 90-day uptime. It works only for monitors published on the status page. Unpublished and unknown keys return the same `404`.

## Security Boundaries

- All `/api/workspace`, `/api/monitors`, `/api/incidents`, `/api/channels`, `/api/telemetry`, `/api/events`, and `/metrics` routes require a valid `koru_session` (`HttpOnly`, `SameSite=Strict`, `Secure` over HTTPS) or `Authorization: Bearer <KORU_API_TOKEN>`.
- Browser session mutations validate the `Origin` header against the request host or `KORU_ORIGIN`.
- YAML-owned monitors reject UI/API configuration, mode, and status-page publication changes with `409 Conflict` while permitting immediate active checks (`POST /api/monitors/:key/check`).
- Public surface is restricted to `/healthz`, `/status`, `/api/public/status`, `/api/public/events`, `/status/badge/:key.svg`, and `/api/heartbeat/:token[/fail]`. Public payloads strip targets, internal IPs, ports, headers, raw errors, and tokens.
