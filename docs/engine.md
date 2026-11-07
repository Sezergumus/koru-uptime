# Internal monitoring engine

The engine in `src/core/engine.ts` combines probes and SQLite storage with a scheduler, pure health state machine, ordered write buffer, committed events, bounded history maintenance, and shutdown lifecycle. It is a programmatic core API. `koru run` hosts it with a YAML loader (see [configuration](configuration.md)); notification delivery, HTTP serving, and UI integration are not implemented yet. See [roll-ups and maintenance](rollups.md) for delivered history behavior.

## Programmatic use

Run a script from the repository root with Node's native TypeScript support. Configure monitors before starting the engine:

```ts
import { once } from 'node:events';
import { openDatabase } from './src/core/db.ts';
import { bindProcessSignals, MonitoringEngine } from './src/core/engine.ts';

const storage = openDatabase('./data');
if (!storage.getMonitor('api-health')) {
  storage.createMonitor({
    key: 'api-health',
    name: 'API health',
    source: 'ui',
    config: {
      type: 'HTTP',
      url: 'http://127.0.0.1:8080/health',
      timeoutMs: 1000,
    },
  });
}

const engine = new MonitoringEngine(storage);
engine.on('check', ({ key, result }) => {
  console.log(key, result.status, result.latencyMs);
});
engine.on('failure', (error) => {
  console.error(error.code, error.message);
  process.exitCode = 1;
});
engine.on('listenerError', ({ error }) => {
  console.error(error.code, error.message);
});

const detachSignals = bindProcessSignals(engine);
const stopped = once(engine, 'stopped');
try {
  engine.start();
  await stopped;
} catch {
  process.exitCode = 1;
} finally {
  detachSignals();
  await engine.shutdown().catch(() => {
    process.exitCode = 1;
  });
}
```

Passing storage to `MonitoringEngine` transfers responsibility for closing it to the engine. Do not close it or change monitor settings while that engine is active. `createEngine(directory, options)` is a convenience for opening an already configured database and constructing an engine; it does not start it automatically. Factory option-validation failures release storage ownership.

The current engine uses a static monitor snapshot. ACTIVE monitors are loaded in bounded pages; PAUSED, MAINTENANCE, and ARCHIVED monitors are excluded. Before and after each probe, it verifies ownership and the configured target/schedule/mode snapshot. A changed snapshot fails safely instead of saving an obsolete result. Stop the engine before applying those changes, then construct/start a new engine. Maintenance uses one separate cancellable timer, including with an empty/inactive probe schedule. With maintenance disabled, a hosting adapter owns the idle process lifecycle.

## Scheduling and health

The scheduler stores one next-due entry per idle monitor in a min-heap and uses at most one wake-up timer. Running monitors have no heap entry. The default global concurrency is 10; a monitor never overlaps itself. When all workers are occupied, completion wakes the queue instead of a repeated zero-delay timer.

The initial spread is up to 1,000 ms and interval jitter is ±10%. The next interval is measured from the preceding launch. If a probe runs past that due time, it can have one immediately due successor after completion. Event-loop delays never create an accumulated queue of historical checks. Scheduling uses monotonic time, independent of UTC wall-clock changes.

Health starts UNKNOWN on engine startup. Three consecutive DOWN results confirm DOWN; two consecutive successful results confirm UP/DEGRADED from UNKNOWN or DOWN. Each monitor can configure these thresholds. Any success resets the failure streak; any DOWN resets recovery. Once healthy, UP/DEGRADED follows each successful result immediately. A cancellation changes no counters, creates no history sample, and cannot open an incident. Streaks are capped at their thresholds and kept in memory; restart begins fresh streaks.

Only a confirmed DOWN opens an incident. Recovery closes it. Reconfirming DOWN after restart reuses the preexisting open incident rather than publishing a duplicate opening. The state machine is pure and can be tested with supplied results without touching storage.

Probe timestamps are UTC epoch seconds. The engine clamps a backwards timestamp to the monitor's launch and last effective timestamp, including its restart boundary; repeated timestamps are possible during a clock correction. Probe duration and scheduling remain monotonic. This prevents negative incident spans without claiming that a backwards system clock provides accurate elapsed wall time. Maintenance cannot advance beyond the oldest in-flight or buffered observation and does not change ordinary flush deadlines.

## Writes and events

