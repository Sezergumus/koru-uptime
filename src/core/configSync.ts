// Applies a validated YAML configuration (channels, monitors, secrets) to storage atomically.
import type { MonitorInput, StoredMonitor } from '../shared/storageTypes.ts';
import { type KoruConfig, resolveConfigSecrets } from './config.ts';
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

type StorageForFullSync = StorageForSync &
  Pick<
    KoruDatabase,
    | 'listChannels'
    | 'upsertChannel'
    | 'deleteChannel'
    | 'setSecret'
    | 'deleteSecret'
    | 'deleteSecretsForOwner'
    | 'ensureHeartbeatToken'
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
    existing.intervalSeconds !== (input.intervalSeconds ?? 60) ||
    existing.failureThreshold !== (input.failureThreshold ?? 3) ||
    existing.recoveryThreshold !== (input.recoveryThreshold ?? 2) ||
    existing.project !== (input.project ?? 'Default') ||
    existing.group !== (input.group ?? 'General') ||
    existing.publishedOnStatusPage !== (input.publishedOnStatusPage ?? false) ||
    JSON.stringify(existing.channels) !== JSON.stringify(input.channels ?? [])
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

export function syncYamlConfiguration(
  storage: StorageForFullSync,
  config: KoruConfig,
  options: {
    readonly env?: NodeJS.ProcessEnv | undefined;
    readonly secretKey?: string | undefined;
  } = {},
): {
  readonly summary: SyncSummary;
  readonly secretKey: Buffer | undefined;
  readonly heartbeatTokens: Readonly<Record<string, string>>;
} {
  const resolved = resolveConfigSecrets(
    config,
    options.env,
    options.secretKey ?? options.env?.KORU_SECRET_KEY,
  );
  const heartbeatTokens: Record<string, string> = {};
  const summary = storage.atomically(() => {
    const existingChannels = new Map(
      storage.listChannels().map((ch) => [ch.key, ch]),
    );
    const wantedChannels = new Set<string>();
    for (const channel of config.channels) {
      wantedChannels.add(channel.key);
      const current = existingChannels.get(channel.key);
      if (current && current.source !== 'yaml') {
        throw new StorageError(
          'SOURCE_CONFLICT',
          `Channel key ${channel.key} belongs to a UI-created channel. Rename the YAML channel or remove the UI channel.`,
        );
      }
      storage.upsertChannel(channel);
      const chSecrets = resolved.channels[channel.key];
      const secretKey = resolved.secretKey;
      if (secretKey && chSecrets) {
        const syncSecret = (field: string, value: string | undefined) => {
          if (value !== undefined) {
            storage.setSecret('channel', channel.key, field, value, secretKey);
          } else {
            storage.deleteSecret('channel', channel.key, field);
          }
        };
        syncSecret('url', chSecrets.url);
        syncSecret('secret', chSecrets.secret);
        syncSecret('username', chSecrets.username);
        syncSecret('password', chSecrets.password);
        syncSecret('bot_token', chSecrets.botToken);
        syncSecret(
          'headers',
          chSecrets.headers ? JSON.stringify(chSecrets.headers) : undefined,
        );
      } else {
        storage.deleteSecretsForOwner('channel', channel.key);
      }
    }

    const syncSummary = syncYamlMonitors(storage, config.monitors);

    for (const channel of existingChannels.values()) {
      if (channel.source === 'yaml' && !wantedChannels.has(channel.key)) {
        storage.deleteChannel(channel.key);
      }
    }

    for (const monitor of config.monitors) {
      if (monitor.config.type === 'HEARTBEAT') {
        const issued = storage.ensureHeartbeatToken(monitor.key);
        if (issued) {
          heartbeatTokens[monitor.key] = issued.token;
        }
      }
      const monSecrets = resolved.monitors[monitor.key];
      if (resolved.secretKey && monSecrets) {
        if (monSecrets.url !== undefined) {
          storage.setSecret(
            'monitor',
            monitor.key,
            'url',
            monSecrets.url,
            resolved.secretKey,
          );
        } else {
          storage.deleteSecret('monitor', monitor.key, 'url');
        }
        if (monSecrets.headers !== undefined) {
          storage.setSecret(
            'monitor',
            monitor.key,
            'headers',
            JSON.stringify(monSecrets.headers),
            resolved.secretKey,
          );
        } else {
          storage.deleteSecret('monitor', monitor.key, 'headers');
        }
      } else {
        storage.deleteSecretsForOwner('monitor', monitor.key);
      }
    }

    return syncSummary;
  });

  return { summary, secretKey: resolved.secretKey, heartbeatTokens };
}
