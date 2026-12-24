<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/koru-banner-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/koru-banner-light.svg" />
    <img alt="Koru: Quiet until something breaks." src="docs/assets/koru-banner-light.svg" width="100%" />
  </picture>
</p>

<p align="center">
  <strong>Quiet until something breaks.</strong><br />
  Developer-focused, self-hosted uptime and health monitoring engine: single Node.js process, embedded SQLite, headless-first CLI, and a calm web workspace.
</p>

<p align="center">
  <code>Node.js &gt;=24</code> · <code>TypeScript 5.9</code> · <code>SQLite WAL</code> · <code>pnpm 12.6</code> · <code>MIT</code>
</p>

<p align="center">
  <a href="#quick-start">Quick Start</a> ·
  <a href="#why-koru">Why Koru</a> ·
  <a href="#commands">Commands</a> ·
  <a href="#yaml-configuration">Configuration</a> ·
  <a href="#probe-contracts">Probes</a> ·
  <a href="#project-status">Roadmap</a>
</p>

---

## Why Koru

Most monitoring tools are loud, heavy, or built around executive NOC dashboards. Koru is built for engineers who want reliable outage confirmation, minimal resource overhead, and a clean workflow across both terminal and browser.

| Principle                      | How Koru implements it                                                                                                                                                    |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Headless-first CLI**         | Database-free `koru check` and `koru validate`, `koru run` for headless monitoring, plus `koru serve --headless` and `koru status`.                                       |
| **Single-process engine**      | One monotonic min-heap scheduler loop with bounded concurrency, jitter, overdue coalescing, and embedded `better-sqlite3` in WAL mode.                                    |
| **Anti-flapping confirmation** | Bounded failure (`3`) and recovery (`2`) streaks confirm real outages before opening incidents; signal cancellations never trigger false alerts.                          |
| **Honest uptime & latency**    | Time-weighted availability excluding unknown/paused/maintenance gaps, exact nearest-rank hourly `p95`, and sparse 1 ms mergeable histograms (never averaged percentiles). |
| **Sanitized by default**       | Target URLs, URL queries, response bodies, DNS answers, and raw network errors stay out of JSON diagnostics and public status payloads.                                   |
| **Calm web UI**                | Obsidian-dark React interface (`src/client/`) hydrated by `koru serve` via REST + live SSE, with `Cmd/Ctrl+K` palette, `J/K` navigation, and public `/status`.            |

---

## Quick Start

### Run with npx

Requires **Node.js >= 24**. Run it in an empty directory:

```sh
npx koru-uptime init
npx koru-uptime serve
```

`init` asks for an admin password and creates `.env`, `koru.yml`, and `data`. Then open http://127.0.0.1:3000.

### Run with Docker

```sh
docker run -d --name koru --restart unless-stopped \
  -p 3000:3000 -v koru_data:/data \
  -e KORU_SECRET_KEY="$(openssl rand -base64 32)" \
  -e KORU_ADMIN_PASSWORD="choose-a-password" \
  ghcr.io/sezergumus/koru-uptime:0.1.0
```

Sign in as `admin`. Keep the secret key: Koru needs the same one to read its stored secrets if you recreate the container. For Docker Compose, use [`docker-compose.yml`](docker-compose.yml) with a `.env` file.

## Run from Source

### 1. Install dependencies

Requires **Node.js >= 24** and **pnpm 12.6.0** (pinned in [`package.json`](package.json)).

```sh
pnpm install --frozen-lockfile
```

> **Windows PowerShell:** Use `pnpm.cmd` instead of `pnpm` if execution policy blocks `pnpm.ps1`. No policy change is required.
>
> **Native SQLite note:** `better-sqlite3` builds from source when prebuilt binaries are unavailable, which requires Python and C++ build tools. Dependency build scripts are restricted to the pinned `better-sqlite3` version in [`pnpm-workspace.yaml`](pnpm-workspace.yaml).

### 2. Run one-shot checks (no database)

```sh
pnpm check http://127.0.0.1:8080/health --json
pnpm check tcp://127.0.0.1:5432 --timeout 3000
pnpm check dns://example.com --record A
pnpm check ssl://example.com:443 --warn-days 14
```

