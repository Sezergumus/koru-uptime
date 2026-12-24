// Builds the sample workspace shown on the landing page: 24 monitors with 90 days of history.
import type { KoruCell, KoruRow } from '../src/client/koru-history.ts';
import { KORU_DAYS } from '../src/client/koru-history.ts';

export const DEMO_MONITOR = 'Checkout API';

const NAMES = [
  'Public gateway',
  'GraphQL router',
  'Auth service',
  'Session store',
  'Search',
  'Webhooks',
  'Billing',
  'Invoices',
  'Ledger cron',
  'Nightly backup',
  'Image CDN',
  DEMO_MONITOR,
  'Storefront',
  'Admin',
  'Docs',
  'Edge certificate',
  'API certificate',
  'Public DNS',
  'Mail relay',
  'Postgres primary',
  'Postgres replica',
  'Queue',
  'Analytics',
  'Support inbox',
] as const;

// Each entry: monitor, days before today, length in days, state.
const EVENTS: readonly (readonly [string, number, number, KoruCell])[] = [
  ['Postgres replica', 71, 2, 'DEGRADED'],
  ['Postgres primary', 64, 1, 'DOWN'],
  ['Storefront', 64, 1, 'DOWN'],
  ['Webhooks', 52, 1, 'DOWN'],
  ['Edge certificate', 41, 4, 'DEGRADED'],
  ['Search', 33, 1, 'DOWN'],
  ['GraphQL router', 24, 2, 'DEGRADED'],
  ['Mail relay', 17, 1, 'DOWN'],
  ['Nightly backup', 9, 1, 'DOWN'],
  ['Image CDN', 4, 1, 'DEGRADED'],
];

export function buildSampleRows(checkedAt: number): KoruRow[] {
  return NAMES.map((name) => {
    const cells: KoruCell[] = Array.from({ length: KORU_DAYS }, () => 'UP');
    for (const [monitor, daysAgo, length, state] of EVENTS) {
      if (monitor === name) {
        cells.fill(
          state,
          KORU_DAYS - 1 - daysAgo,
          KORU_DAYS - 1 - daysAgo + length,
        );
      }
    }
    return { key: name, name, checkedAt, cells };
  });
}
