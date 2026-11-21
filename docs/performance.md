# Phase 4 Performance Measurements and `node:sqlite` Reassessment

Measurements below were collected locally using [`scripts/benchmark.ts`](../scripts/benchmark.ts) against the compiled production build (`dist/cli/index.js`) with 200 loopback HTTP monitors (`interval_seconds: 10`, `timeout_ms: 2000`, scheduler concurrency `10`).

## Environment

- **Runtime:** Node.js `v24.9.0`
- **OS / Arch:** `win32` `x64`
- **CPU:** AMD Ryzen 5 7500F 6-Core Processor (12 logical CPUs)
- **Workload:** 200 active HTTP monitors against a local loopback server, 4 seconds of active probing, default SQLite WAL + `synchronous=NORMAL` settings.

## `koru serve` Resource Measurements (200 Monitors)

| Mode                    | Monitors | Startup (ms) | Initial RSS (MB) | Active RSS (MB) | WAL Active Frames |
| ----------------------- | -------: | -----------: | ---------------: | --------------: | ----------------: |
| `koru serve --headless` |      200 |        462.9 |             90.0 |            92.4 |                89 |
| `koru serve` (with SPA) |      200 |        427.2 |             90.2 |            92.9 |                89 |

Both modes stay under the `< 100 MB` RSS target at startup and during active 200-monitor probing in this environment.

## `better-sqlite3` vs `node:sqlite` Reassessment

5,000 prepared `INSERT` statements inside a single `BEGIN IMMEDIATE ... COMMIT` transaction followed by a filtered `SELECT count(*)`:

| Driver                         | 5,000 Inserts (ms) | Filtered `SELECT` (ms) | Stability & Ergonomics on Node 24.9.0                                                                                                              |
| ------------------------------ | -----------------: | ---------------------: | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `better-sqlite3` `13.0.3`      |               5.93 |                   0.33 | Stable API; native `.transaction().immediate()` and `.pragma({ simple: true })`; requires native build toolchain                                   |
| `node:sqlite` (`DatabaseSync`) |               3.66 |                   0.20 | Still emits `ExperimentalWarning: SQLite is an experimental feature and might change at any time`; lacks `.transaction()` and `.pragma()` wrappers |

### Decision

Retain `better-sqlite3` for Koru v1 so production deployments do not emit experimental-feature warnings or depend on pre-stabilization `node:sqlite` APIs. Revisit migration once `node:sqlite` exits experimental stability across all supported Node LTS releases.
