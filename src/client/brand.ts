// Defines Koru brand identity constants, geometric mark paths, and live favicon SVG generation.
export type VisualState =
  | 'UP'
  | 'DEGRADED'
  | 'DOWN'
  | 'MAINTENANCE'
  | 'PAUSED'
  | 'UNKNOWN';

export const KORU_BRAND = {
  name: 'Koru',
  tagline: 'Quiet until something breaks.',
  spiralPath:
    'M 4.8 25 Q 5.5 20.5 5.5 16 A 10.5 10.5 0 1 1 16 26.5 A 6 6 0 1 1 20.24 16.26',
  dotCenter: { cx: 16, cy: 20.5, r: 2.4 },
} as const;

const STATE_HEX_MAP: Record<VisualState, string> = {
  UP: '#10B981',
  DEGRADED: '#F59E0B',
  DOWN: '#EF4444',
  MAINTENANCE: '#6366F1',
  PAUSED: '#62666D',
  UNKNOWN: '#62666D',
};

export function resolveStateHex(state: VisualState): string {
  return STATE_HEX_MAP[state];
}

export function buildKoruFaviconSvg(state: VisualState): string {
  const dotHex = resolveStateHex(state);
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" fill="none">',
    '<rect x="1" y="1" width="30" height="30" rx="8" fill="#0F1012" stroke="#FFFFFF" stroke-opacity="0.14" stroke-width="1" />',
    '<g transform="translate(16, 16) scale(0.75) translate(-15.7, -16)">',
    `<path d="${KORU_BRAND.spiralPath}" stroke="#EDEDEF" stroke-width="2.65" stroke-linecap="round" />`,
    `<circle cx="${KORU_BRAND.dotCenter.cx}" cy="${KORU_BRAND.dotCenter.cy}" r="2.6" fill="${dotHex}" />`,
    '</g>',
    '</svg>',
  ].join('');
}

export function buildKoruFaviconDataUri(state: VisualState): string {
  return `data:image/svg+xml,${encodeURIComponent(buildKoruFaviconSvg(state))}`;
}