Ordinary samples flush within five seconds of the first pending sample or at 1,000 samples. Later samples do not postpone that deadline. Pending work is capped at 10,000; normal synchronous operation flushes before that backstop is reached. Producer-owned result objects are copied into a safe, frozen, fixed-field representation.

A critical transition drains older ordinary samples first, then saves its triggering sample, confirmed state, and incident changes through one transition transaction. The trigger is not also queued as an ordinary sample. Queue entries are removed only after successful commit. Empty/repeated flushes never replay already committed work.

Core-generated data events are published after their transactions commit:

| Event              | Payload                                                                    |
| ------------------ | -------------------------------------------------------------------------- |
| `check`            | Stable monitor key, saved check ID, sanitized result                       |
| `stateChange`      | Key, previous health, committed state snapshot                             |
| `incidentOpened`   | Key and newly opened incident; absent for an incident reused after restart |
| `incidentResolved` | Key and the committed resolved incident                                    |

For a critical commit, `check` precedes `stateChange` and the incident event. Ordinary check events may be delayed until a buffer flush. Public status adapters must still apply their own explicit publishing/sanitization policy; core events are not a public SSE API.

The engine also emits `maintenance` (phase, inspected rows, completion, and optional checkpoint status), `failure`, `listenerError`, and `stopped`. These are lifecycle/diagnostic events, not probe records. Maintenance events follow the slice's completed transaction or physical maintenance call. Synchronous subscriber exceptions and rejected subscriber promises are isolated per subscriber and reported as `listenerError`; they do not stop other subscribers or retry saved transactions. `once` subscriptions keep their normal single-delivery behavior. A failing listenerError handler is isolated without recursive error reporting.

## Failure and shutdown

An ownership/storage/configuration/probe-contract failure stops new scheduling, aborts active work, reports one primary failure, and starts cleanup. Uncommitted writes remain in the bounded buffer. Cleanup attempts one final flush; already committed samples are not retried. Even if that final attempt succeeds, the original failure remains available and `shutdown()` rejects. Pending data is in memory, not a durable retry queue.

`shutdown()` synchronously stops new scheduling and cancels maintenance, returning one shared promise for repeated calls. It allows active probes up to five seconds, then aborts them and awaits their managed completion. Late results after cancellation cannot write to closed storage. It flushes remaining work, finishes confirmed coverage through shutdown, closes SQLite, releases ownership, and emits `stopped`. The probe grace deadline does not impose a hard total process-exit deadline on synchronous SQLite I/O or user callbacks. Failed final writes/ownership release reject shutdown.

`bindProcessSignals(engine)` attaches SIGINT/SIGTERM handlers explicitly and returns a detach function. They request the same shutdown promise and detach on stop. Importing the module alone does not install process handlers. The hosting adapter should log only safe error codes/messages and set a failure exit code when a failure event occurs. Do not expose raw error causes publicly.

## Options and verification

Defaults: concurrency 10, jitter 0.1, initialSpreadMs 1000, shutdownGraceMs 5000, buffer.flushIntervalMs 5000, buffer.flushSize 1000, buffer.maxPending 10000. Limits are validated. Jitter can be reduced to zero; the shutdown grace and buffer interval/size can be shortened. Runtime clock/timer functions, randomness, and the probe function can be injected for deterministic tests. Custom probes must follow the cancellation/resource-cleanup contract; the engine cannot forcibly close resources owned by an arbitrary noncooperating custom probe.

Maintenance defaults to intervalMs 1000 and maxRows 256, with raw/hourly/daily retention of 24 hours/30 days/400 days. Set `maintenance: false` to disable automatic work or use a `maintenance` options object to configure these values. Disabling maintenance retains source data until explicit catch-up; it also disables automatic engine checkpoints. Bounded rows/pages are not a hard storage-latency guarantee. Checkpoint deferral/busy states are visible in maintenance events.

The source tests exercise real SQLite with controlled clocks, including concurrency, one-timer scheduling for 1,000 monitors, coalescing, confirmation/recovery, cancelled checks, write ordering and failures, restart reconciliation, ownership loss, subscriber failures, and shutdown. Loopback HTTP tests exercise real probe completion and cancellation. The compiled test runs the emitted engine against an owned database and verifies persistence after shutdown. These tests are correctness checks, not resource/throughput benchmark claims.
