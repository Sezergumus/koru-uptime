// Renders the embeddable SVG status badge for monitors published on the status page.
import type { KoruDatabase } from '../core/db.ts';

type BadgeState = 'up' | 'degraded' | 'down' | 'maintenance' | 'unknown';

const BADGE_COLORS: Record<BadgeState, string> = {
  up: '#0e8a62',
  degraded: '#a86400',
  down: '#d03535',
  maintenance: '#5457d6',
  unknown: '#5f646c',
};

function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export function renderBadgeSvg(
  name: string,
  state: BadgeState,
  uptimePct: number | null,
): string {
  const chars = [...name];
  const label = chars.length > 40 ? `${chars.slice(0, 39).join('')}…` : name;
  const value =
    uptimePct === null ? state : `${state} ${uptimePct.toFixed(2)}%`;
  // textLength pins the drawn width, so an estimate is safe across fonts.
  const labelText = Math.round([...label].length * 6.4);
  const valueText = Math.round(value.length * 6.4);
  const labelWidth = labelText + 16;
  const valueWidth = valueText + 16;
  const width = labelWidth + valueWidth;
  const title = escapeXml(`${label}: ${value}`);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="20" role="img" aria-label="${title}"><title>${title}</title><clipPath id="r"><rect width="${width}" height="20" rx="4"/></clipPath><g clip-path="url(#r)"><path fill="#24262b" d="M0 0h${labelWidth}v20H0z"/><path fill="${BADGE_COLORS[state]}" d="M${labelWidth} 0h${valueWidth}v20H${labelWidth}z"/></g><g fill="#fff" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" font-size="11"><text x="8" y="14" textLength="${labelText}" lengthAdjust="spacingAndGlyphs">${escapeXml(label)}</text><text x="${labelWidth + 8}" y="14" textLength="${valueText}" lengthAdjust="spacingAndGlyphs">${value}</text></g></svg>`;
}

// Unknown and unpublished monitors both return undefined, so callers cannot tell them apart.
export function buildMonitorBadge(
  storage: KoruDatabase,
  key: string,
): string | undefined {
  const monitor = storage.getMonitor(key);
  if (!monitor?.publishedOnStatusPage || monitor.mode === 'ARCHIVED') {
    return undefined;
  }
  const health = storage.getState(key)?.health ?? 'UNKNOWN';
  const state =
    monitor.mode === 'MAINTENANCE'
      ? 'maintenance'
      : monitor.mode === 'PAUSED'
        ? 'unknown'
        : (health.toLowerCase() as BadgeState);
  let up = 0;
  let observed = 0;
  for (const { seconds } of storage.listRollups(key, 'daily', { limit: 90 })) {
    up += seconds.UP;
    observed += seconds.UP + seconds.DEGRADED + seconds.DOWN;
  }
  return renderBadgeSvg(
    monitor.name,
    state,
    observed > 0 ? (up / observed) * 100 : null,
  );
}
