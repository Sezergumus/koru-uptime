# Koru project status

Last updated: 2026-11-08.

## Saved checkpoint

- Completed through Phase 1, step 5: roll-ups, confirmed uptime coverage, retention, and bounded maintenance.
- Latest verification is recorded below; the implementation now includes 135 source tests and 6 compiled tests.
- Next implementation starts at Phase 1, step 6: YAML validation/idempotent sync and continuous `koru run` with console output. This step has not started.
- On a request to continue, read `AGENTS.md` and this file, inspect the current working tree, and resume the next milestone below.

## Working agreement

- Conversations with the owner are in Turkish.
- Repository content and all GitHub-bound material are in English.
- Product and implementation decisions live in `context.md` and `koru_architecture_and_project_documentation.md`.
- Read `AGENTS.md` when starting or continuing a task.

## Completed

- Clarified monitor health/mode separation, anti-flapping thresholds, YAML/UI ownership, uptime and percentile calculations, persistence, shutdown, and engine ownership in the project documents.
- Created the private ESM TypeScript package, pnpm lockfile, strict NodeNext configuration, Biome configuration, editor settings, and a Git repository.
- Implemented database-free HTTP, TCP, DNS, and SSL probes with bounded timeouts, external cancellation, and sanitized diagnostics.
- Implemented `koru check`, help/version output, option validation, JSON/human results, and documented exit codes.
- Added offline loopback HTTP/TCP/UDP DNS/TLS fixtures and source/compiled CLI tests.
- Added a GitHub Actions matrix for Node 24/26 on Windows/Linux. The remote workflow has not been run.
- Added repository startup instructions and this handoff so a new chat in the same project can recover the task context.
- Completed Phase 1 step 3: SQLite storage and engine ownership, documented in `docs/storage.md`.
- Added pinned `better-sqlite3` and its development types; dependency build-script permission is limited to that exact version in `pnpm-workspace.yaml`.
- Added STRICT schema 1 and transactional, versioned migrations for settings, monitors, state, checks, and incidents.
- Added validated monitor persistence, bounded history reads/batched writes, atomic check/state/incident transitions, mode/configuration lifecycle handling, and explicit restart invalidation/reconciliation.
- Added exclusive local-directory ownership with random tokens, periodic heartbeats, file-identity checks, safe release, and explicit stale/crashed-lock recovery behavior.
- Added offline migration/storage/ownership tests, including a real child process, plus compiled storage integration and a CLI check that forbids SQLite loading/file creation.
- Completed Phase 1 step 4: the internal monitoring engine, documented in `docs/engine.md`.
- Added the pure bounded-streak health state machine, a monotonic min-heap scheduler with one wake timer and bounded concurrency, and an ordered bounded write buffer.
- Integrated startup invalidation/reconciliation, ownership/configuration checks, post-commit data events, isolated subscriber errors, and idempotent shutdown with a five-second probe grace and late-result protection.
- Added explicit SIGINT/SIGTERM binding, safe failure cleanup, deterministic clock/randomness tests, real loopback HTTP integration, and a compiled engine persistence/shutdown test.
- Completed Phase 1 step 5, documented in `docs/rollups.md`.
- Added immutable numbered migration 2 for coverage cursors/spans, hourly/daily aggregates, progress/sealed horizons, and durable aggregation work. Migration 1 remains unchanged; unavailable schema 1 health history stays UNOBSERVED.
- Added exact nearest-rank hourly p95 from successful checks, mergeable sparse 1 ms histograms, explicit overflow count/maximum behavior, weighted sums/counts, and approximate merged daily/long-range quantiles.
- Added confirmed, time-weighted UTC coverage with explicit UNKNOWN/stale/process-downtime/inactive-mode gaps, configuration resets, graceful observation finish, and conservative crash/restart handling.
- Added resumable bounded hourly stages, atomic daily publication, source sealing, idempotent transactional watermarks, and dependency-safe incremental pruning with raw/hourly/daily defaults of 24 hours/30 days/400 days.
- Integrated one cancellable maintenance timer, a horizon behind pending/in-flight results, post-slice maintenance events, one-page incremental vacuum, and size-budgeted PASSIVE checkpoints using NOOP active-frame counters.
- Added offline source/compiled history tests, actual schema 1 upgrade/rollback and inactive-mode coverage tests, hourly/daily publication rollback, pinned-reader/checkpoint deferral tests, and hour-boundary engine tests with buffered/in-flight results. Both source and compiled one-shot checks explicitly forbid SQLite loading/file creation.

## Verification evidence

The implementation was verified locally on Windows with Node 24.9.0 and pnpm 12.6.0:

- `pnpm.cmd install --frozen-lockfile`: passed.
- `pnpm.cmd lint`: passed.
- `pnpm.cmd typecheck`: passed.
- `pnpm.cmd test`: 135 passed, none failed or skipped.
- `pnpm.cmd build`: passed.
- `pnpm.cmd test:dist`: 6 passed, none failed or skipped.