Example `--json` output:

```json
{
  "status": "UP",
  "statusCode": 200,
  "checkedAt": 1794000000,
  "latencyMs": 12.34
}
```

### 3. Initialize and serve (local or zero-config)

```sh
pnpm build
node dist/cli/index.js init
node dist/cli/index.js serve
```

`koru init` generates a 32-byte `KORU_SECRET_KEY` in `.env` (automatically loaded by Koru), writes a starter `koru.yml`, and sets up the local `admin` user in `./data`. You can also start `koru serve` without `--config` (zero-config UI mode) if no `koru.yml` is present, or run with Docker Compose:

```sh
cp .env.example .env
# Set KORU_SECRET_KEY and KORU_ADMIN_PASSWORD in .env, or run init above first
docker compose up -d --build
```

Or run headless without the HTTP server (`koru run`) or without the SPA (`koru serve --headless`):

```sh
node dist/cli/index.js validate --config koru.example.yml
node dist/cli/index.js run --config koru.example.yml --data-dir ./data
node dist/cli/index.js serve --headless --config koru.example.yml --data-dir ./data
```

### 4. Preview the web UI standalone (mock datasets)

```sh
pnpm dev:client
```

> When served by `koru serve`, the web UI connects directly to the authenticated REST + SSE API (`/api/workspace`, `/api/events`) and the public `/status` stream (`/api/public/status`, `/api/public/events`). Standalone `pnpm dev:client` falls back to deterministic in-memory mock datasets.

---

## Commands

| Command                                  | Behavior                                                              | HTTP listener | Database        | Status    |
| ---------------------------------------- | --------------------------------------------------------------------- | ------------- | --------------- | --------- |
| `koru init [--dir <dir>]`                | Scaffold starter `koru.yml`, `.env` secret key, and admin user        | No            | Exclusive owner | Available |
| `koru check <target> [options]`          | One isolated probe, human or `--json` output                          | No            | No              | Available |
| `koru validate --config <file>`          | Validate YAML schema and target rules without probing or writing      | No            | No              | Available |
| `koru run --config <file>`               | Sync YAML-owned monitors into `--data-dir` and run continuously       | No            | Exclusive owner | Available |
| `koru setup [--data-dir <dir>]`          | Configure or reset local admin credentials (`scrypt`, `--if-missing`) | No            | Exclusive owner | Available |
| `koru serve [--config <file>]`           | Engine, authenticated API, public `/status`, UI (zero-config ok)      | Yes           | Exclusive owner | Available |
| `koru serve --headless --config <file>`  | HTTP API, heartbeats, and `/status` without the SPA                   | Yes           | Exclusive owner | Available |
| `koru status`                            | Query sanitized engine state from the management API                  | No            | API client      | Available |
| `koru backup --out <file>`               | Write a safe online SQLite backup snapshot while WAL is active        | No            | Offline / local | Available |
| `koru unlock --confirm`                  | Remove a stale crash `engine.lock` cleanly after verifying PID        | No            | Offline / local | Available |
| `koru rotate-key`                        | Re-encrypt stored secrets from old to new `KORU_SECRET_KEY`           | No            | Offline / local | Available |
| `koru purge-history --key <k> --confirm` | Permanently delete an archived monitor and all check/incident history | No            | Offline / local | Available |

---

## YAML Configuration

Koru uses a strict, versioned `koru.yml` schema (`version: 1`) with atomic, idempotent sync into SQLite on `koru run` startup:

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
    record: A
  - key: api-certificate
    name: API certificate
    type: SSL
    host: example.com
    port: 443
    warn_days: 14
