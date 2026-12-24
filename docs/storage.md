# Internal storage API

The storage foundation is implemented in `src/core/db.ts`. It is an internal core API, independent of CLI, server, and UI adapters. The delivered CLI still performs one-shot checks without loading SQLite or creating a data directory.

## Opening and closing

```ts
import { openDatabase } from './src/core/db.ts';

const storage = openDatabase('./data');
try {
  const monitor = storage.createMonitor({
    key: 'api-health',
    name: 'API health',
    source: 'yaml',
    config: {
      type: 'HTTP',
      url: 'http://127.0.0.1:8080/health',
      timeoutMs: 1000,
    },
  });
  console.log(monitor.key);
} finally {
  storage.close();
}
```

The example imports from the repository root. Built code uses `dist/core/db.js` instead. `createMonitor` is an insertion, not an upsert; a duplicate key fails. YAML diff/sync is built on top of it; see [configuration](configuration.md).

`openDatabase` creates/canonicalizes a local directory, exclusively creates `engine.lock`, opens `koru.db`, applies connection PRAGMAs, and runs pending numbered migrations. It releases ownership if initialization fails. New directories/files use restrictive modes where the operating system supports them. A nonregular database file is rejected. Use a local filesystem; network-shared storage is unsupported.

`close()` closes SQLite before releasing ownership and is idempotent. Further reads or writes on that instance fail with `DATABASE_CLOSED`. Each new instance has its own prepared statements. The engine closes storage after its pending writes have completed.

## Delivered operations

| Operation                                             | Behavior                                                                                                                                                                                                       |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `createMonitor(input)`                                | Insert validated configuration and an UNKNOWN state atomically; defaults: ACTIVE, 60 s interval, failure threshold 3, recovery threshold 2                                                                     |
| `getMonitor(key)`, `getState(key)`                    | Return the saved record or undefined for an absent key                                                                                                                                                         |
| `listMonitors(options)`                               | Stable key ordering, optional `afterKey`, default limit 200, maximum 1,000; archived monitors excluded unless requested                                                                                        |
| `updateMonitor(key, input)`                           | Replace settings while preserving the stable key, row ID, and source; a name-only edit preserves health; target/assertion/schedule/threshold changes reset health and close incidents as configuration_changed |
| `setMonitorMode(key, mode)`                           | Pause, maintain, archive, or reactivate without deleting history; entering an inactive mode closes incidents and clears freshness; reactivation starts UNKNOWN                                                 |
| `recordCheck(key, result)`                            | Insert one raw observation; return its ID, or null for CANCELLED; no health decision is inferred                                                                                                               |
| `appendChecks(entries)`                               | Atomically insert at most 1,000 results and update last-check/freshness metadata; any failure rolls back the whole batch; CANCELLED results are ignored                                                        |
| `listChecks(key, options)`                            | Newest IDs first with an optional exclusive `beforeId` cursor; default limit 100, maximum 1,000                                                                                                                |
| `commitTransition(key, result, state)`                | Validate supplied confirmation counters, atomically save the triggering check, new health, and incident lifecycle; reject CANCELLED and out-of-order transitions                                               |
| `getOpenIncident(key)`, `listIncidents(key, options)` | Inspect the current incident or newest-first history; incident list uses the same cursor/limit convention as checks                                                                                            |
| `resetForRestart(at?)`                                | Reset ACTIVE monitor health/counters/freshness without deleting samples or incidents; inactive monitors retain their last health; accepts an optional UTC epoch-second timestamp                               |
| `assertOwned()`                                       | Fail if ownership has been lost; the engine verifies ownership before and after probes; future notification delivery must also verify ownership                                                                |
| `listRollups(key, resolution, options)`               | Read completed UTC hourly/daily buckets in ascending order; default limit 100, maximum 1,000; see [roll-ups](rollups.md)                                                                                       |
| `runMaintenance(options)`                             | Perform one bounded coverage/roll-up/retention/vacuum/checkpoint slice under the existing engine ownership                                                                                                     |
| `finishObservation(at?)`                              | Close ACTIVE coverage through graceful shutdown and start an UNOBSERVED period; the engine calls this after flushing                                                                                           |

Mutation/history methods fail with `MONITOR_NOT_FOUND` for an absent key. New samples and health transitions require ACTIVE mode. Core storage is a trusted internal interface: YAML/UI mutation authorization belongs to future configuration/server adapters, which must enforce the source ownership policy before calling it.

## Transactions and incidents

The scheduler/state machine is delivered separately in [the engine API](engine.md). It computes consecutive-result counters, including the first failure timestamp, and submits confirmed transitions to `commitTransition`. Storage validates that the new health matches the triggering result and meets the monitor's failure/recovery thresholds. It rejects transitions earlier than the last persisted observation or transition. The engine clamps effective observation timestamps when wall time moves backwards; scheduling uses monotonic time.