These checks cover the roll-up/coverage/retention/maintenance changes and the existing engine/probe/CLI behavior. The earlier step 4 checkpoint had 103 source and 4 compiled passing tests; that is historical evidence. These results do not establish compatibility with an untested runtime or operating system; the remote CI matrix has not run. The pinned native SQLite library reports version 3.53.4 locally and supports NOOP checkpoint counters. No resource/throughput benchmark was performed.

## Next milestone: YAML configuration and continuous CLI

Continue at Phase 1, step 6 in `context.md`:

1. Add the allowed `yaml` parser dependency with its lockfile update and strict versioned configuration validation. Reject unknown fields, duplicate keys, unsupported monitor/channel/mode features, invalid schedules/timeouts, unresolved environment references, and literal secret values before probes or database writes.
2. Implement `koru validate --config <file>` without probing, SQLite loading, or storage creation. Report safe actionable diagnostics without echoing targets, secrets, or raw parser context that could contain them.
3. Add atomic idempotent YAML-owned monitor sync: preserve stable keys/history, reject UI-owned collisions, archive removed YAML monitors, reactivate returning keys as UNKNOWN, and reset only changes that affect monitoring. Preserve YAML/UI ownership boundaries.
4. Apply validated raw/hourly/daily retention settings to the delivered maintenance engine. Defaults remain 24 hours/30 days/400 days. Do not edit shipped migrations 1 or 2; add a numbered migration if persistent configuration requires it.
5. Implement `koru run --config <file>` with exclusive ownership, the delivered engine, sanitized human/JSON console subscribers, explicit signal handling, and safe startup/failure exits. No HTTP listener, notification delivery, or heartbeat receiver belongs to this milestone.
6. Keep reload explicit. Stop/drain the engine before applying configuration changes; the current engine snapshot cannot accept live target/schedule/mode mutation. Specify and test the reload boundary if exposing reload in this milestone.
7. Add offline validation/sync/continuous CLI tests, including idempotent reruns, rollback, ownership, shutdown, redaction, retained history, and source/compiled behavior. Preserve database-free one-shot checks and engine write/maintenance ordering.
8. Run required checks and update this file with actual evidence. Do not describe unavailable later commands as delivered.

Acceptance: a valid YAML file can be checked without side effects and run headlessly with persistent history and console results; repeated sync is a no-op, invalid sync leaves previous configuration intact, source ownership is respected, and signals/storage failures stop safely. Existing probe/roll-up/retention behavior still passes.

## Subsequent milestones

1. Phase 2: notification delivery, heartbeats, and authenticated headless HTTP serving.
2. Phase 3: web UI and status streaming.

## Current limits and local notes

- Storage, continuous monitoring, and roll-up/retention maintenance are internal programmatic APIs. There is no YAML loader, continuous-mode CLI, notification delivery, HTTP management server, or UI yet.
- The engine uses a static configuration snapshot. Stop it before changing target/schedule/mode settings; explicit live reload is not implemented. Name-only changes do not invalidate that snapshot.
- Engine failure stops work and attempts final cleanup; a failed shutdown rejects even if some already committed writes were preserved. The pending buffer is not durable and is not automatically resumed.
- In-memory streaks restart from zero. Stored counters describe the last confirmed transition; ordinary samples update saved check/freshness metadata. Effective UTC timestamps are clamped during backwards clock corrections, while scheduling/durations use monotonic time.
- Only `check`, help, and version are implemented. Planned commands fail clearly.
- `better-sqlite3` is the first direct runtime dependency. Source installation built its native module successfully with the local Python/Visual C++ toolchain.
- Schema 2 now includes roll-up/progress/coverage/work tables. The notification outbox remains deferred; no notification delivery is enabled.
- Histogram quantization has at most 1 ms error only when the selected merged percentile is within 0–300,000 ms. Overflow estimates use the maximum overflow latency as an upper bound and carry no such error guarantee; exact hourly p95 remains exact.
- Maintenance limits input rows/stages and physical pages, not wall-clock I/O latency. A day merges at most 24 hours, independently of maxRows. Histogram JSON work depends on occupied bins. Throughput/catch-up capacity has not been benchmarked.
- PASSIVE checkpoint is attempted only for active WAL logs of at most 1,024 frames; larger logs report deferred maintenance rather than block the probe loop with unbudgeted checkpoint work. Persistent deferral requires stopping the engine/other readers for an offline checkpoint; never remove live WAL files. Final connection close can checkpoint outside the active scheduler.
- Programmatic callers must submit results before maintenance seals their timestamps and call resetForRestart before resuming monitoring after reopen. The engine enforces the horizon against its own buffered/in-flight results. Pending aggregation extends retention instead of dropping sources.
- The package is private and UNLICENSED pending the owner's license decision.
- No commit, remote push, publication, or deployment has been performed in this work.
- In the current Windows session, the sandbox process launcher repeatedly failed with `setup refresh had errors`. Required checks were run through approved escalated commands. Follow the active tool permission policy if the issue recurs.
- Git's trusted-directory configuration was scoped to this repository after initialization under the sandbox account caused an ownership warning. Do not broaden trust or change machine-wide permissions as a routine setup step.
