// Advances durable coverage and resumable roll-ups in bounded maintenance slices.
import type Database from 'better-sqlite3';
import type {
  Aggregate,
  CoverageKind,
  MaintenanceOptions,
  MaintenanceResult,
  Rollup,
} from '../shared/rollupTypes.ts';
import type { MonitorMode } from '../shared/storageTypes.ts';
import {
  addLatency,
  bucketStart,
  DAY,
  emptyAggregate,
  HOUR,
  mergeAggregates,
} from './rollupMath.ts';
import { integer, invalid } from './storageValidation.ts';

type Cursor = {
  monitorId: number;
  at: number;
  kind: CoverageKind;
  staleAfter: number | null;
};
type Work = {
  monitorId: number;
  bucketStart: number;
  stage: 'checks' | 'coverage' | 'percentile';
  cursorTime: number;
  cursorId: number;
  seen: number;
  aggregate: string;
};
type Progress = { hourlyNext: number; dailyNext: number; sealedBefore: number };
const PHASES = [
  'coverage',
  'hourly',
  'daily',
  'retention',
  'vacuum',
  'checkpoint',
] as const;

export class RollupStorage {
  private readonly db: Database.Database;
  private phase = 0;
  private coverageMonitor = 0;
  private retentionTable = 0;
  private vacuumAt = -Infinity;
  private readonly statements;

