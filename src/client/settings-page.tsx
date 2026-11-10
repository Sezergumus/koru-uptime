// Renders engine telemetry, SQLite WAL & roll-up maintenance settings, notification outbox, and full koru.yml export.
import {
  Bell,
  Database,
  FileCode,
  KeyRound,
  Lock,
  Send,
  Server,
} from 'lucide-react';
import { useMemo } from 'react';
import { CopyButton } from './copy-button.tsx';
import {
  formatRelativeTime,
  formatUtcTimestamp,
  toFullKoruYaml,
} from './formatters.ts';
import { useMonitorStore } from './monitor-store.tsx';
import { StatusDot } from './status-dot.tsx';

export function SettingsPage() {
  const {
    monitors,
    channels,
    outbox,
    telemetry,
    nowEpoch,
    triggerTestNotification,
  } = useMonitorStore();

  const fullYaml = useMemo(
    () => toFullKoruYaml(monitors, telemetry.retention),
    [monitors, telemetry.retention],
  );

  const yamlOwnedCount = monitors.filter((m) => m.source === 'yaml').length;
  const uiOwnedCount = monitors.filter((m) => m.source === 'ui').length;

  return (
    <div className="flex-1 overflow-y-auto p-6">
      <div className="mx-auto max-w-5xl space-y-6">
        {/* Page Heading */}
        <div className="flex items-center justify-between border-b border-white/[0.06] pb-4">
          <div>
            <h1 className="text-[16px] font-semibold tracking-tight text-[#EDEDEF]">
              Engine, Storage &amp; Configuration
            </h1>
            <p className="mt-0.5 text-[12px] text-[#8A8F98]">
              Single-process Node.js monitoring engine with embedded SQLite WAL
              storage and bounded maintenance.
            </p>
          </div>
          <span className="rounded-[4px] border border-white/[0.08] bg-[#0F1012] px-2.5 py-1 font-mono-tabular text-[11.5px] text-[#8A8F98]">
            schema_version = {telemetry.schemaVersion}
          </span>
        </div>

        {/* Section 1: Engine & SQLite Health */}
        <section className="space-y-3">
          <div className="flex items-center gap-2 text-[13px] font-medium text-[#EDEDEF]">
            <Database className="h-4 w-4 text-[#8A8F98]" />
            <h2>SQLite WAL Storage &amp; Bounded Maintenance</h2>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-[6px] border border-white/[0.06] bg-[#0F1012] p-3.5">
              <div className="text-[11px] text-[#8A8F98]">
                Process Memory (RSS)
              </div>
              <div className="mt-1 font-mono-tabular text-[18px] font-semibold text-[#EDEDEF]">
                {telemetry.rssMb.toFixed(1)} MB
              </div>
              <div className="mt-1 font-mono-tabular text-[11px] text-[#10B981]">
                Target &lt; 100 MB idle
              </div>
            </div>

            <div className="rounded-[6px] border border-white/[0.06] bg-[#0F1012] p-3.5">
              <div className="text-[11px] text-[#8A8F98]">
                Active WAL Frames
              </div>
              <div className="mt-1 font-mono-tabular text-[18px] font-semibold text-[#EDEDEF]">
                {telemetry.walActiveFrames} /{' '}
                {telemetry.walCheckpointBudgetFrames}
              </div>
              <div className="mt-1 font-mono-tabular text-[11px] text-[#8A8F98]">
                PASSIVE checkpoint: {telemetry.lastCheckpointStatus}
              </div>
            </div>

            <div className="rounded-[6px] border border-white/[0.06] bg-[#0F1012] p-3.5">
              <div className="text-[11px] text-[#8A8F98]">
                Ordered Write Buffer
              </div>
              <div className="mt-1 font-mono-tabular text-[18px] font-semibold text-[#EDEDEF]">
                {telemetry.writeBufferPending} / {telemetry.writeBufferCapacity}
              </div>
              <div className="mt-1 font-mono-tabular text-[11px] text-[#8A8F98]">
                Batch flush ≤ {telemetry.flushIntervalMs / 1000}s or 1,000 rows
              </div>
            </div>

            <div className="rounded-[6px] border border-white/[0.06] bg-[#0F1012] p-3.5">
              <div className="text-[11px] text-[#8A8F98]">
                Min-Heap Scheduler
              </div>
              <div className="mt-1 font-mono-tabular text-[18px] font-semibold text-[#EDEDEF]">
                {telemetry.schedulerInFlight} /{' '}
                {telemetry.schedulerConcurrencyLimit}
              </div>
              <div className="mt-1 font-mono-tabular text-[11px] text-[#8A8F98]">
                Single wake timer · ±10% jitter
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <div className="rounded-[6px] border border-white/[0.06] bg-[#0F1012] p-4 space-y-2">
              <div className="text-[12px] font-medium text-[#EDEDEF]">
                Connection PRAGMAs &amp; Durability Contract
              </div>
              <pre className="overflow-x-auto rounded-[4px] border border-white/[0.06] bg-[#08090A] p-2.5 font-mono-tabular text-[11px] leading-relaxed text-[#8A8F98]">
                {`journal_mode = WAL\nsynchronous = NORMAL\nforeign_keys = ON\ntemp_store = MEMORY\ncache_size = -8000\nbusy_timeout = 5000\nauto_vacuum = INCREMENTAL`}
              </pre>
              <p className="text-[11px] text-[#62666D]">
                Critical transitions commit the triggering check, state,
                incident, and outbox entry atomically. Ordinary checks
                batch-flush within 5s.
              </p>
            </div>

            <div className="rounded-[6px] border border-white/[0.06] bg-[#0F1012] p-4 space-y-2.5">
              <div className="text-[12px] font-medium text-[#EDEDEF]">
                Roll-up Quantiles &amp; Dependency-Safe Retention
              </div>
              <div className="divide-y divide-white/[0.06] rounded-[4px] border border-white/[0.06] bg-[#08090A] font-mono-tabular text-[11.5px]">
                <div className="flex items-center justify-between px-3 py-2">
                  <span className="text-[#8A8F98]">Raw check samples</span>
                  <span className="text-[#EDEDEF]">
                    {telemetry.retention.rawHours} hours
                  </span>
                </div>
                <div className="flex items-center justify-between px-3 py-2">
                  <span className="text-[#8A8F98]">
                    Hourly roll-ups (exact nearest-rank p95)
                  </span>
                  <span className="text-[#EDEDEF]">
                    {telemetry.retention.hourlyDays} days
                  </span>
                </div>
                <div className="flex items-center justify-between px-3 py-2">
                  <span className="text-[#8A8F98]">
                    Daily roll-ups (1ms sparse histogram ~p95)
                  </span>
                  <span className="text-[#EDEDEF]">
                    {telemetry.retention.dailyDays} days
                  </span>
                </div>
              </div>
              <p className="text-[11px] text-[#62666D]">
                Source pruning waits until dependent hourly and daily watermarks
                commit. Percentiles are never averaged.
              </p>
            </div>
          </div>
        </section>

        {/* Section 2: Notification Channels & Durable Outbox */}
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-[13px] font-medium text-[#EDEDEF]">
              <Bell className="h-4 w-4 text-[#8A8F98]" />
              <h2>Notification Channels &amp; Durable Outbox</h2>
            </div>
            <span className="inline-flex items-center gap-1.5 rounded-[4px] border border-white/[0.06] bg-[#0F1012] px-2 py-0.5 font-mono-tabular text-[11px] text-[#8A8F98]">
              <KeyRound className="h-3 w-3 text-[#10B981]" />
              <span>KORU_SECRET_KEY (AES-256-GCM)</span>
            </span>
          </div>

          <div className="divide-y divide-white/[0.06] rounded-[6px] border border-white/[0.06] bg-[#0F1012]">
            {channels.map((ch) => (
              <div
                key={ch.id}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
              >
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    <StatusDot state={ch.enabled ? 'UP' : 'PAUSED'} />
                    <span className="text-[13px] font-medium text-[#EDEDEF]">
                      {ch.name}
                    </span>
                    <span className="rounded-[4px] border border-white/[0.06] bg-[#08090A] px-1.5 py-0.2 font-mono-tabular text-[10.5px] text-[#8A8F98]">
                      {ch.type}
                    </span>
                    <span className="font-mono-tabular text-[11px] text-[#62666D]">
                      {ch.key}
                    </span>
                  </div>
                  <div className="font-mono-tabular text-[11.5px] text-[#8A8F98]">
                    {ch.endpointOrRecipient}
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  {ch.secretEnvRefs.length > 0 ? (
                    <div className="flex items-center gap-1">
                      {ch.secretEnvRefs.map((ref) => (
                        <span
                          key={ref}
                          className="inline-flex items-center gap-1 rounded-[4px] border border-white/[0.06] bg-[#08090A] px-1.5 py-0.5 font-mono-tabular text-[10.5px] text-[#8A8F98]"
                        >
                          <Lock className="h-2.5 w-2.5 text-[#62666D]" />
                          <span>{ref}</span>
                        </span>
                      ))}
                    </div>
                  ) : null}

                  <span
                    title={formatUtcTimestamp(ch.lastDeliveredAt)}
                    className="font-mono-tabular text-[11px] text-[#62666D]"
                  >
                    Last sent {formatRelativeTime(ch.lastDeliveredAt, nowEpoch)}
                  </span>

                  <button
                    type="button"
                    onClick={() => triggerTestNotification(ch.key)}
                    className="inline-flex h-7 items-center gap-1.5 rounded-[4px] border border-white/[0.08] bg-[#141518] px-2.5 text-[11.5px] font-medium text-[#EDEDEF] hover:border-white/[0.16]"
                  >
                    <Send className="h-3 w-3" />
                    <span>Test</span>
                  </button>
                </div>
              </div>
            ))}
          </div>

          {/* Durable Outbox Log */}
          <div className="rounded-[6px] border border-white/[0.06] bg-[#0F1012]">
            <div className="flex items-center justify-between border-b border-white/[0.06] px-4 py-2 text-[11.5px]">
              <span className="font-medium text-[#8A8F98]">
                Recent{' '}
                <code className="font-mono-tabular text-[#EDEDEF]">
                  notification_outbox
                </code>{' '}
                deliveries (at-least-once idempotent keys)
              </span>
              <span className="font-mono-tabular text-[11px] text-[#62666D]">
                {outbox.length} entries
              </span>
            </div>
            <div className="divide-y divide-white/[0.06]">
              {outbox.slice(0, 5).map((entry) => (
                <div
                  key={entry.id}
                  className="flex items-center justify-between px-4 py-2 font-mono-tabular text-[11.5px]"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="rounded bg-[#10B981]/10 px-1.5 py-0.2 text-[10.5px] text-[#10B981]">
                      {entry.state}
                    </span>
                    <span className="text-[#EDEDEF]">{entry.transition}</span>
                    <span className="truncate text-[#8A8F98]">
                      {entry.idempotencyKey}
                    </span>
                  </div>
                  <div className="flex items-center gap-3 text-[#62666D]">
                    <span>attempt #{entry.attempts}</span>
                    <span>{formatRelativeTime(entry.createdAt, nowEpoch)}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Section 3: Configuration Ownership & Full YAML Export */}
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-[13px] font-medium text-[#EDEDEF]">
              <FileCode className="h-4 w-4 text-[#8A8F98]" />
              <h2>Declarative Configuration Ownership (koru.yml)</h2>
            </div>
            <div className="flex items-center gap-2 font-mono-tabular text-[11.5px] text-[#8A8F98]">
              <span>{yamlOwnedCount} yaml-owned</span>
              <span>·</span>
              <span>{uiOwnedCount} ui-owned</span>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
            <div className="lg:col-span-2 rounded-[6px] border border-white/[0.06] bg-[#0F1012] p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[12px] font-medium text-[#EDEDEF]">
                  Exported instance{' '}
                  <code className="font-mono-tabular">koru.yml</code>
                </span>
                <CopyButton value={fullYaml} label="Copy full koru.yml" />
              </div>
              <pre className="max-h-[300px] overflow-auto rounded-[4px] border border-white/[0.06] bg-[#08090A] p-3 font-mono-tabular text-[11px] leading-relaxed text-[#EDEDEF]">
                {fullYaml}
              </pre>
            </div>

            <div className="rounded-[6px] border border-white/[0.06] bg-[#0F1012] p-4 space-y-3">
              <div className="flex items-center gap-2 text-[12px] font-medium text-[#EDEDEF]">
                <Server className="h-3.5 w-3.5 text-[#8A8F98]" />
                <span>Headless &amp; Server Modes</span>
              </div>

              <div className="space-y-2 text-[11.5px]">
                <div className="rounded-[4px] border border-white/[0.06] bg-[#08090A] p-2.5 space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-[#EDEDEF]">
                      Validate configuration
                    </span>
                    <CopyButton
                      value="koru validate --config koru.yml"
                      label="Copy"
                    />
                  </div>
                  <code className="block font-mono-tabular text-[11px] text-[#8A8F98]">
                    koru validate --config koru.yml
                  </code>
                </div>

                <div className="rounded-[4px] border border-white/[0.06] bg-[#08090A] p-2.5 space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-[#EDEDEF]">
                      Headless daemon (no HTTP)
                    </span>
                    <CopyButton
                      value="koru run --config koru.yml --data-dir ./data"
                      label="Copy"
                    />
                  </div>
                  <code className="block font-mono-tabular text-[11px] text-[#8A8F98]">
                    koru run --config koru.yml --data-dir ./data
                  </code>
                </div>

                <div className="rounded-[4px] border border-white/[0.06] bg-[#08090A] p-2.5 space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-[#EDEDEF]">
                      Full server + web UI
                    </span>
                    <CopyButton
                      value="koru serve --config koru.yml"
                      label="Copy"
                    />
                  </div>
                  <code className="block font-mono-tabular text-[11px] text-[#8A8F98]">
                    koru serve --config koru.yml
                  </code>
                </div>
              </div>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
