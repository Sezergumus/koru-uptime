# Internal roll-ups and maintenance

Phase 1 step 5 adds hourly/daily history, confirmed coverage, and retention to the internal storage/engine APIs. `koru run` applies the configured retention (see [configuration](configuration.md)); these APIs expose no HTTP service or UI.

## Reading history

```ts
import {
  averageLatency,
  mergeAggregates,
  uptime,
} from '../src/core/rollupMath.ts';

const hours = storage.listRollups('api-health', 'hourly', {
  start: 1728000000,
  end: 1728086400,
  limit: 24,
});
const range = mergeAggregates(hours);
console.log(averageLatency(range), uptime(range), range.p95);
```

Run examples with an already open storage instance; paths above are relative to this document. Built applications import the emitted `dist/core/*.js` modules. `listRollups(key, 'hourly' | 'daily', options)` returns ascending, completed UTC buckets whose start falls in `[start, end)`. Defaults are start 0, an unbounded end, and limit 100; limit is capped at 1,000. Queries return available retained buckets without inventing missing history. Select aligned ranges and page with the last bucket start plus its width. Merging hourly/daily results from overlapping ranges double-counts them; callers must choose one nonoverlapping source resolution.

Each result contains outcome counts, seconds for every coverage kind, latency sum/count/min/max, p95, a `p95Approximate` label, and a versioned histogram. `averageLatency` divides summed latency by its count. `uptime` returns a fraction, `UP / (UP + DEGRADED + DOWN)`; both return null for empty denominators. UNKNOWN, UNOBSERVED, PAUSED, MAINTENANCE, and ARCHIVED durations remain visible outside the uptime denominator. A daily bucket includes unobserved time before a monitor's creation, so every completed hour/day accounts for its entire 3,600/86,400 seconds.

## Latency and percentiles

Only UP/DEGRADED samples contribute latency. DOWN contributes an outcome count, and CANCELLED contributes nothing. Exact hourly p95 uses nearest rank `ceil(0.95 * count)`: a durable work table groups identical exact latency values; JavaScript walks their ordered frequencies in bounded pages to find the selected rank. This gives the same exact result as sorting successful samples, including fractional milliseconds and overflow values, without loading an entire hour of raw checks into memory.

Histogram version 1 stores sparse `[upperEdgeMs, count]` pairs for 0 through 300,000 ms. Upper edges use `ceil(latencyMs)`, with zero kept in bucket zero. Merged p95 is approximate, computed from combined counts rather than an average of hourly percentiles. Its quantization error is at most 1 ms when the selected rank lies in the normal range.

Finite latencies above 300,000 ms remain accepted. They increment `overflowCount` and update `overflowMax`, with no clamping into the last ordinary bin. If a merged percentile selects overflow, it returns the maximum overflow value as a conservative upper bound. The 1 ms guarantee does **not** apply there. Exact hourly p95 still uses the original values. Consumers must preserve the approximate label and inspect overflow metadata; they must not present an overflow estimate as a precise measurement. A nonfinite accumulated latency sum fails the transaction rather than persisting corrupt arithmetic.

## Confirmed coverage and process gaps

Migration 2 appends `coverage_cursor`, immutable `coverage_spans`, `hourly_rollups`, `daily_rollups`, `rollup_progress`, and the resumable `rollup_work`/`rollup_latency_work` tables. Migration 1 is unchanged. Schema 1 cannot establish historical confirmed health, settings changes, or process boundaries: its pre-upgrade coverage is UNOBSERVED. Its raw samples can still supply latency/outcome summaries.

Every committed sample first closes the preceding coverage interval, then records the **confirmed** health and a new freshness deadline. Failed samples waiting for confirmation extend the previous confirmed state; they never create downtime by themselves. A DOWN interval begins at confirmation, not the incident's first failure. Coverage ends at the next observation/reset/mode change or the last saved check plus twice the interval, whichever comes first. Stale tails are UNOBSERVED. A later check starts a new fresh interval without filling the intervening gap. Initial and resumed ACTIVE monitors start UNKNOWN. Mode changes are separate excluded durations; renaming preserves coverage, and target/schedule/threshold changes reset it.

The cursor's open tail is provisional. Engine maintenance closes a small amount of coverage only through a safe observation horizon. On an unclean restart, the unproven ACTIVE tail is discarded and the gap from the last durable cursor to restart is UNOBSERVED. The last cursor may be a check or a maintenance observation; it proves the process was alive through that boundary. Historical incidents never fill a restart gap. Graceful shutdown calls `finishObservation(at)` after flushing to close coverage through shutdown, then starts an UNOBSERVED interval. Inactive modes remain excluded across restart. Backwards wall-clock changes cannot create negative spans.

