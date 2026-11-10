// Renders a clean Settings view for storage status, notification channels, sound alerts, and koru.yml export.
import { Volume2, VolumeX } from 'lucide-react';
import { useMemo } from 'react';
import { CopyButton } from './copy-button.tsx';
import { formatRelativeTime, toFullKoruYaml } from './formatters.ts';
import { useMonitorStore } from './monitor-store.tsx';
import { playOutageChime, playRecoveryChime } from './sound-alerts.ts';
import { StatusDot } from './status-dot.tsx';

export function SettingsPage() {
  const {
    monitors,
    channels,
    telemetry,
    nowEpoch,
    soundAlertsEnabled,
    setSoundAlertsEnabled,
    triggerTestNotification,
  } = useMonitorStore();

  const fullYaml = useMemo(
    () => toFullKoruYaml(monitors, telemetry.retention),
    [monitors, telemetry.retention],
  );

  return (
    <div className="flex-1 overflow-y-auto px-8 py-6">
      <div className="mx-auto max-w-4xl space-y-8">
        {/* Heading */}
        <div className="border-b border-white/[0.06] pb-4">
          <h1 className="text-[18px] font-semibold tracking-tight text-[#EDEDEF]">
            Settings
          </h1>
          <p className="mt-1 text-[13.5px] text-[#8A8F98]">
            Engine runtime, notification channels, and declarative YAML
            configuration.
          </p>
        </div>

        {/* Engine & Storage Summary */}
        <section className="space-y-3">
          <h2 className="text-[14px] font-medium text-[#EDEDEF]">
            Engine &amp; Retention
          </h2>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="rounded-[6px] border border-white/[0.06] bg-[#0F1012] p-4">
              <div className="text-[12.5px] text-[#8A8F98]">Memory usage</div>
              <div className="mt-1 font-mono-tabular text-[18px] font-semibold text-[#EDEDEF]">
                {telemetry.rssMb.toFixed(1)} MB
              </div>
              <div className="mt-1 text-[12px] text-[#62666D]">
                SQLite {telemetry.journalMode} · schema v
                {telemetry.schemaVersion}
              </div>
            </div>

            <div className="rounded-[6px] border border-white/[0.06] bg-[#0F1012] p-4">
              <div className="text-[12.5px] text-[#8A8F98]">Data retention</div>
              <div className="mt-1 font-mono-tabular text-[18px] font-semibold text-[#EDEDEF]">
                {telemetry.retention.rawHours}h /{' '}
                {telemetry.retention.hourlyDays}d /{' '}
                {telemetry.retention.dailyDays}d
              </div>
              <div className="mt-1 text-[12px] text-[#62666D]">
                Raw checks · Hourly · Daily roll-ups
              </div>
            </div>

            <div className="rounded-[6px] border border-white/[0.06] bg-[#0F1012] p-4">
              <div className="text-[12.5px] text-[#8A8F98]">
                Scheduler concurrency
              </div>
              <div className="mt-1 font-mono-tabular text-[18px] font-semibold text-[#EDEDEF]">
                {telemetry.schedulerConcurrencyLimit} workers
              </div>
              <div className="mt-1 text-[12px] text-[#62666D]">
                Single wake timer · ±10% jitter
              </div>
            </div>
          </div>
        </section>

        {/* Notification Channels */}
        <section className="space-y-3">
          <h2 className="text-[14px] font-medium text-[#EDEDEF]">
            Notification Channels
          </h2>

          <div className="divide-y divide-white/[0.06] rounded-[6px] border border-white/[0.06] bg-[#0F1012]">
            {channels.map((ch) => (
              <div
                key={ch.id}
                className="flex flex-wrap items-center justify-between gap-4 px-5 py-4"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2.5">
                    <StatusDot state={ch.enabled ? 'UP' : 'PAUSED'} />
                    <span className="text-[14px] font-medium text-[#EDEDEF]">
                      {ch.name}
                    </span>
                    <span className="font-mono-tabular text-[12px] text-[#62666D]">
                      {ch.type}
                    </span>
                  </div>
                  <div className="font-mono-tabular text-[12.5px] text-[#8A8F98]">
                    {ch.endpointOrRecipient}
                  </div>
                </div>

                <div className="flex items-center gap-4">
                  <span className="font-mono-tabular text-[12.5px] text-[#62666D]">
                    Last sent {formatRelativeTime(ch.lastDeliveredAt, nowEpoch)}
                  </span>
                  <button
                    type="button"
                    onClick={() => triggerTestNotification(ch.key)}
                    className="h-8 rounded-[5px] border border-white/[0.08] bg-[#141518] px-3 text-[13px] font-medium text-[#EDEDEF] hover:border-white/[0.16]"
                  >
                    Send test
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Audible NOC Chimes */}
        <section className="space-y-3">
          <h2 className="text-[14px] font-medium text-[#EDEDEF]">
            Audible Alerts &amp; NOC Chimes
          </h2>

          <div className="rounded-[6px] border border-white/[0.06] bg-[#0F1012] p-4 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                {soundAlertsEnabled ? (
                  <Volume2 className="h-4 w-4 text-emerald-400" />
                ) : (
                  <VolumeX className="h-4 w-4 text-[#8A8F98]" />
                )}
                <span className="text-[14px] font-medium text-[#EDEDEF]">
                  Acoustic transition alerts
                </span>
              </div>
              <p className="text-[12.5px] text-[#8A8F98]">
                Plays a clean Web Audio harmonic chime when an endpoint confirms
                DOWN or recovers to UP.
              </p>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => playOutageChime()}
                className="h-8 rounded-[5px] border border-white/[0.08] bg-[#141518] px-2.5 text-[12px] text-[#8A8F98] hover:text-[#EDEDEF]"
              >
                Test Outage
              </button>
              <button
                type="button"
                onClick={() => playRecoveryChime()}
                className="h-8 rounded-[5px] border border-white/[0.08] bg-[#141518] px-2.5 text-[12px] text-[#8A8F98] hover:text-[#EDEDEF]"
              >
                Test Recovery
              </button>
              <button
                type="button"
                onClick={() => setSoundAlertsEnabled(!soundAlertsEnabled)}
                className={`h-8 rounded-[5px] border px-3 text-[12.5px] font-medium transition-colors ${
                  soundAlertsEnabled
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400'
                    : 'border-white/[0.08] bg-[#141518] text-[#8A8F98] hover:text-[#EDEDEF]'
                }`}
              >
                {soundAlertsEnabled ? 'Enabled' : 'Muted'}
              </button>
            </div>
          </div>
        </section>

        {/* Export koru.yml */}
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-[14px] font-medium text-[#EDEDEF]">
                Configuration (koru.yml)
              </h2>
              <p className="text-[12.5px] text-[#8A8F98]">
                Declarative configuration for{' '}
                <code className="font-mono-tabular text-[#EDEDEF]">
                  koru validate
                </code>{' '}
                and{' '}
                <code className="font-mono-tabular text-[#EDEDEF]">
                  koru run
                </code>
                .
              </p>
            </div>
            <CopyButton value={fullYaml} label="Copy koru.yml" />
          </div>

          <pre className="max-h-[340px] overflow-auto rounded-[6px] border border-white/[0.06] bg-[#0F1012] p-4 font-mono-tabular text-[12.5px] leading-relaxed text-[#8A8F98]">
            {fullYaml}
          </pre>
        </section>
      </div>
    </div>
  );
}
