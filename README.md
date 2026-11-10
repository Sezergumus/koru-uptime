# Koru

Developer-focused, self-hosted uptime monitoring. The first working slice is a database-free CLI for HTTP, TCP, DNS, and verified TLS checks.

**Implemented:** one-shot probes, timeouts, cancellation, HTTP status/body assertions, DNS A/AAAA assertions, certificate expiry warnings, sanitized JSON output.

**Storage foundation:** an internal SQLite API now provides transactional migrations, persisted monitors/checks/state/incidents, atomic health transitions, and exclusive ownership of a local data directory. One-shot `check` and `validate` stay database-free; only `run` opens the database.

**Engine foundation:** an internal monitoring engine now schedules probes with a single min-heap loop, bounded concurrency, anti-flapping confirmation, ordered write buffering, committed events, and graceful shutdown. See [the engine API](docs/engine.md) for programmatic use.

**History foundation:** hourly exact p95, merged daily/long-range histograms, confirmed time-weighted coverage, resumable catch-up, and dependency-safe retention are implemented internally. See [roll-ups and maintenance](docs/rollups.md) for overflow behavior and bounded maintenance limits.

**Configuration and continuous mode:** `koru validate --config koru.yml` checks a strict YAML file without probing or touching storage. `koru run --config koru.yml` syncs the YAML-owned monitors into a local data directory, owns it exclusively, and prints sanitized events until SIGINT/SIGTERM. See [YAML configuration and continuous CLI](docs/configuration.md) for the format, sync rules, and the limits (no secrets or heartbeats yet).

**Web UI (mock-data preview):** `src/client/` provides the React + Vite + Tailwind CSS single-page interface (`pnpm dev:client`) with a dense 38px monitor list, 90-day time-weighted coverage bars, a 420px right-side inspector drawer, incident timelines, engine/outbox telemetry, a sanitized `/status` preview, `Cmd/Ctrl+K` command palette, keyboard navigation (`J/K`, `R`, `P`, `E`, `N`, `G M/I/S/P`, `?`), and dataset presets (18-monitor default, 220-monitor scale test, first-run empty state, and loading skeletons).

**Planned:** alert delivery, heartbeats, and the authenticated HTTP server (`koru serve`, `koru status`) to connect the web UI to live engine storage.

## Requirements

- Maintained Node.js LTS, version 24 or later (CI covers 24 and 26).
- pnpm 12.6.0, pinned in `package.json`.

`better-sqlite3` is a native dependency. If installation builds it from source, Python and C++ build tools are required (Visual C++ on Windows; a compiler and make on Unix). The project permits dependency build scripts only for the pinned `better-sqlite3` version in `pnpm-workspace.yaml`.

## Development

```sh
pnpm install --frozen-lockfile
pnpm check http://127.0.0.1:8080/health --json
pnpm check tcp://127.0.0.1:5432 --timeout 3000
pnpm check dns://example.com --record A
pnpm check ssl://example.com:443 --warn-days 14
```

On Windows PowerShell, use `pnpm.cmd` if the execution policy blocks `pnpm.ps1`; no policy change is required.

```sh
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm test:dist
pnpm dev:client
node dist/cli/index.js --help
```

Tests use loopback servers and committed test-only TLS credentials. They do not require internet access, a running database, openssl, or external DNS. Dependency installation requires npm registry access.

Storage tests use isolated temporary directories and close all database/lock handles before cleanup. See [the storage API](docs/storage.md) for the delivered internal interface and recovery behavior.

Engine tests inject monotonic/wall clocks and randomness to verify scheduling, concurrency, write ordering, failure handling, and shutdown without real-time sleeps. Loopback HTTP integration tests also exercise the actual probe pipeline.

## Check behavior

HTTP accepts 200–299 by default. Set `--status 204` for an exact status or `--contains ready` for a case-sensitive UTF-8 body assertion. Redirects are returned as responses and never followed. Body assertions read at most 1 MiB under the same overall timeout. Default timeout is 10,000 ms.

DNS supports `--record A|AAAA`, `--expect <address>`, and `--server <ip[:port]>`. TCP requires a port. SSL defaults to port 443, validates certificate trust/identity, and returns DEGRADED when expiry is within `--warn-days` (default 14). Private trust anchors can be added with `--ca <file>`; certificate verification remains enabled.

`--json` emits exactly one result, for example:

```json
{
  "status": "UP",
  "statusCode": 200,
  "checkedAt": 1794000000,
  "latencyMs": 12.34
}
```

Results omit target URLs, URL queries, response bodies, DNS answers, and raw network errors. Invalid arguments produce a safe stderr diagnostic. URL credentials are rejected. This local operator tool can check private addresses.

| Exit code | Meaning                                                      |
| --------- | ------------------------------------------------------------ |
| 0         | UP, valid configuration, or graceful `run` stop              |
| 1         | DOWN or DEGRADED                                             |
| 2         | Invalid input, invalid configuration, or unavailable command |
| 130       | Cancelled by SIGINT                                          |
| 143       | Cancelled by SIGTERM                                         |

## Project agreement

Read [context.md](context.md) for development rules and [the architecture specification](koru_architecture_and_project_documentation.md) for monitor state, configuration ownership, storage, uptime, retention, security, and the roadmap. Resource targets are goals; no performance benchmarks have been published.

The project is private and UNLICENSED until its owner chooses a distribution license.
