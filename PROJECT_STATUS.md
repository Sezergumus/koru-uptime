# Koru project status

Last updated: 2026-11-08.

## Saved checkpoint

- Completed through Phase 1, step 6: strict YAML validation, `koru validate`, atomic idempotent YAML sync, and `koru run` with sanitized console output. Phase 1 is complete.
- Latest verification is recorded below; the implementation now includes 173 source tests and 8 compiled tests.
- Next implementation starts at Phase 2: the durable notification outbox and delivery. It has not started.
- On a request to continue, read `AGENTS.md` and this file, inspect the current working tree, and resume the next milestone below.
- The repository has commits (one per meaningful piece, Conventional Commits). Nothing has been pushed or published.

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
- Completed Phase 1 step 6, documented in `docs/configuration.md`.
- Added the pinned `yaml` 2.9.1 dependency and `src/core/config.ts`: strict versioned validation that rejects unknown fields, duplicate keys, aliases/anchors/tags/multiple documents, unsupported types (HEARTBEAT has a dedicated message), invalid ranges, `${NAME}` environment references, and credential-looking URL query values. It reuses the storage normalization rules. Diagnostics carry only paths or line/column positions and fixed messages.
- Added `koru validate --config <file> [--json]`: no probes, no SQLite import, no files created; exit 2 for invalid or unreadable files.
- Added `KoruDatabase.atomically` and `src/core/configSync.ts`: one immediate transaction that creates, updates, archives removed keys, reactivates returning keys as UNKNOWN, returns paused/maintenance YAML monitors to ACTIVE, performs no writes for identical monitors, and fails whole (rolled back) on a UI-owned key collision (`SOURCE_CONFLICT`) or any storage error. Name-only changes keep health and incidents.
- Added `koru run --config <file> [--data-dir <dir>] [--json]` (`src/cli/run.ts`, lazily imported so `check`/`validate` never load SQLite): validate, open the data directory with exclusive ownership (default `./data`), sync, start the delivered engine with the file's retention, print sanitized human/JSON-lines events (`started`, `check`, `state`, `incident`, `stopped`), and stop gracefully on SIGINT/SIGTERM. Exit codes: 0 graceful stop, 1 runtime/ownership/storage failure, 2 invalid configuration or source conflict.
- Retention from the file is applied to engine maintenance at start (defaults 24 hours/30 days/400 days). No numbered migration was needed because retention is not persisted; shipped migrations 1 and 2 are unchanged.
- Reload stays explicit and offline: restart `koru run` to re-sync. No in-process reload or watcher is exposed.
- Added offline tests: config validation/redaction, validate CLI (including a no-SQLite/no-file hook), sync idempotence/history/ownership/rollback/paging against real SQLite, in-process `run` with injected signals (persistence, redaction, rerun, ownership, UI collision, retention mapping, output format, multi-monitor DOWN incident), and compiled validate/run tests.

## Verification evidence

Verified locally on Windows with Node 24.9.0 and pnpm 12.6.0 against the final step 6 working tree (commit `63bc9fc` plus the multi-monitor smoke test added afterward):

- `pnpm lint`: passed (66 files).
- `pnpm typecheck`: passed.
- `pnpm test`: 173 passed, none failed or skipped.
- `pnpm build`: passed.
- `pnpm test:dist`: 8 passed, none failed or skipped.

Historical, not rerun for step 6 on their own: step 5 recorded 135 source and 6 compiled tests; step 4 recorded 103 and 4. During step 6 an intermediate run caught a regression (a static `run` import made `check` and `validate` load SQLite); it was fixed by lazy loading, and the later full run above passed. Signal delivery is exercised through injected signal sources; real SIGINT/SIGTERM delivery to a child process was not tested because Windows does not deliver those signals to child processes reliably. The remote CI matrix has not run. No resource/throughput benchmark was performed, and no result establishes compatibility with an untested runtime or operating system.

## Next milestone: Phase 2 notification delivery

Start with the durable notification outbox, per the Phase 2 row of the roadmap in `koru_architecture_and_project_documentation.md`:

1. Add a numbered migration for `notification_outbox` (unique transition/channel delivery key, attempts, retry time, delivery state) and extend the existing transition transaction so the outbox entry commits atomically with the check, state, and incident. Do not edit migrations 1 or 2.
2. Add encrypted secret storage (`KORU_SECRET_KEY`, AES-256-GCM), then lift the step 6 limitation: allow `${ENV}` references and HTTP header secrets in `koru.yml`, with references preserved and resolved values kept out of logs and output.
3. Define channels in YAML (validation must reject references to absent channels and channels unsupported in the selected mode), then implement webhook and SMTP delivery with retry/idempotency, redaction, and a console notifier.
4. Heartbeats and the authenticated headless HTTP server follow in the same phase; keep each as its own reviewed step.

Confirm scope with the owner before starting, because the roadmap leaves the ordering inside Phase 2 open.

## Subsequent milestones

1. Phase 2 remainder: heartbeats and authenticated headless HTTP serving.
2. Phase 3: web UI and status streaming.

## Current limits and local notes

- `koru validate` and `koru run` are the only configuration-driven commands. There is no notification delivery, heartbeat receiver, HTTP management server, or UI yet.
- The engine uses a static configuration snapshot. `koru run` re-syncs the file on every start; live reload is not implemented, so restart it to apply configuration changes. Name-only changes do not invalidate that snapshot.
- Engine failure stops work and attempts final cleanup; a failed shutdown rejects even if some already committed writes were preserved. The pending buffer is not durable and is not automatically resumed.
- In-memory streaks restart from zero. Stored counters describe the last confirmed transition; ordinary samples update saved check/freshness metadata. Effective UTC timestamps are clamped during backwards clock corrections, while scheduling/durations use monotonic time.
- `check`, `validate`, `run`, help, and version are implemented. Planned commands (`serve`, `status`) fail clearly.
- `better-sqlite3` and `yaml` are the direct runtime dependencies. Source installation built the native SQLite module successfully with the local Python/Visual C++ toolchain.
- Schema 2 includes roll-up/progress/coverage/work tables. The notification outbox remains deferred; no notification delivery is enabled.
- Histogram quantization has at most 1 ms error only when the selected merged percentile is within 0–300,000 ms. Overflow estimates use the maximum overflow latency as an upper bound and carry no such error guarantee; exact hourly p95 remains exact.
- Maintenance limits input rows/stages and physical pages, not wall-clock I/O latency. A day merges at most 24 hours, independently of maxRows. Histogram JSON work depends on occupied bins. Throughput/catch-up capacity has not been benchmarked.
- PASSIVE checkpoint is attempted only for active WAL logs of at most 1,024 frames; larger logs report deferred maintenance rather than block the probe loop with unbudgeted checkpoint work. Persistent deferral requires stopping the engine/other readers for an offline checkpoint; never remove live WAL files. Final connection close can checkpoint outside the active scheduler.
- Programmatic callers must submit results before maintenance seals their timestamps and call resetForRestart before resuming monitoring after reopen. The engine enforces the horizon against its own buffered/in-flight results. Pending aggregation extends retention instead of dropping sources.
- `koru.yml` rejects `${ENV}` references, `headers`, private CA files, and credential-looking URL query values until encrypted secret storage exists. This deliberately narrows the spec's secret-reference wording and is documented in the spec and `docs/configuration.md`.
- A graceful signal stop of `koru run` exits 0 (not 130/143) so service managers treat it as success; the 130/143 codes remain specific to cancelled one-shot checks.
- `koru run` prints every check as an event, which is verbose with many short-interval monitors; level filtering is not implemented.
- Retention is applied only while `koru run` is running; it is not persisted in the database.
- The package is private and UNLICENSED pending the owner's license decision.
- Commits are local only; no remote push, publication, or deployment has been performed. The configured git email differs from the owner's account email; confirm it before any push.
- In the current Windows session, the sandbox process launcher repeatedly failed with `setup refresh had errors` in earlier work. Follow the active tool permission policy if the issue recurs.
- Git's trusted-directory configuration was scoped to this repository after initialization under the sandbox account caused an ownership warning. Do not broaden trust or change machine-wide permissions as a routine setup step.