The triggering check, health snapshot, and incident opening/resolution either all commit or all roll back. A partial unique index enforces one open incident per monitor. Restart reconciliation reuses an existing open incident when DOWN is reconfirmed; a confirmed recovery closes it. Opening storage alone preserves state; the engine must explicitly invalidate active observations with `resetForRestart` before scheduling.

Ordinary samples do not confirm health. The engine's ordered write buffer flushes older samples before calling `commitTransition`, then emits data events after commit. The returned `TransitionCommit` includes the persisted state and any newly opened/resolved incident; an existing incident reused after restart does not appear as newly opened. The original `checkId` and current open `incident` fields remain available. Confirmation counters advance in engine memory; stored counters describe the last confirmed transition, while ordinary writes update check/freshness metadata. Notification outbox storage/delivery is a later feature and must join the same transition transaction before notifications are enabled.

## Schema and migrations

Migration 1 creates STRICT `settings`, `monitors`, `monitor_state`, `checks`, and `incidents` tables. Foreign keys restrict history deletion; checks are indexed by monitor/time and monitor/ID; incidents have a partial unique index for open incidents. IDs/timestamps are integers, durations are milliseconds, configuration is validated JSON, and diagnostic codes are a fixed safe set. CANCELLED is not a valid persisted outcome.

The connection uses WAL, synchronous=NORMAL, foreign_keys=ON, temp_store=MEMORY, cache_size=-8000, and busy_timeout=5000. Incremental vacuum is configured before the first table and verified on open. An existing database with incompatible vacuum/journal settings is rejected for explicit offline conversion. Runtime conversion/VACUUM is not performed automatically.

Migration 2 adds confirmed coverage spans/cursors, hourly/daily aggregate JSON with sparse histograms, transactional progress, and resumable work tables. Existing schema 1 history supplies raw latency/outcome counts but its unavailable confirmed coverage remains UNOBSERVED. Coverage updates join the corresponding sample/transition/configuration/mode/restart transaction. Backdated checks before a sealed aggregation horizon are rejected. `wal_autocheckpoint=0` delegates checkpoint work to bounded maintenance; see [the limits and recovery procedure](rollups.md).

Migration versions are contiguous from 1 and tracked in `settings.schema_version`. Each migration and its version update share a synchronous transaction. On failure, that migration rolls back; earlier committed migrations remain. A newer schema is rejected rather than downgraded. Never edit a migration after it has shipped; append another numbered migration.

WAL/NORMAL is not a power-loss durability guarantee. Buffered ordinary samples have the documented process-crash loss window. Backups must account for the SQLite database and its active WAL; copying only a live `koru.db` is not a supported backup procedure. Use `koru backup --data-dir <dir> --out <file>` to create an atomic SQLite online backup snapshot cleanly with `0600` permissions. When archiving is no longer sufficient, `deleteMonitorHistory(key)` (exposed via `koru purge-history` and `DELETE /api/monitors/:key/history`) permanently deletes an `ARCHIVED` monitor and all cascade-linked history, and `rotateSecretKey(oldKey, newKey)` re-encrypts all `v1:` secret envelopes atomically.

## Ownership and crash recovery

The lock records a random 256-bit owner token, PID, hostname, creation time, and heartbeat time. A single unreferenced timer updates the record every five seconds. Every storage operation verifies the lock file identity and token. A detected mismatch blocks further operations. Release verifies both file identity and token, never deletes a replacement owner's file, closes its descriptor even on failure, and can be called repeatedly.

A second owner fails before database initialization. An old heartbeat, dead PID, malformed record, or crashed owner never triggers automatic lock deletion. A stopped process may be suspended rather than dead, and PIDs can be reused.

After an unclean exit, inspect the recorded host/PID and verify the prior engine cannot resume. Then use `koru unlock --data-dir <dir> --confirm` (which refuses if the recorded local PID is still alive unless `--force` is passed) or manually remove that data directory's `engine.lock` before restarting. Do not delete database/WAL files to recover an ownership lock. Recovery must never run concurrently with an active owner or a new acquisition.

The Docker image has one exception. Its entrypoint (`scripts/docker-release-lock.mjs`) removes a lock that records the container's own hostname and has not been refreshed for 15 seconds. When a container starts, every process from its previous run is gone, so that owner cannot resume. A lock from another container is never removed.

## Error and verification contract

Failures use `StorageError` with stable codes and safe top-level messages. Codes distinguish invalid input, missing/inactive monitors, invalid transitions, schema/migration errors, constraints, closed databases, and lost/unavailable ownership. Raw underlying causes are internal diagnostics and must not be exposed through future public endpoints or logs without redaction.

Offline tests cover rollback, reopen persistence, source/compiled execution, foreign-key/uniqueness/type constraints, cancellation exclusion, mode/config changes, incident reconciliation, cross-process exclusion, heartbeat updates, and replaced/stale/crashed ownership records. The CI matrix is configured for Windows/Linux and Node 24/26; local success is not a claim that the remote matrix has run.