  constructor(db: Database.Database) {
    this.db = db;
    const prepare = <Row>(sql: string) => db.prepare<unknown[], Row>(sql);
    this.statements = {
      cursor: prepare<Cursor>(
        'SELECT monitor_id AS monitorId, at, kind, stale_after AS staleAfter FROM coverage_cursor WHERE monitor_id = ?',
      ),
      nextCursor: prepare<Cursor & { mode: MonitorMode }>(
        'SELECT c.monitor_id AS monitorId, c.at, c.kind, c.stale_after AS staleAfter, m.mode FROM coverage_cursor c JOIN monitors m ON m.id = c.monitor_id WHERE c.monitor_id > ? ORDER BY c.monitor_id LIMIT 1',
      ),
      setCursor: prepare<never>(
        'UPDATE coverage_cursor SET at = @at, kind = @kind, stale_after = @staleAfter WHERE monitor_id = @monitorId',
      ),
      span: prepare<never>(
        'INSERT INTO coverage_spans (monitor_id, start_at, end_at, kind) VALUES (?, ?, ?, ?)',
      ),
      progress: prepare<Progress>(
        'SELECT hourly_next AS hourlyNext, daily_next AS dailyNext, sealed_before AS sealedBefore FROM rollup_progress WHERE monitor_id = ?',
      ),
      rewind: prepare<never>(
        'UPDATE rollup_progress SET hourly_next = min(hourly_next, ?), daily_next = min(daily_next, ?) WHERE monitor_id = ? AND sealed_before = 0',
      ),
      work: prepare<Work>(
        'SELECT monitor_id AS monitorId, bucket_start AS bucketStart, stage, cursor_time AS cursorTime, cursor_id AS cursorId, seen, aggregate FROM rollup_work ORDER BY bucket_start, monitor_id LIMIT 1',
      ),
      candidate: prepare<{
        monitorId: number;
        bucketStart: number;
      }>(`SELECT p.monitor_id AS monitorId, p.hourly_next AS bucketStart FROM rollup_progress p JOIN coverage_cursor c USING(monitor_id)
        WHERE p.hourly_next + 3600 <= ? AND c.at >= p.hourly_next + 3600 ORDER BY p.hourly_next, p.monitor_id LIMIT 1`),
      seal: prepare<never>(
        'UPDATE rollup_progress SET sealed_before = ? WHERE monitor_id = ?',
      ),
      saveWork:
        prepare<never>(`INSERT INTO rollup_work VALUES (@monitorId, @bucketStart, @stage, @cursorTime, @cursorId, @seen, @aggregate)
        ON CONFLICT(monitor_id) DO UPDATE SET stage = excluded.stage, cursor_time = excluded.cursor_time, cursor_id = excluded.cursor_id, seen = excluded.seen, aggregate = excluded.aggregate`),
      checks: prepare<{
        id: number;
        at: number;
        status: 'UP' | 'DEGRADED' | 'DOWN';
        latency: number;
      }>(`SELECT id, checked_at AS at, status, latency_ms AS latency FROM checks
        WHERE monitor_id = @monitorId AND checked_at >= @start AND checked_at < @end
        AND (checked_at, id) > (@time, @id) ORDER BY checked_at, id LIMIT @limit`),
      latency: prepare<never>(`INSERT INTO rollup_latency_work VALUES (?, ?, 1)
        ON CONFLICT(monitor_id, latency_ms) DO UPDATE SET count = count + 1`),
      latencies: prepare<{ latency: number; count: number }>(
        'SELECT latency_ms AS latency, count FROM rollup_latency_work WHERE monitor_id = ? ORDER BY latency_ms LIMIT ?',
      ),
      removeLatency: prepare<never>(
        'DELETE FROM rollup_latency_work WHERE monitor_id = ? AND latency_ms = ?',
      ),
      spans: prepare<{
        id: number;
        start: number;
        end: number;
        kind: CoverageKind;
      }>(`SELECT id, start_at AS start, end_at AS end, kind FROM coverage_spans
        WHERE monitor_id = @monitorId AND end_at > @after AND end_at > @start AND start_at < @end ORDER BY end_at LIMIT @limit`),
      hourly:
        prepare<never>(`INSERT INTO hourly_rollups (monitor_id, bucket_start, aggregate) VALUES (?, ?, ?)
        ON CONFLICT(monitor_id, bucket_start) DO UPDATE SET aggregate = excluded.aggregate`),
      hourlyProgress: prepare<never>(
        'UPDATE rollup_progress SET hourly_next = ? WHERE monitor_id = ?',
      ),
      removeWork: prepare<never>(
        'DELETE FROM rollup_work WHERE monitor_id = ?',
      ),
      dailyCandidate: prepare<{
        monitorId: number;
        start: number;
      }>(`SELECT monitor_id AS monitorId, daily_next AS start FROM rollup_progress
        WHERE daily_next + 86400 <= hourly_next AND daily_next + 86400 <= ? ORDER BY daily_next, monitor_id LIMIT 1`),
      dailySources: prepare<{ aggregate: string }>(
        'SELECT aggregate FROM hourly_rollups WHERE monitor_id = ? AND bucket_start >= ? AND bucket_start < ? ORDER BY bucket_start LIMIT 24',
      ),
      daily:
        prepare<never>(`INSERT INTO daily_rollups (monitor_id, bucket_start, aggregate) VALUES (?, ?, ?)
        ON CONFLICT(monitor_id, bucket_start) DO UPDATE SET aggregate = excluded.aggregate`),
      dailyProgress: prepare<never>(
        'UPDATE rollup_progress SET daily_next = ? WHERE monitor_id = ?',
      ),
      listHourly: prepare<{ bucketStart: number; aggregate: string }>(
        'SELECT bucket_start AS bucketStart, aggregate FROM hourly_rollups WHERE monitor_id = ? AND bucket_start >= ? AND bucket_start < ? ORDER BY bucket_start LIMIT ?',
      ),
      listDaily: prepare<{ bucketStart: number; aggregate: string }>(
        'SELECT bucket_start AS bucketStart, aggregate FROM daily_rollups WHERE monitor_id = ? AND bucket_start >= ? AND bucket_start < ? ORDER BY bucket_start LIMIT ?',
      ),
      retention: [
        {
          table: 'checks',
          time: 'checked_at',
          dependency: 'hourly_next',
          width: 1,
        },
        {
          table: 'coverage_spans',
          time: 'end_at',
          dependency: 'hourly_next',
          width: 0,
        },
        {
          table: 'hourly_rollups',
          time: 'bucket_start',
          dependency: 'daily_next',
          width: HOUR,
        },
        {
          table: 'daily_rollups',
          time: 'bucket_start',
          dependency: null,
          width: DAY,
        },
      ].map(({ table, time, dependency, width }) => ({
        // Only these fixed internal identifiers enter SQL; values remain bound parameters.
        candidates: prepare<{
          id: number;
          safe: number;
        }>(`SELECT s.id, ${dependency ? `s.${time} + ${width} <= p.${dependency}` : '1'} AS safe
          FROM (SELECT id, monitor_id, ${time} FROM ${table} WHERE ${time} <= ? - ${width} ORDER BY ${time}, id LIMIT ?) s
          JOIN rollup_progress p ON p.monitor_id = s.monitor_id`),
        remove: prepare<never>(`DELETE FROM ${table} WHERE id = ?`),
      })),
    };
  }

  assertWritable(monitorId: number, at: number): void {
    const progress = this.statements.progress.get(monitorId);
    if (progress && at < progress.sealedBefore)
      invalid(
        'Check predates sealed history. Submit observations before aggregation starts.',
      );
    if (progress?.sealedBefore === 0)
      this.statements.rewind.run(
        bucketStart(at),
        bucketStart(at, DAY),
        monitorId,
      );
  }