## Maintenance and transaction boundaries

`storage.runMaintenance({ at, maxRows, retention })` performs one synchronous slice. The engine runs it automatically using one cancellable maintenance timer, default 1,000 ms. Configure `maintenance.intervalMs` (25-60,000), `maintenance.maxRows` (1-1,000, default 256), and `maintenance.retention`; `maintenance: false` disables automatic work. This timer is independent of the scheduler's single wake timer. Empty/inactive engines still maintain retained history until shutdown.

Slices cycle through:

1. Close one monitor's coverage through the supplied horizon, round-robin, with at most two span inserts.
2. Resume one hourly work stage: at most `maxRows` raw checks, coverage spans, or exact latency frequencies. Each stage persists its accumulator/cursor transactionally. The sparse histogram has a fixed maximum of 300,001 ordinary bins; JSON serialization/merging cost depends on occupied bins.
3. Merge one completed day from at most 24 hours. Missing hours before monitor creation become UNOBSERVED. This fixed bound is independent of `maxRows`.
4. Inspect at most `maxRows` retention candidates from one of four source tables, rotating tables. Delete only candidates whose dependent summary watermark has committed.
5. Reclaim at most one free page with incremental vacuum, at most once per UTC minute.
6. Read WAL counters with `wal_checkpoint(NOOP)` and run PASSIVE checkpoint only when the active log has at most 1,024 frames. Oversized logs report `checkpoint: 'deferred'`; blocked readers report `'busy'` and later slices retry.

The pinned SQLite library supports NOOP. Automatic checkpoints are disabled on engine connections so commits cannot trigger an unbudgeted checkpoint. PASSIVE does not wait for readers/writers; SQLite has no per-call checkpoint page budget, so larger logs are deliberately deferred. Old allocated WAL file size alone does not determine the active frame count. If deferral persists, stop the engine and close other database readers for an offline checkpoint using a trusted SQLite client, then restart. Never remove live WAL files. Closing the final database connection can also checkpoint; shutdown I/O has no hard wall-clock deadline. These work limits bound rows/pages, not storage latency or throughput. See the [SQLite PRAGMA reference](https://sqlite.org/pragma.html#pragma_wal_checkpoint).

Hourly processing seals its source interval before the first slice. The final aggregate and completed watermark commit together, and the work record is removed in that transaction. Resuming after reopen or retrying a failed transaction never adds the same observations twice. Daily publication and its watermark are also atomic. Completed buckets are never retroactively changed by a late failure confirmation. Backdated raw checks before the sealed horizon fail with INVALID_INPUT; cancellation remains an ignored identity operation. Before any aggregation has sealed history, backdated raw samples can move the initial summary watermark earlier, but cannot create confirmed coverage before monitor creation.

The engine clamps effective probe timestamps to their launch/restart boundary and holds the maintenance horizon at the oldest in-flight probe or buffered result. It does not force early buffer flushes. Thus aggregation cannot seal past an observation that still needs to commit. Programmatic callers outside the engine must provide the same ordering: submit all results before advancing maintenance beyond their timestamps, and call `resetForRestart` before new monitoring after reopening. Opening storage for inspection alone does not imply a restart. The trusted internal maintenance API assumes the process is alive through its supplied horizon.

`maintenance` events report each completed slice, including deferred/busy checkpoints. They publish after the slice returns, and subscriber failures follow the existing isolated `listenerError` behavior. Storage/maintenance failures stop the engine through its ordinary failure/shutdown path. Shutdown cancels maintenance before draining probes and writes; no maintenance callback touches closed storage.

## Retention and verification

Defaults remain raw 24 hours, hourly 30 days, daily 400 days. Raw checks and coverage spans need completed hourly summaries before deletion; hourly summaries need completed daily summaries. Daily summaries may expire after their own retention window. A raw check exactly at the next-hour watermark belongs to the unprocessed hour and is preserved. Delayed aggregation extends retention; it never discards inputs to catch up. Spans crossing a watermark remain until their entire duration has been summarized. Conservative candidate ordering can also retain extra rows behind blocked older work. Retention does not delete monitors, incidents, progress, or the open coverage cursor.

Offline source and compiled tests cover bucket boundaries, exact/merged/overflow percentiles, weighted means, null denominators, confirmation/freshness, modes/configuration, process gaps, multi-monitor progress, partial work across reopen, reruns, transactional rollback, catch-up before pruning, watermark boundaries, and bounded physical maintenance. Engine tests cross an hour boundary with pending buffered and in-flight results. These are correctness checks; the repository makes no measured performance claim or claim of a completed remote CI run.
