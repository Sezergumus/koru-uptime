// Renders monitor and process state in the Prometheus text exposition format.
import type { KoruDatabase } from '../core/db.ts';
import type { StoredMonitor } from '../shared/storageTypes.ts';

export const METRICS_CONTENT_TYPE = 'text/plain; version=0.0.4; charset=utf-8';

function escapeLabel(value: string): string {
  return value
    .replaceAll('\\', '\\\\')
    .replaceAll('\n', '\\n')
    .replaceAll('"', '\\"');
}

// Targets are left out on purpose: metrics often reach wider audiences than Koru itself.
function monitorLabels(monitor: StoredMonitor): string {
  return Object.entries({
    key: monitor.key,
    name: monitor.name,
    project: monitor.project,
    type: monitor.config.type,
  })
    .map(([label, value]) => `${label}="${escapeLabel(value)}"`)
    .join(',');
}

export function renderMetrics(
  storage: KoruDatabase,
  version: string,
  rssBytes = process.memoryUsage.rss(),
): string {
  const up: string[] = [];
  const degraded: string[] = [];
  const active: string[] = [];
  const latency: string[] = [];
  const lastCheck: string[] = [];
  const certificate: string[] = [];

  for (let afterKey = ''; ; ) {
    const page = storage.listMonitors({
      includeArchived: false,
      afterKey,
      limit: 1000,
    });
    for (const monitor of page) {
      const labels = monitorLabels(monitor);
      const isActive = monitor.mode === 'ACTIVE';
      active.push(`koru_monitor_active{${labels}} ${isActive ? 1 : 0}`);
      const health = storage.getState(monitor.key)?.health ?? 'UNKNOWN';
      // Paused or unconfirmed monitors have no sample, so they never look like an outage.
      if (isActive && health !== 'UNKNOWN') {
        up.push(`koru_monitor_up{${labels}} ${health === 'DOWN' ? 0 : 1}`);
        degraded.push(
          `koru_monitor_degraded{${labels}} ${health === 'DEGRADED' ? 1 : 0}`,
        );
      }
      const check = storage.listChecks(monitor.key, { limit: 1 })[0]?.result;
      if (check) {
        latency.push(
          `koru_monitor_latency_seconds{${labels}} ${check.latencyMs / 1000}`,
        );
        lastCheck.push(
          `koru_monitor_last_check_timestamp_seconds{${labels}} ${check.checkedAt}`,
        );
        if (check.daysRemaining !== undefined) {
          certificate.push(
            `koru_monitor_certificate_expiry_days{${labels}} ${check.daysRemaining}`,
          );
        }
      }
    }
    const last = page.at(-1);
    if (!last || page.length < 1000) break;
    afterKey = last.key;
  }

  const families: readonly (readonly [string, string, readonly string[]])[] = [
    [
      'koru_build_info',
      'Running Koru version.',
      [`koru_build_info{version="${escapeLabel(version)}"} 1`],
    ],
    [
      'process_resident_memory_bytes',
      'Resident memory size in bytes.',
      [`process_resident_memory_bytes ${rssBytes}`],
    ],
    ['koru_monitor_active', '1 unless paused or in maintenance.', active],
    ['koru_monitor_up', '1 when confirmed up or degraded, 0 when down.', up],
    ['koru_monitor_degraded', '1 when confirmed degraded.', degraded],
    ['koru_monitor_latency_seconds', 'Latency of the latest check.', latency],
    [
      'koru_monitor_last_check_timestamp_seconds',
      'Unix time of the latest check.',
      lastCheck,
    ],
    [
      'koru_monitor_certificate_expiry_days',
      'Days until the TLS certificate expires.',
      certificate,
    ],
  ];
  return `${families
    .filter(([, , samples]) => samples.length > 0)
    .map(([name, help, samples]) =>
      [`# HELP ${name} ${help}`, `# TYPE ${name} gauge`, ...samples].join('\n'),
    )
    .join('\n')}\n`;
}