  observe(
    monitorId: number,
    at: number,
    kind: CoverageKind,
    staleAfter: number | null,
    discardTail = false,
  ): void {
    const cursor = this.statements.cursor.get(monitorId);
    if (!cursor || at < cursor.at) return;
    if (discardTail) {
      cursor.kind = 'UNOBSERVED';
      cursor.staleAfter = null;
    }
    this.advance(cursor, at);
    this.statements.setCursor.run({ monitorId, at, kind, staleAfter });
  }

  restart(at: number): void {
    let id = 0;
    for (;;) {
      const cursor = this.statements.nextCursor.get(id);
      if (!cursor) break;
      id = cursor.monitorId;
      if (cursor.mode !== 'ACTIVE') {
        if (cursor.kind !== cursor.mode)
          this.observe(id, Math.max(at, cursor.at), cursor.mode, null, true);
        continue;
      }
      this.observe(id, Math.max(at, cursor.at), 'UNKNOWN', null, true);
    }
  }

  finish(at: number): void {
    let id = 0;
    for (;;) {
      const cursor = this.statements.nextCursor.get(id);
      if (!cursor) break;
      id = cursor.monitorId;
      if (cursor.mode !== 'ACTIVE') continue;
      this.observe(id, Math.max(at, cursor.at), 'UNOBSERVED', null);
    }
  }

  list(
    monitorId: number,
    resolution: 'hourly' | 'daily',
    options: { start?: number; end?: number; limit?: number },
  ): Rollup[] {
    const statement =
      resolution === 'hourly'
        ? this.statements.listHourly
        : this.statements.listDaily;
    return statement
      .all(
        monitorId,
        integer(options.start ?? 0, 'Range start'),
        integer(options.end ?? Number.MAX_SAFE_INTEGER, 'Range end'),
        integer(options.limit ?? 100, 'Roll-up limit', 1, 1000),
      )
      .map((row) => ({
        ...(JSON.parse(row.aggregate) as Aggregate),
        bucketStart: row.bucketStart,
      }));
  }

  run(options: MaintenanceOptions = {}): MaintenanceResult {
    const at = integer(
      options.at ?? Math.floor(Date.now() / 1000),
      'Maintenance timestamp',
    );
    const limit = integer(
      options.maxRows ?? 256,
      'Maintenance row budget',
      1,
      1000,
    );
    const retention = {
      rawHours: integer(
        options.retention?.rawHours ?? 24,
        'Raw retention hours',
        1,
        87600,
      ),
      hourlyDays: integer(
        options.retention?.hourlyDays ?? 30,
        'Hourly retention days',
        1,
        36500,
      ),
      dailyDays: integer(
        options.retention?.dailyDays ?? 400,
        'Daily retention days',
        1,
        36500,
      ),
    };
    const phase = PHASES[this.phase % PHASES.length] ?? 'coverage';
    let result: MaintenanceResult;
    if (phase === 'checkpoint') {
      result = this.checkpoint();
    } else if (phase === 'vacuum') {
      if (at - this.vacuumAt >= 60) {
        this.db.pragma('incremental_vacuum(1)');
        this.vacuumAt = at;
      }
      result = { phase, rows: 0, completed: true };
    } else
      result = this.db
        .transaction(() => {
          if (phase === 'coverage') {
            const cursor =
              this.statements.nextCursor.get(this.coverageMonitor) ??
              this.statements.nextCursor.get(0);
            if (cursor) {
              this.advance(cursor, Math.max(at, cursor.at));
              this.coverageMonitor = cursor.monitorId;
            }
            return { phase, rows: cursor ? 1 : 0, completed: true };
          }
          if (phase === 'hourly') return this.hourly(at, limit);
          if (phase === 'daily') return this.daily(at);
          const index = this.retentionTable % this.statements.retention.length;
          const queries = this.statements.retention[index];
          const age =
            index < 2
              ? retention.rawHours * HOUR
              : index === 2
                ? retention.hourlyDays * DAY
                : retention.dailyDays * DAY;
          const candidates = queries?.candidates.all(at - age, limit) ?? [];
          for (const row of candidates)
            if (row.safe) queries?.remove.run(row.id);
          this.retentionTable++;
          return {
            phase,
            rows: candidates.length,
            completed: candidates.length < limit,
          };
        })
        .immediate();
    this.phase++;
    return result;
  }

  private advance(cursor: Cursor, at: number): void {
    const until =
      cursor.staleAfter === null
        ? at
        : Math.max(cursor.at, Math.min(at, cursor.staleAfter));
    if (until > cursor.at)
      this.statements.span.run(cursor.monitorId, cursor.at, until, cursor.kind);
    if (at > until)
      this.statements.span.run(cursor.monitorId, until, at, 'UNOBSERVED');
    this.statements.setCursor.run({ ...cursor, at });
  }