```

See [`docs/configuration.md`](docs/configuration.md) and [`docs/server.md`](docs/server.md) for YAML sync semantics, `${ENV}` secret encryption (`KORU_SECRET_KEY`), notification outbox delivery, heartbeats, and authentication rules.

---

## Probe Contracts

- **HTTP (`http://`, `https://`):** Accepts `200-299` by default. Use `--status <code>` for an exact status or `--contains <text>` for a case-sensitive UTF-8 body assertion (capped at 1 MiB under the overall `--timeout`, default `10,000` ms). Redirects are returned directly and never followed.
- **TCP (`tcp://host:port`):** Requires an explicit port (IPv6 targets use brackets, e.g. `tcp://[::1]:5432`).
- **DNS (`dns://host`):** Supports `--record A|AAAA`, `--expect <address>`, and `--server <ip[:port]>`.
- **SSL (`ssl://host[:port]`):** Defaults to port `443`, validates certificate chain and hostname trust, and returns `DEGRADED` within `--warn-days` (default `14`). Use `--ca <file>` to add a private PEM trust anchor without disabling verification.
- **Sanitization:** Results omit target URLs, URL queries, response bodies, DNS answers, certificate subjects, and raw network errors. URL credentials are rejected. Local operator checks permit private addresses.

<details>
<summary><strong>CLI Exit Codes</strong></summary>

| Exit code | Meaning                                                                           |
| --------- | --------------------------------------------------------------------------------- |
| `0`       | `UP`, valid configuration, or graceful `run` stop on `SIGINT`/`SIGTERM`           |
| `1`       | `DOWN`, `DEGRADED`, or runtime/storage ownership failure in `run`                 |
| `2`       | Invalid arguments, invalid configuration, source conflict, or unavailable command |
| `130`     | One-shot probe cancelled by `SIGINT`                                              |
| `143`     | One-shot probe cancelled by `SIGTERM`                                             |

</details>

---

## Development & Verification

```sh
pnpm lint          # Biome lint and formatting check
pnpm typecheck     # Backend + client TypeScript checks
pnpm test          # Offline source test suite (loopback servers + temp SQLite dirs)
pnpm build         # Compile TypeScript -> dist/ and bundle Vite client -> dist/client/
pnpm test:dist     # Compiled CLI, storage, engine, and packaging smoke tests
pnpm dev:client    # Local Vite dev server for the mock web UI
node dist/cli/index.js --help
```

All tests run completely offline using loopback HTTP/TCP/UDP DNS/TLS fixtures and isolated temporary directories; no internet access, external database, or `openssl` binary is required.

---

## Project Status

| Area                    | Scope                                                                                                                                                                                                              | Status          |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------- |
| **Phase 1 (Steps 0-6)** | Probes (`http`, `tcp`, `dns`, `ssl`), `koru check`, SQLite storage & engine lock, scheduler/anti-flapping/write-buffer engine, roll-ups & bounded maintenance, strict `koru.yml` sync, `koru validate`, `koru run` | **Implemented** |
| **Phase 2**             | Durable `notification_outbox`, `KORU_SECRET_KEY` (AES-256-GCM) secret storage, webhook/SMTP/console alerts, heartbeats, authenticated `koru serve`, `koru setup`, and `koru status`                                | **Implemented** |
| **Phase 3**             | Live React + Vite + Tailwind UI (`src/client/`) hydrated by `koru serve` REST + SSE, session auth, and sanitized `/status` public stream (with standalone preview fallback)                                        | **Implemented** |
| **Phase 4**             | Reproducible 200-monitor benchmark (`92.4 MB` headless / `92.9 MB` full active RSS on Node 24.9.0 Windows) and `node:sqlite` reassessment (`docs/performance.md`), plus `Dockerfile` and `koru.example.yml`        | **Implemented** |

---

## Documentation & Agreement

- [`context.md`](context.md): Engineering rules, resource principles, and UI design philosophy ("If Linear Built Koru")
- [`koru_architecture_and_project_documentation.md`](koru_architecture_and_project_documentation.md): Full product specification and delivery roadmap
- [`PROJECT_STATUS.md`](PROJECT_STATUS.md): Detailed implementation log, verification evidence, and current limits
- [`docs/storage.md`](docs/storage.md) · [`docs/engine.md`](docs/engine.md) · [`docs/rollups.md`](docs/rollups.md) · [`docs/configuration.md`](docs/configuration.md) · [`docs/server.md`](docs/server.md) · [`docs/performance.md`](docs/performance.md): Internal subsystem contracts

> Measured resource usage and `node:sqlite` comparison on Node `v24.9.0` (`win32` x64, 200 loopback HTTP monitors) are documented in [`docs/performance.md`](docs/performance.md).
>
> Licensed under the **MIT License** ([`LICENSE`](LICENSE)).
