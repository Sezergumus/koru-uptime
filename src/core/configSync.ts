// Applies a validated YAML monitor set to storage as one idempotent, all-or-nothing diff.
import type { MonitorInput, StoredMonitor } from '../shared/storageTypes.ts';
import type { KoruDatabase } from './db.ts';
import { StorageError } from './storageError.ts';

export type SyncSummary = {
  readonly created: readonly string[];
  readonly updated: readonly string[];
  readonly reactivated: readonly string[];
  readonly archived: readonly string[];
  readonly unchanged: number;
};

type StorageForSync = Pick<
  KoruDatabase,
  | 'atomically'
  | 'listMonitors'
  | 'createMonitor'
  | 'updateMonitor'
  | 'setMonitorMode'
>;

function allMonitors(storage: StorageForSync): StoredMonitor[] {
  const monitors: StoredMonitor[] = [];
  for (let afterKey = ''; ; ) {
    const page = storage.listMonitors({
      includeArchived: true,
      afterKey,
      limit: 1000,
    });
    monitors.push(...page);
    const last = page.at(-1);
    if (!last || page.length < 1000) return monitors;
    afterKey = last.key;
  }
}

function differs(existing: StoredMonitor, input: MonitorInput): boolean {
  return (
    existing.name !== input.name ||
    JSON.stringify(existing.config) !== JSON.stringify(input.config) ||
    existing.intervalSeconds !== input.intervalSeconds ||
    existing.failureThreshold !== input.failureThreshold ||
    existing.recoveryThreshold !== input.recoveryThreshold
  );
}

/**
 * Callers must pass inputs already normalized by parseConfig. Any failure rolls the
 * whole sync back, so the previous configuration stays active.
 */
export function syncYamlMonitors(
  storage: StorageForSync,
  desired: readonly MonitorInput[],
): SyncSummary {
  return storage.atomically(() => {
    const existing = new Map(
      allMonitors(storage).map((monitor) => [monitor.key, monitor]),
    );
    const created: string[] = [];
    const updated: string[] = [];
    const reactivated: string[] = [];
    const archived: string[] = [];
    let unchanged = 0;
    const wanted = new Set<string>();
    for (const input of desired) {
      wanted.add(input.key);
      const current = existing.get(input.key);
      if (!current) {
        storage.createMonitor({ ...input, source: 'yaml' });
        created.push(input.key);
        continue;
      }
      if (current.source !== 'yaml') {
        throw new StorageError(
          'SOURCE_CONFLICT',
          `Monitor key ${input.key} belongs to a UI-created monitor. Rename the YAML monitor or remove the UI monitor.`,
        );
      }
      const changed = differs(current, input);
      if (changed) {
        const { key: _key, source: _source, ...settings } = input;
        storage.updateMonitor(input.key, settings);
      }
      // YAML owns the mode of its monitors, so any inactive mode returns to ACTIVE with UNKNOWN health.
      if (current.mode !== 'ACTIVE') {
        storage.setMonitorMode(input.key, 'ACTIVE');
        (current.mode === 'ARCHIVED' ? reactivated : updated).push(input.key);
      } else if (changed) {
        updated.push(input.key);
      } else {
        unchanged++;
      }
    }
    for (const monitor of existing.values()) {
      if (
        monitor.source === 'yaml' &&
        monitor.mode !== 'ARCHIVED' &&
        !wanted.has(monitor.key)
      ) {
        storage.setMonitorMode(monitor.key, 'ARCHIVED');
        archived.push(monitor.key);
      }
    }
    return { created, updated, reactivated, archived, unchanged };
  });
}