  private hourly(at: number, limit: number): MaintenanceResult {
    let work = this.statements.work.get();
    if (!work) {
      const candidate = this.statements.candidate.get(bucketStart(at));
      if (!candidate) return { phase: 'hourly', rows: 0, completed: true };
      work = {
        ...candidate,
        stage: 'checks',
        cursorTime: candidate.bucketStart,
        cursorId: 0,
        seen: 0,
        aggregate: JSON.stringify(emptyAggregate(HOUR)),
      };
      this.statements.seal.run(
        candidate.bucketStart + HOUR,
        candidate.monitorId,
      );
    }
    const aggregate = JSON.parse(work.aggregate) as Aggregate;
    const end = work.bucketStart + HOUR;
    let rows = 0;
    let completed = false;
    if (work.stage === 'checks') {
      const checks = this.statements.checks.all({
        monitorId: work.monitorId,
        start: work.bucketStart,
        end,
        time: work.cursorTime,
        id: work.cursorId,
        limit,
      });
      for (const check of checks) {
        aggregate.counts[check.status]++;
        if (check.status !== 'DOWN') {
          addLatency(aggregate, check.latency);
          this.statements.latency.run(work.monitorId, check.latency);
        }
        work.cursorTime = check.at;
        work.cursorId = check.id;
      }
      rows = checks.length;
      if (rows < limit) {
        work.stage = 'coverage';
        work.cursorTime = work.bucketStart;
      }
    } else if (work.stage === 'coverage') {
      const spans = this.statements.spans.all({
        monitorId: work.monitorId,
        start: work.bucketStart,
        end,
        after: work.cursorTime,
        limit,
      });
      for (const span of spans) {
        const duration =
          Math.min(end, span.end) - Math.max(work.bucketStart, span.start);
        aggregate.seconds.UNOBSERVED -= duration;
        aggregate.seconds[span.kind] += duration;
        work.cursorTime = span.end;
      }
      rows = spans.length;
      if (rows < limit) work.stage = 'percentile';
    } else {
      const latencies = this.statements.latencies.all(work.monitorId, limit);
      const rank = Math.ceil(aggregate.latencyCount * 0.95);
      for (const item of latencies) {
        work.seen += item.count;
        if (aggregate.p95 === null && work.seen >= rank)
          aggregate.p95 = item.latency;
        this.statements.removeLatency.run(work.monitorId, item.latency);
      }
      rows = latencies.length;
      if (rows < limit) {
        aggregate.p95Approximate = false;
        this.statements.hourly.run(
          work.monitorId,
          work.bucketStart,
          JSON.stringify(aggregate),
        );
        this.statements.hourlyProgress.run(end, work.monitorId);
        this.statements.removeWork.run(work.monitorId);
        completed = true;
      }
    }
    if (!completed)
      this.statements.saveWork.run({
        ...work,
        aggregate: JSON.stringify(aggregate),
      });
    return { phase: 'hourly', rows, completed };
  }

  private daily(at: number): MaintenanceResult {
    const candidate = this.statements.dailyCandidate.get(bucketStart(at, DAY));
    if (!candidate) return { phase: 'daily', rows: 0, completed: true };
    const sources = this.statements.dailySources.all(
      candidate.monitorId,
      candidate.start,
      candidate.start + DAY,
    );
    const merged = mergeAggregates(
      sources.map((row) => JSON.parse(row.aggregate) as Aggregate),
    );
    merged.seconds.UNOBSERVED += DAY - sources.length * HOUR;
    this.statements.daily.run(
      candidate.monitorId,
      candidate.start,
      JSON.stringify(merged),
    );
    this.statements.dailyProgress.run(
      candidate.start + DAY,
      candidate.monitorId,
    );
    return { phase: 'daily', rows: sources.length, completed: true };
  }

  private checkpoint(): MaintenanceResult {
    // NOOP reads WAL counters without checkpointing. PASSIVE itself has no page-limit API.
    const status = (this.db.pragma('wal_checkpoint(NOOP)') as unknown[])[0] as
      | { busy: number; log: number; checkpointed: number }
      | undefined;
    if (!status || status.log > 1024)
      return {
        phase: 'checkpoint',
        rows: 0,
        completed: false,
        checkpoint: 'deferred',
      };
    const row = (this.db.pragma('wal_checkpoint(PASSIVE)') as unknown[])[0] as
      | { busy: number; log: number; checkpointed: number }
      | undefined;
    const completed = !row || (row.busy === 0 && row.log === row.checkpointed);
    return {
      phase: 'checkpoint',
      rows: 0,
      completed,
      checkpoint: completed ? 'done' : 'busy',
    };
  }
}
