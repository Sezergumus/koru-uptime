// Manages client monitor state, live koru serve API/SSE hydration, and standalone preview mode.
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import {
  ApiError,
  createChannelApi,
  createMonitorApi,
  deleteChannelApi,
  fetchSession,
  fetchWorkspaceApi,
  loginApi,
  logoutApi,
  runMonitorCheckApi,
  setMonitorModeApi,
  setMonitorPublishedApi,
  triggerTestChannelApi,
  updateMonitorApi,
} from './api.ts';
import {
  createStressMonitors,
  INITIAL_CHANNELS,
  INITIAL_ENGINE_TELEMETRY,
  INITIAL_INCIDENTS,
  INITIAL_MONITORS,
  INITIAL_OUTBOX,
  MOCK_NOW_EPOCH,
} from './mock-data.ts';
import type {
  ClientCheckSample,
  ClientIncident,
  ClientMonitor,
  ClientMonitorConfig,
  DatasetPreset,
  EngineTelemetry,
  NotificationChannel,
  OutboxEntry,
} from './types.ts';

export type BackendMode = 'checking' | 'live' | 'preview';

export type AuthState = {
  readonly authenticated: boolean;
  readonly setupRequired: boolean;
  readonly username?: string;
};

export type MonitorFormDraft = {
  readonly key: string;
  readonly name: string;
  readonly project: string;
  readonly group: string;
  readonly config: ClientMonitorConfig;
  readonly intervalSeconds: number;
  readonly failureThreshold: number;
  readonly recoveryThreshold: number;
  readonly publishedOnStatusPage: boolean;
  readonly channels?: readonly string[];
};

export type ChannelFormDraft = {
  readonly key: string;
  readonly name: string;
  readonly type: NotificationChannel['type'];
  readonly url?: string;
  readonly secret?: string;
  readonly chatId?: string;
  readonly botToken?: string;
  readonly host?: string;
  readonly port?: number;
  readonly from?: string;
  readonly to?: string;
  readonly username?: string;
  readonly password?: string;
};

export type DensityMode = 'comfortable' | 'compact';

export type ProbeTickerItem = {
  readonly monitorKey: string;
  readonly name: string;
  readonly latencyMs: number;
  readonly status: 'UP' | 'DEGRADED' | 'DOWN';
  readonly timestamp: number;
};

export type ToastItem = {
  readonly id: number;
  readonly kind: 'info' | 'warning' | 'error';
  readonly message: string;
  readonly monitorKey?: string;
};

type MonitorStoreValue = {
  readonly backendMode: BackendMode;
  readonly authState: AuthState;
  readonly login: (
    username: string,
    password: string,
  ) => Promise<{ readonly ok: boolean; readonly error?: string }>;
  readonly logout: () => Promise<void>;
  readonly monitors: readonly ClientMonitor[];
  readonly incidents: readonly ClientIncident[];
  readonly channels: readonly NotificationChannel[];
  readonly outbox: readonly OutboxEntry[];
  readonly telemetry: EngineTelemetry;
  readonly nowEpoch: number;
  readonly datasetPreset: DatasetPreset;
  readonly liveStreamEnabled: boolean;
  readonly connectionLost: boolean;
  readonly demoMode: boolean;
  readonly densityMode: DensityMode;
  readonly lastProbeTicker: ProbeTickerItem | null;
  readonly selectedProjectFilter: string | null;
  readonly defaultProjectForNew: string | null;
  readonly selectedMonitorKey: string | null;
  readonly selectedMonitor: ClientMonitor | null;
  readonly selectedMonitorKeys: ReadonlySet<string>;
  readonly isCommandPaletteOpen: boolean;
  readonly isShortcutsOpen: boolean;
  readonly isNewMonitorOpen: boolean;
  readonly editingMonitor: ClientMonitor | null;
  readonly flashedKeys: ReadonlySet<string>;
  readonly toasts: readonly ToastItem[];
  readonly setDensityMode: (mode: DensityMode) => void;
  readonly toggleSelectMonitorKey: (key: string) => void;
  readonly addMonitorKeysToSelection: (keys: readonly string[]) => void;
  readonly selectAllMonitorKeys: (keys: readonly string[]) => void;
  readonly clearMonitorSelection: () => void;
  readonly setSelectedProjectFilter: (project: string | null) => void;
  readonly setSelectedMonitorKey: (key: string | null) => void;
  readonly setCommandPaletteOpen: (open: boolean) => void;
  readonly setShortcutsOpen: (open: boolean) => void;
  readonly openNewMonitorForm: (defaultProject?: string | unknown) => void;
  readonly openEditMonitorForm: (key: string) => void;
  readonly closeMonitorForm: () => void;
  readonly setDatasetPreset: (preset: DatasetPreset) => void;
  readonly simulateRecovery: () => void;
  readonly simulateOutage: () => void;
  readonly setLiveStreamEnabled: (enabled: boolean) => void;
  readonly setDemoMode: (enabled: boolean) => void;
  readonly pushToast: (
    kind: ToastItem['kind'],
    message: string,
    monitorKey?: string,
  ) => void;
  readonly dismissToast: (id: number) => void;
  readonly runCheckNow: (key: string) => void;
  readonly runBatchChecks: (keys: readonly string[]) => void;
  readonly toggleBatchPause: (keys: readonly string[], pause: boolean) => void;
  readonly togglePauseMonitor: (key: string) => void;
  readonly toggleMaintenanceMonitor: (key: string) => void;
  readonly togglePublishMonitor: (key: string) => void;
  readonly simulateOutageTransition: (key: string) => void;
  readonly saveMonitor: (
    draft: MonitorFormDraft,
    existingKey?: string,
  ) =>
    | { readonly ok: boolean; readonly error?: string }
    | Promise<{ readonly ok: boolean; readonly error?: string }>;
  readonly archiveMonitor: (key: string) => void;
  readonly triggerTestNotification: (channelKey: string) => void;
  readonly createChannel: (
    draft: ChannelFormDraft,
  ) => Promise<{ readonly ok: boolean; readonly error?: string }>;
  readonly deleteChannel: (channelKey: string) => void;
};

const MonitorStoreContext = createContext<MonitorStoreValue | null>(null);

const CONNECTION_GRACE_MS = 5000;
const STREAM_RETRY_MS = 10_000;

export function MonitorStoreProvider(props: { readonly children: ReactNode }) {
  const [backendMode, setBackendMode] = useState<BackendMode>('checking');
  const [authState, setAuthState] = useState<AuthState>({
    authenticated: false,
    setupRequired: false,
  });
  const [monitors, setMonitors] =
    useState<readonly ClientMonitor[]>(INITIAL_MONITORS);
  const [incidents, setIncidents] =
    useState<readonly ClientIncident[]>(INITIAL_INCIDENTS);
  const [channels, setChannels] =
    useState<readonly NotificationChannel[]>(INITIAL_CHANNELS);
  const [outbox, setOutbox] = useState<readonly OutboxEntry[]>(INITIAL_OUTBOX);
  const [telemetry, setTelemetry] = useState<EngineTelemetry>(
    INITIAL_ENGINE_TELEMETRY,
  );
  const [nowEpoch, setNowEpoch] = useState<number>(MOCK_NOW_EPOCH);
  const [datasetPreset, setDatasetPresetState] =
    useState<DatasetPreset>('default');
  const [liveStreamEnabled, setLiveStreamEnabled] = useState<boolean>(true);
  const [connectionLost, setConnectionLost] = useState(false);
  const [streamAttempt, setStreamAttempt] = useState(0);
  const [demoMode, setDemoMode] = useState<boolean>(false);
  const [densityMode, setDensityMode] = useState<DensityMode>('comfortable');
  const [lastProbeTicker, setLastProbeTicker] =
    useState<ProbeTickerItem | null>(null);
  const [selectedProjectFilter, setSelectedProjectFilter] = useState<
    string | null
  >(null);
  const [defaultProjectForNew, setDefaultProjectForNew] = useState<
    string | null
  >(null);
  const [selectedMonitorKey, setSelectedMonitorKey] = useState<string | null>(
    null,
  );
  const [selectedMonitorKeys, setSelectedMonitorKeys] = useState<
    ReadonlySet<string>
  >(() => new Set());
  const [isCommandPaletteOpen, setCommandPaletteOpen] =
    useState<boolean>(false);
  const [isShortcutsOpen, setShortcutsOpen] = useState<boolean>(false);
  const [isNewMonitorOpen, setIsNewMonitorOpen] = useState<boolean>(false);
  const [editingMonitorKey, setEditingMonitorKey] = useState<string | null>(
    null,
  );
  const [flashedKeys, setFlashedKeys] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [toasts, setToasts] = useState<readonly ToastItem[]>([]);

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const notify = useCallback(
    (kind: ToastItem['kind'], message: string, monitorKey?: string) => {
      const id = Date.now() + Math.floor(Math.random() * 1000);
      const item: ToastItem = {
        id,
        kind,
        message,
        ...(monitorKey !== undefined ? { monitorKey } : {}),
      };
      // Lifecycle timers are owned by ToastViewport so hover/tab-hidden pauses work accurately.
      setToasts((prev) => [...prev.slice(-3), item]);
    },
    [],
  );

  const flashMonitorRow = useCallback((key: string) => {
    setFlashedKeys((prev) => {
      const next = new Set(prev);
      next.add(key);
      return next;
    });
    window.setTimeout(() => {
      setFlashedKeys((prev) => {
        if (!prev.has(key)) {
          return prev;
        }
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
    }, 700);
  }, []);

  useEffect(() => {
    let active = true;
    void fetchSession().then((session) => {
      if (!active) return;
      if (session.mode === 'preview') {
        setBackendMode('preview');
        return;
      }
      setBackendMode('live');
      setDemoMode(session.demoMode);
      setAuthState({
        authenticated: session.authenticated,
        setupRequired: session.setupRequired,
        ...(session.user ? { username: session.user.username } : {}),
      });
    });
    return () => {
      active = false;
    };
  }, []);

  const hydrateWorkspace = useCallback(async () => {
    const data = await fetchWorkspaceApi();
    setMonitors(data.monitors);
    setIncidents(data.incidents);
    setChannels(data.channels);
    setOutbox(data.outbox);
    setTelemetry(data.telemetry);
    setNowEpoch(data.nowEpoch);
    setDemoMode(data.demoMode);
  }, []);

  useEffect(() => {
    if (backendMode !== 'live' || !authState.authenticated) {
      return;
    }
    let active = true;
    void hydrateWorkspace().catch((error: unknown) => {
      if (!active) return;
      if (error instanceof ApiError && error.status === 401) {
        setAuthState((prev) => ({ ...prev, authenticated: false }));
      } else if (streamAttempt === 0) {
        notify(
          'error',
          error instanceof Error
            ? error.message
            : 'Unable to load workspace from koru serve.',
        );
      }
    });

    const source = new EventSource('/api/events');
    let lostTimer: number | undefined;
    let retryTimer: number | undefined;
    let missedEvents = false;
    source.addEventListener('error', () => {
      if (!active) return;
      missedEvents = true;
      // A short blip recovers by itself, so only a lasting loss is reported.
      lostTimer ??= window.setTimeout(
        () => setConnectionLost(true),
        CONNECTION_GRACE_MS,
      );
      if (source.readyState === EventSource.CLOSED) {
        retryTimer ??= window.setTimeout(
          () => setStreamAttempt((attempt) => attempt + 1),
          STREAM_RETRY_MS,
        );
      }
    });
    source.addEventListener('ready', () => {
      if (!active) return;
      window.clearTimeout(lostTimer);
      lostTimer = undefined;
      if (!missedEvents) {
        setConnectionLost(false);
        return;
      }
      missedEvents = false;
      void hydrateWorkspace()
        .then(() => {
          if (active) setConnectionLost(false);
        })
        .catch((error: unknown) => {
          if (!active) return;
          if (error instanceof ApiError && error.status === 401) {
            setAuthState((prev) => ({ ...prev, authenticated: false }));
          }
        });
    });
    const upsertMonitor = (updated: ClientMonitor) => {
      setMonitors((prev) => {
        const exists = prev.some((m) => m.key === updated.key);
        if (!exists) return [updated, ...prev];
        return prev.map((m) => (m.key === updated.key ? updated : m));
      });
    };

    source.addEventListener('check', (event) => {
      if (!active) return;
      const payload = JSON.parse((event as MessageEvent<string>).data) as {
        key: string;
        result: {
          checkedAt: number;
          latencyMs: number;
          status: 'UP' | 'DEGRADED' | 'DOWN';
        };
        monitor?: ClientMonitor;
      };
      setNowEpoch(payload.result.checkedAt);
      if (payload.monitor) {
        upsertMonitor(payload.monitor);
        setLastProbeTicker({
          monitorKey: payload.monitor.key,
          name: payload.monitor.name,
          latencyMs: Math.round(payload.result.latencyMs * 10) / 10,
          status: payload.result.status,
          timestamp: Date.now(),
        });
      }
      flashMonitorRow(payload.key);
    });

    source.addEventListener('stateChange', (event) => {
      if (!active) return;
      const payload = JSON.parse((event as MessageEvent<string>).data) as {
        key: string;
        monitor?: ClientMonitor;
      };
      if (payload.monitor) {
        upsertMonitor(payload.monitor);
      }
      flashMonitorRow(payload.key);
    });

    source.addEventListener('monitorUpdated', (event) => {
      if (!active) return;
      const updated = JSON.parse(
        (event as MessageEvent<string>).data,
      ) as ClientMonitor;
      if (updated.mode === 'ARCHIVED') {
        setMonitors((prev) => prev.filter((m) => m.key !== updated.key));
      } else {
        upsertMonitor(updated);
      }
    });

    source.addEventListener('monitorDeleted', (event) => {
      if (!active) return;
      const payload = JSON.parse((event as MessageEvent<string>).data) as {
        key: string;
      };
      setMonitors((prev) => prev.filter((m) => m.key !== payload.key));
    });

    source.addEventListener('channelUpdated', (event) => {
      if (!active) return;
      const updated = JSON.parse(
        (event as MessageEvent<string>).data,
      ) as NotificationChannel;
      setChannels((prev) => {
        const exists = prev.some((c) => c.key === updated.key);
        return exists
          ? prev.map((c) => (c.key === updated.key ? updated : c))
          : [...prev, updated];
      });
    });

    source.addEventListener('channelDeleted', (event) => {
      if (!active) return;
      const payload = JSON.parse((event as MessageEvent<string>).data) as {
        key: string;
      };
      setChannels((prev) => prev.filter((c) => c.key !== payload.key));
    });

    source.addEventListener('incidentOpened', (event) => {
      if (!active) return;
      const payload = JSON.parse((event as MessageEvent<string>).data) as {
        key: string;
        incidents?: readonly ClientIncident[];
      };
      if (payload.incidents) setIncidents(payload.incidents);
      notify('error', `Confirmed outage on "${payload.key}".`, payload.key);
    });

    source.addEventListener('incidentResolved', (event) => {
      if (!active) return;
      const payload = JSON.parse((event as MessageEvent<string>).data) as {
        key: string;
        incidents?: readonly ClientIncident[];
      };
      if (payload.incidents) setIncidents(payload.incidents);
      notify('info', `Recovered "${payload.key}".`, payload.key);
    });

    source.addEventListener('outboxUpdated', (event) => {
      if (!active) return;
      const entry = JSON.parse(
        (event as MessageEvent<string>).data,
      ) as OutboxEntry;
      setOutbox((prev) => {
        const exists = prev.some((e) => e.id === entry.id);
        return exists
          ? prev.map((e) => (e.id === entry.id ? entry : e))
          : [entry, ...prev];
      });
    });

    source.addEventListener('telemetry', (event) => {
      if (!active) return;
      const next = JSON.parse(
        (event as MessageEvent<string>).data,
      ) as EngineTelemetry;
      setTelemetry(next);
      setNowEpoch(Math.floor(Date.now() / 1000));
    });

    return () => {
      active = false;
      window.clearTimeout(lostTimer);
      window.clearTimeout(retryTimer);
      source.close();
    };
  }, [
    authState.authenticated,
    backendMode,
    flashMonitorRow,
    hydrateWorkspace,
    notify,
    streamAttempt,
  ]);

  const login = useCallback(async (username: string, password: string) => {
    try {
      const res = await loginApi(username, password);
      setAuthState({
        authenticated: res.authenticated,
        setupRequired: false,
        username: res.user.username,
      });
      return { ok: true };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : 'Login failed.',
      };
    }
  }, []);

  const logout = useCallback(async () => {
    try {
      await logoutApi();
    } finally {
      setAuthState((prev) => ({
        authenticated: false,
        setupRequired: prev.setupRequired,
      }));
    }
  }, []);

  useEffect(() => {
    if (
      backendMode !== 'preview' ||
      !liveStreamEnabled ||
      monitors.length === 0
    ) {
      return;
    }
    const timer = setInterval(() => {
      const active = monitors.filter(
        (m) => m.mode === 'ACTIVE' && m.health !== 'DOWN',
      );
      if (active.length === 0) {
        return;
      }
      const random = active[Math.floor(Math.random() * active.length)];
      if (!random) {
        return;
      }
      const base = random.latestLatencyMs ?? 24;
      const jitter = (Math.random() - 0.48) * (base * 0.12);
      const latency = Math.max(1, Math.round((base + jitter) * 10) / 10);

      setLastProbeTicker({
        monitorKey: random.key,
        name: random.name,
        latencyMs: latency,
        status: random.health === 'DEGRADED' ? 'DEGRADED' : 'UP',
        timestamp: Date.now(),
      });

      flashMonitorRow(random.key);
    }, 4500);

    return () => clearInterval(timer);
  }, [backendMode, flashMonitorRow, liveStreamEnabled, monitors]);

  // Preview data never changes health by itself, so this makes both transitions visible.
  const simulateRecovery = useCallback(() => {
    if (backendMode !== 'preview') return;
    setMonitors((prev) =>
      prev.map((m) =>
        m.mode === 'ACTIVE' && (m.health === 'DOWN' || m.health === 'DEGRADED')
          ? {
              ...m,
              health: 'UP',
              lastErrorCode: null,
              lastDiagnostic: null,
              lastTransitionAt: nowEpoch,
              failureStreak: 0,
            }
          : m,
      ),
    );
    setIncidents((prev) =>
      prev.map((incident) =>
        incident.resolvedAt === null
          ? {
              ...incident,
              resolvedAt: nowEpoch,
              resolutionReason: 'recovered',
            }
          : incident,
      ),
    );
  }, [backendMode, nowEpoch]);

  const simulateOutage = useCallback(() => {
    if (backendMode !== 'preview') return;
    setMonitors(INITIAL_MONITORS);
    setIncidents(INITIAL_INCIDENTS);
  }, [backendMode]);

  const setDatasetPreset = useCallback(
    (preset: DatasetPreset) => {
      if (backendMode === 'live') {
        notify('info', 'Dataset presets are available only in preview mode.');
        return;
      }
      setDatasetPresetState(preset);
      if (preset === 'default') {
        setMonitors(INITIAL_MONITORS);
        setSelectedMonitorKey(null);
        notify('info', 'Loaded default dataset (18 infrastructure monitors).');
      } else if (preset === 'scale-220') {
        const large = createStressMonitors(220);
        setMonitors(large);
        setSelectedMonitorKey(null);
        notify(
          'info',
          'Loaded 220-monitor scale dataset with 90-day coverage history.',
        );
      } else if (preset === 'empty') {
        setMonitors([]);
        setSelectedMonitorKey(null);
        notify('info', 'Switched to first-run empty workspace preview.');
      } else if (preset === 'loading') {
        setSelectedMonitorKey(null);
        notify('info', 'Previewing skeleton loading layout.');
      }
    },
    [backendMode, notify],
  );

  const toggleSelectMonitorKey = useCallback((key: string) => {
    setSelectedMonitorKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  }, []);

  const addMonitorKeysToSelection = useCallback((keys: readonly string[]) => {
    setSelectedMonitorKeys((prev) => {
      const next = new Set(prev);
      for (const key of keys) {
        next.add(key);
      }
      return next;
    });
  }, []);

  const selectAllMonitorKeys = useCallback((keys: readonly string[]) => {
    setSelectedMonitorKeys(new Set(keys));
  }, []);

  const clearMonitorSelection = useCallback(() => {
    setSelectedMonitorKeys(new Set());
  }, []);

  const runCheckNow = useCallback(
    (key: string) => {
      const target = monitors.find((m) => m.key === key);
      if (!target) {
        return;
      }
      if (backendMode === 'live') {
        void runMonitorCheckApi(key)
          .then(() => {
            flashMonitorRow(key);
            notify(
              'info',
              `Queued immediate check for "${target.key}" (${target.config.type}).`,
            );
          })
          .catch((error: unknown) => {
            notify(
              'error',
              error instanceof Error
                ? error.message
                : 'Unable to trigger check.',
            );
          });
        return;
      }
      const nextTime = nowEpoch + 2;
      setNowEpoch(nextTime);

      setMonitors((prev) =>
        prev.map((m) => {
          if (m.key !== key) {
            return m;
          }
          const base = m.latestLatencyMs ?? 24;
          const delta = ((nextTime % 7) - 3) * (base * 0.06);
          const nextLatency = Math.max(1, Math.round((base + delta) * 10) / 10);
          const checkStatus: ClientCheckSample['status'] =
            m.health === 'DOWN'
              ? 'DOWN'
              : m.health === 'DEGRADED'
                ? 'DEGRADED'
                : 'UP';

          const nextSample: ClientCheckSample = {
            id: Date.now(),
            checkedAt: nextTime,
            latencyMs: nextLatency,
            status: checkStatus,
            ...(m.lastErrorCode !== null ? { errorCode: m.lastErrorCode } : {}),
            ...(m.lastDiagnostic !== null
              ? { diagnostic: m.lastDiagnostic }
              : {}),
            ...(m.statusCode !== undefined ? { statusCode: m.statusCode } : {}),
            ...(m.daysRemaining !== undefined
              ? { daysRemaining: m.daysRemaining }
              : {}),
          };

          const isConfirmingUnknown =
            m.health === 'UNKNOWN' && m.mode === 'ACTIVE';
          const nextRecoveryStreak = isConfirmingUnknown
            ? m.recoveryStreak + 1
            : m.recoveryStreak;
          const promotedToUp =
            isConfirmingUnknown && nextRecoveryStreak >= m.recoveryThreshold;

          return {
            ...m,
            health: promotedToUp ? 'UP' : m.health,
            recoveryStreak: nextRecoveryStreak,
            lastCheckedAt: nextTime,
            lastTransitionAt: promotedToUp ? nextTime : m.lastTransitionAt,
            observedSince:
              promotedToUp && m.observedSince === null
                ? nextTime
                : m.observedSince,
            lastDiagnostic: promotedToUp ? null : m.lastDiagnostic,
            latestLatencyMs: nextLatency,
            recentChecks: [nextSample, ...m.recentChecks.slice(0, 19)],
          };
        }),
      );

      setTelemetry((prev) => ({
        ...prev,
        writeBufferPending: Math.min(
          prev.writeBufferCapacity,
          (prev.writeBufferPending + 1) % 14,
        ),
      }));

      flashMonitorRow(key);
      notify(
        'info',
        `Executed immediate probe for "${target.key}" (${target.config.type}).`,
      );
    },
    [backendMode, flashMonitorRow, monitors, notify, nowEpoch],
  );

  // Subtle periodic SSE simulation that updates a monitor in place without reordering rows.
  useEffect(() => {
    if (
      backendMode !== 'preview' ||
      !liveStreamEnabled ||
      datasetPreset === 'empty' ||
      datasetPreset === 'loading'
    ) {
      return;
    }
    const timer = window.setInterval(() => {
      setNowEpoch((prev) => prev + 3);
      setMonitors((prev) => {
        const active = prev.filter((m) => m.mode === 'ACTIVE');
        if (active.length === 0) {
          return prev;
        }
        const index = Math.floor(Date.now() / 2800) % active.length;
        const chosen = active[index];
        if (!chosen) {
          return prev;
        }
        flashMonitorRow(chosen.key);
        const timestamp =
          MOCK_NOW_EPOCH + Math.floor((Date.now() % 60000) / 1000);
        return prev.map((m) => {
          if (m.key !== chosen.key) {
            return m;
          }
          const base = m.latestLatencyMs ?? 20;
          const drift = (((Date.now() >> 8) % 5) - 2) * (base * 0.04);
          const nextLatency = Math.max(1, Math.round((base + drift) * 10) / 10);
          const sample: ClientCheckSample = {
            id: Date.now(),
            checkedAt: timestamp,
            latencyMs: nextLatency,
            status:
              m.health === 'DOWN'
                ? 'DOWN'
                : m.health === 'DEGRADED'
                  ? 'DEGRADED'
                  : 'UP',
            ...(m.lastErrorCode !== null ? { errorCode: m.lastErrorCode } : {}),
            ...(m.lastDiagnostic !== null
              ? { diagnostic: m.lastDiagnostic }
              : {}),
            ...(m.statusCode !== undefined ? { statusCode: m.statusCode } : {}),
            ...(m.daysRemaining !== undefined
              ? { daysRemaining: m.daysRemaining }
              : {}),
          };
          return {
            ...m,
            lastCheckedAt: timestamp,
            latestLatencyMs: nextLatency,
            recentChecks: [sample, ...m.recentChecks.slice(0, 19)],
          };
        });
      });
    }, 2800);
    return () => window.clearInterval(timer);
  }, [backendMode, datasetPreset, flashMonitorRow, liveStreamEnabled]);

  const guardMutation = useCallback(
    (target: ClientMonitor | undefined, actionName: string): boolean => {
      if (demoMode) {
        notify(
          'error',
          `403 Forbidden (DEMO_MODE): Cannot ${actionName} in a read-only demo instance.`,
        );
        return false;
      }
      if (target && target.source === 'yaml') {
        notify(
          'warning',
          `409 Conflict: "${target.key}" is owned by koru.yml. Update the YAML file and re-sync to change its configuration or mode.`,
        );
        return false;
      }
      return true;
    },
    [demoMode, notify],
  );

  const togglePauseMonitor = useCallback(
    (key: string) => {
      const target = monitors.find((m) => m.key === key);
      if (!target || !guardMutation(target, 'pause or resume monitor')) {
        return;
      }
      const isResuming = target.mode === 'PAUSED';
      if (backendMode === 'live') {
        void setMonitorModeApi(key, isResuming ? 'ACTIVE' : 'PAUSED')
          .then((res) => {
            setMonitors((prev) =>
              prev.map((m) => (m.key === key ? res.monitor : m)),
            );
            notify(
              'info',
              isResuming
                ? `Resumed "${key}". Health reset to UNKNOWN pending confirmation.`
                : `Paused "${key}". Scheduled checks suspended.`,
            );
          })
          .catch((error: unknown) => {
            notify(
              'error',
              error instanceof Error ? error.message : 'Unable to update mode.',
            );
          });
        return;
      }
      const nextTime = nowEpoch + 1;
      setNowEpoch(nextTime);

      setMonitors((prev) =>
        prev.map((m) => {
          if (m.key !== key) {
            return m;
          }
          if (isResuming) {
            return {
              ...m,
              mode: 'ACTIVE',
              health: 'UNKNOWN',
              failureStreak: 0,
              recoveryStreak: 0,
              firstFailureAt: null,
              lastTransitionAt: nextTime,
              lastDiagnostic:
                'Resumed by operator; health reset to UNKNOWN pending confirmation',
            };
          }
          return {
            ...m,
            mode: 'PAUSED',
            failureStreak: 0,
            recoveryStreak: 0,
            firstFailureAt: null,
            lastTransitionAt: nextTime,
            lastDiagnostic: 'Paused by operator; scheduled probes suspended',
          };
        }),
      );

      if (!isResuming) {
        setIncidents((prev) =>
          prev.map((inc) =>
            inc.monitorKey === key && inc.resolvedAt === null
              ? {
                  ...inc,
                  resolvedAt: nextTime,
                  resolutionReason: 'paused',
                }
              : inc,
          ),
        );
      }

      notify(
        'info',
        isResuming
          ? `Resumed "${key}". Health reset to UNKNOWN until ${target.recoveryThreshold} consecutive checks succeed.`
          : `Paused "${key}". Scheduled checks suspended.`,
      );
    },
    [backendMode, guardMutation, monitors, notify, nowEpoch],
  );

  const runBatchChecks = useCallback(
    (keys: readonly string[]) => {
      for (const key of keys) {
        runCheckNow(key);
      }
      notify(
        'info',
        `Executed immediate checks across ${keys.length} selected monitors.`,
      );
    },
    [notify, runCheckNow],
  );

  const toggleBatchPause = useCallback(
    (keys: readonly string[], pause: boolean) => {
      for (const key of keys) {
        const target = monitors.find((m) => m.key === key);
        if (
          target &&
          ((pause && target.mode !== 'PAUSED') ||
            (!pause && target.mode === 'PAUSED'))
        ) {
          togglePauseMonitor(key);
        }
      }
      notify(
        'info',
        `${pause ? 'Paused' : 'Resumed'} ${keys.length} selected monitors.`,
      );
    },
    [monitors, notify, togglePauseMonitor],
  );

  const toggleMaintenanceMonitor = useCallback(
    (key: string) => {
      const target = monitors.find((m) => m.key === key);
      if (!target || !guardMutation(target, 'change maintenance mode')) {
        return;
      }
      const exitingMaintenance = target.mode === 'MAINTENANCE';
      if (backendMode === 'live') {
        void setMonitorModeApi(
          key,
          exitingMaintenance ? 'ACTIVE' : 'MAINTENANCE',
        )
          .then((res) => {
            setMonitors((prev) =>
              prev.map((m) => (m.key === key ? res.monitor : m)),
            );
            notify(
              'info',
              exitingMaintenance
                ? `Exited maintenance for "${key}". Health reset to UNKNOWN.`
                : `Entered maintenance mode for "${key}".`,
            );
          })
          .catch((error: unknown) => {
            notify(
              'error',
              error instanceof Error
                ? error.message
                : 'Unable to update maintenance.',
            );
          });
        return;
      }
      const nextTime = nowEpoch + 1;
      setNowEpoch(nextTime);

      setMonitors((prev) =>
        prev.map((m) => {
          if (m.key !== key) {
            return m;
          }
          if (exitingMaintenance) {
            return {
              ...m,
              mode: 'ACTIVE',
              health: 'UNKNOWN',
              failureStreak: 0,
              recoveryStreak: 0,
              lastTransitionAt: nextTime,
              lastDiagnostic:
                'Exited maintenance window; health reset to UNKNOWN pending confirmation',
            };
          }
          return {
            ...m,
            mode: 'MAINTENANCE',
            failureStreak: 0,
            recoveryStreak: 0,
            lastTransitionAt: nextTime,
            lastDiagnostic:
              'Scheduled maintenance active; probes and alerts suspended',
          };
        }),
      );

      if (!exitingMaintenance) {
        setIncidents((prev) =>
          prev.map((inc) =>
            inc.monitorKey === key && inc.resolvedAt === null
              ? {
                  ...inc,
                  resolvedAt: nextTime,
                  resolutionReason: 'maintenance',
                }
              : inc,
          ),
        );
      }

      notify(
        'info',
        exitingMaintenance
          ? `Exited maintenance for "${key}". Health reset to UNKNOWN.`
          : `Entered maintenance mode for "${key}". Open incidents closed with reason "maintenance".`,
      );
    },
    [backendMode, guardMutation, monitors, notify, nowEpoch],
  );

  const togglePublishMonitor = useCallback(
    (key: string) => {
      const target = monitors.find((m) => m.key === key);
      if (!target || !guardMutation(target, 'change status page publication')) {
        return;
      }
      if (backendMode === 'live') {
        void setMonitorPublishedApi(key, !target.publishedOnStatusPage)
          .then((res) => {
            setMonitors((prev) =>
              prev.map((m) => (m.key === key ? res.monitor : m)),
            );
          })
          .catch((error: unknown) => {
            notify(
              'error',
              error instanceof Error
                ? error.message
                : 'Unable to update publication setting.',
            );
          });
        return;
      }
      setMonitors((prev) =>
        prev.map((m) =>
          m.key === key
            ? { ...m, publishedOnStatusPage: !m.publishedOnStatusPage }
            : m,
        ),
      );
    },
    [backendMode, guardMutation, monitors, notify],
  );

  const simulateOutageTransition = useCallback(
    (key: string) => {
      const target = monitors.find((m) => m.key === key);
      if (!target) {
        return;
      }
      const nextTime = nowEpoch + 5;
      setNowEpoch(nextTime);
      const isRecovering = target.health === 'DOWN';

      setMonitors((prev) =>
        prev.map((m) => {
          if (m.key !== key) {
            return m;
          }
          if (isRecovering) {
            const sample: ClientCheckSample = {
              id: Date.now(),
              checkedAt: nextTime,
              latencyMs: 21,
              status: 'UP',
              ...(m.statusCode !== undefined ? { statusCode: 200 } : {}),
            };
            return {
              ...m,
              mode: 'ACTIVE',
              health: 'UP',
              failureStreak: 0,
              recoveryStreak: m.recoveryThreshold,
              firstFailureAt: null,
              lastCheckedAt: nextTime,
              lastTransitionAt: nextTime,
              latestLatencyMs: 21,
              lastErrorCode: null,
              lastDiagnostic: null,
              ...(m.statusCode !== undefined ? { statusCode: 200 } : {}),
              recentChecks: [sample, ...m.recentChecks.slice(0, 19)],
            };
          }
          const sample: ClientCheckSample = {
            id: Date.now(),
            checkedAt: nextTime,
            latencyMs: 940,
            status: 'DOWN',
            errorCode: 'CONNECTION_REFUSED',
            diagnostic:
              'Simulated confirmed outage: 3 consecutive failures reached threshold',
          };
          return {
            ...m,
            mode: 'ACTIVE',
            health: 'DOWN',
            failureStreak: m.failureThreshold,
            recoveryStreak: 0,
            firstFailureAt: nextTime - m.intervalSeconds * 2,
            lastCheckedAt: nextTime,
            lastTransitionAt: nextTime,
            latestLatencyMs: 940,
            lastErrorCode: 'CONNECTION_REFUSED',
            lastDiagnostic:
              'Simulated confirmed outage: 3 consecutive failures reached threshold',
            recentChecks: [sample, ...m.recentChecks.slice(0, 19)],
          };
        }),
      );

      if (isRecovering) {
        setIncidents((prev) =>
          prev.map((inc) =>
            inc.monitorKey === key && inc.resolvedAt === null
              ? {
                  ...inc,
                  resolvedAt: nextTime,
                  resolutionReason: 'recovered',
                  events: [
                    ...inc.events,
                    {
                      id: `ev-rec-${Date.now()}`,
                      timestamp: nextTime,
                      kind: 'RESOLVED',
                      title: 'Incident resolved (recovered)',
                      detail: `Recovery threshold (${target.recoveryThreshold}/${target.recoveryThreshold}) satisfied; atomic transition committed.`,
                    },
                  ],
                }
              : inc,
          ),
        );
        notify('info', `Committed recovery transition DOWN → UP for "${key}".`);
      } else {
        const newIncident: ClientIncident = {
          id: 400 + incidents.length + 2,
          monitorId: target.id,
          monitorKey: target.key,
          monitorName: target.name,
          monitorType: target.config.type,
          firstFailureAt: nextTime - target.intervalSeconds * 2,
          confirmedAt: nextTime,
          resolvedAt: null,
          resolutionReason: null,
          errorCode: 'CONNECTION_REFUSED',
          summary: `Confirmed outage after ${target.failureThreshold} consecutive probe failures`,
          failedAssertion: `${target.config.type} probe failed confirmation streak (${target.failureThreshold}/${target.failureThreshold})`,
          failureThresholdUsed: target.failureThreshold,
          recoveryThresholdUsed: target.recoveryThreshold,
          notificationsSent: 2,
          events: [
            {
              id: `ev-open-1-${Date.now()}`,
              timestamp: nextTime - target.intervalSeconds * 2,
              kind: 'FIRST_FAILURE',
              title: `Failure streak 1 / ${target.failureThreshold}`,
              detail:
                'Initial DOWN sample recorded; anti-flapping streak started.',
            },
            {
              id: `ev-open-2-${Date.now()}`,
              timestamp: nextTime,
              kind: 'CONFIRMED_DOWN',
              title: 'Transition committed: UP → DOWN',
              detail:
                'Triggering check, monitor_state, incident record, and notification_outbox rows committed in one SQLite transaction.',
            },
          ],
        };
        setIncidents((prev) => [newIncident, ...prev]);
        setOutbox((prev) => [
          {
            id: 900 + prev.length + 5,
            idempotencyKey: `tr_${Date.now()}_${target.key}_ops-webhook`,
            monitorKey: target.key,
            channelKey: 'ops-webhook',
            transition: 'INCIDENT_OPENED',
            state: 'DELIVERED',
            attempts: 1,
            nextRetryAt: null,
            createdAt: nextTime,
          },
          ...prev,
        ]);
        notify(
          'error',
          `Confirmed DOWN transition for "${key}". Incident #${newIncident.id} opened and queued to outbox.`,
          key,
        );
      }
      flashMonitorRow(key);
    },
    [flashMonitorRow, incidents.length, monitors, notify, nowEpoch],
  );

  const openNewMonitorForm = useCallback(
    (defaultProject?: string | unknown) => {
      if (demoMode) {
        notify(
          'error',
          '403 Forbidden (DEMO_MODE): Creating monitors is disabled in demo mode.',
        );
        return;
      }
      const resolvedProject =
        typeof defaultProject === 'string'
          ? defaultProject
          : (selectedProjectFilter ?? null);
      setDefaultProjectForNew(resolvedProject);
      setEditingMonitorKey(null);
      setIsNewMonitorOpen(true);
    },
    [demoMode, notify, selectedProjectFilter],
  );

  const openEditMonitorForm = useCallback(
    (key: string) => {
      const target = monitors.find((m) => m.key === key);
      if (!target || !guardMutation(target, 'edit monitor configuration')) {
        return;
      }
      setIsNewMonitorOpen(false);
      setEditingMonitorKey(key);
    },
    [guardMutation, monitors],
  );

  const closeMonitorForm = useCallback(() => {
    setIsNewMonitorOpen(false);
    setEditingMonitorKey(null);
  }, []);

  const saveMonitor = useCallback(
    async (
      draft: MonitorFormDraft,
      existingKey?: string,
    ): Promise<{ readonly ok: boolean; readonly error?: string }> => {
      if (demoMode) {
        return {
          ok: false,
          error: '403 Forbidden: Mutations are disabled in DEMO_MODE.',
        };
      }
      const trimmedKey = draft.key.trim();
      if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(trimmedKey)) {
        return {
          ok: false,
          error:
            'Key must be 1–128 ASCII letters, digits, dots, underscores, or hyphens, starting with an alphanumeric character.',
        };
      }
      if (draft.name.trim().length === 0 || draft.name.trim().length > 200) {
        return {
          ok: false,
          error: 'Monitor name must be between 1 and 200 characters.',
        };
      }
      if (
        draft.config.type !== 'HEARTBEAT' &&
        draft.config.timeoutMs >= draft.intervalSeconds * 1000
      ) {
        return {
          ok: false,
          error: `Probe timeout (${draft.config.timeoutMs}ms) must be strictly shorter than the check interval (${draft.intervalSeconds * 1000}ms).`,
        };
      }

      if (backendMode === 'live') {
        try {
          const payload = {
            key: trimmedKey,
            name: draft.name.trim(),
            project: draft.project.trim() || 'Default',
            group: draft.group.trim() || 'General',
            config: draft.config,
            intervalSeconds: draft.intervalSeconds,
            failureThreshold: draft.failureThreshold,
            recoveryThreshold: draft.recoveryThreshold,
            publishedOnStatusPage: draft.publishedOnStatusPage,
            ...(draft.channels ? { channels: draft.channels } : {}),
          };
          if (existingKey) {
            const res = await updateMonitorApi(existingKey, payload);
            setMonitors((prev) =>
              prev.map((m) => (m.key === existingKey ? res.monitor : m)),
            );
            setSelectedMonitorKey(res.monitor.key);
            notify('info', `Updated monitor "${res.monitor.key}".`);
          } else {
            const res = await createMonitorApi(payload);
            setMonitors((prev) => [res.monitor, ...prev]);
            setSelectedMonitorKey(res.monitor.key);
            if (res.heartbeatToken) {
              notify(
                'info',
                `Created heartbeat monitor "${res.monitor.key}". One-time token: ${res.heartbeatToken}`,
                res.monitor.key,
              );
            } else {
              notify('info', `Created monitor "${res.monitor.key}".`);
            }
          }
          setIsNewMonitorOpen(false);
          setEditingMonitorKey(null);
          return { ok: true };
        } catch (error) {
          return {
            ok: false,
            error:
              error instanceof Error
                ? error.message
                : 'Unable to save monitor.',
          };
        }
      }

      const duplicate = monitors.find(
        (m) => m.key === trimmedKey && m.key !== existingKey,
      );
      if (duplicate) {
        return {
          ok: false,
          error:
            duplicate.source === 'yaml'
              ? `409 SOURCE_CONFLICT: Key "${trimmedKey}" is already owned by koru.yml.`
              : `Key "${trimmedKey}" already exists.`,
        };
      }

      const nextTime = nowEpoch + 1;
      setNowEpoch(nextTime);

      if (existingKey) {
        setMonitors((prev) =>
          prev.map((m) =>
            m.key === existingKey
              ? {
                  ...m,
                  key: trimmedKey,
                  name: draft.name.trim(),
                  project: draft.project.trim() || 'Core Platform',
                  group: draft.group.trim() || 'Core API',
                  config: draft.config,
                  intervalSeconds: draft.intervalSeconds,
                  failureThreshold: draft.failureThreshold,
                  recoveryThreshold: draft.recoveryThreshold,
                  publishedOnStatusPage: draft.publishedOnStatusPage,
                  health: 'UNKNOWN',
                  failureStreak: 0,
                  recoveryStreak: 0,
                  firstFailureAt: null,
                  lastTransitionAt: nextTime,
                  lastErrorCode: null,
                  lastDiagnostic:
                    'Configuration updated; health reset to UNKNOWN pending confirmation',
                }
              : m,
          ),
        );
        setIncidents((prev) =>
          prev.map((inc) =>
            inc.monitorKey === existingKey && inc.resolvedAt === null
              ? {
                  ...inc,
                  resolvedAt: nextTime,
                  resolutionReason: 'configuration_changed',
                }
              : inc,
          ),
        );
        setSelectedMonitorKey(trimmedKey);
        notify(
          'info',
          `Updated "${trimmedKey}". Health reset to UNKNOWN and any open incident closed with reason "configuration_changed".`,
        );
      } else {
        const template = INITIAL_MONITORS[16] ?? INITIAL_MONITORS[0];
        if (!template) {
          return { ok: false, error: 'Missing monitor template.' };
        }
        const created: ClientMonitor = {
          ...template,
          id: Date.now(),
          key: trimmedKey,
          name: draft.name.trim(),
          project: draft.project.trim() || 'Core Platform',
          group: draft.group.trim() || 'Core API',
          source: 'ui',
          config: draft.config,
          mode: 'ACTIVE',
          health: 'UNKNOWN',
          publishedOnStatusPage: draft.publishedOnStatusPage,
          intervalSeconds: draft.intervalSeconds,
          failureThreshold: draft.failureThreshold,
          recoveryThreshold: draft.recoveryThreshold,
          failureStreak: 0,
          recoveryStreak: 0,
          firstFailureAt: null,
          lastCheckedAt: null,
          lastTransitionAt: null,
          observedSince: null,
          latestLatencyMs: null,
          hourlyP95Ms: null,
          thirtyDayP95Ms: null,
          lastErrorCode: null,
          lastDiagnostic:
            'Newly created monitor; awaiting initial probe confirmation',
          recentChecks: [],
        };
        setMonitors((prev) => [created, ...prev]);
        setSelectedMonitorKey(trimmedKey);
        if (datasetPreset === 'empty') {
          setDatasetPresetState('default');
        }
        notify(
          'info',
          `Created UI-owned monitor "${trimmedKey}" with initial health UNKNOWN.`,
        );
      }

      setIsNewMonitorOpen(false);
      setEditingMonitorKey(null);
      return { ok: true };
    },
    [backendMode, datasetPreset, demoMode, monitors, notify, nowEpoch],
  );

  const archiveMonitor = useCallback(
    (key: string) => {
      const target = monitors.find((m) => m.key === key);
      if (!target || !guardMutation(target, 'archive monitor')) {
        return;
      }
      if (backendMode === 'live') {
        void setMonitorModeApi(key, 'ARCHIVED')
          .then(() => {
            setMonitors((prev) => prev.filter((m) => m.key !== key));
            if (selectedMonitorKey === key) {
              setSelectedMonitorKey(null);
            }
            notify(
              'info',
              `Archived monitor "${key}". Historical roll-ups and incidents remain preserved.`,
            );
          })
          .catch((error: unknown) => {
            notify(
              'error',
              error instanceof Error
                ? error.message
                : 'Unable to archive monitor.',
            );
          });
        return;
      }
      const nextTime = nowEpoch + 1;
      setNowEpoch(nextTime);
      setMonitors((prev) => prev.filter((m) => m.key !== key));
      setIncidents((prev) =>
        prev.map((inc) =>
          inc.monitorKey === key && inc.resolvedAt === null
            ? { ...inc, resolvedAt: nextTime, resolutionReason: 'archived' }
            : inc,
        ),
      );
      if (selectedMonitorKey === key) {
        setSelectedMonitorKey(null);
      }
      notify(
        'info',
        `Archived monitor "${key}". Historical roll-ups and incidents remain preserved.`,
      );
    },
    [
      backendMode,
      guardMutation,
      monitors,
      notify,
      nowEpoch,
      selectedMonitorKey,
    ],
  );

  const triggerTestNotification = useCallback(
    (channelKey: string) => {
      if (demoMode) {
        notify(
          'error',
          '403 Forbidden (DEMO_MODE): Notification delivery is disabled in demo mode.',
        );
        return;
      }
      if (backendMode === 'live') {
        void triggerTestChannelApi(channelKey)
          .then(() => {
            notify(
              'info',
              `Dispatched signed test notification to channel "${channelKey}".`,
            );
          })
          .catch((error: unknown) => {
            notify(
              'error',
              error instanceof Error
                ? error.message
                : 'Unable to dispatch test notification.',
            );
          });
        return;
      }
      const nextTime = nowEpoch + 1;
      setNowEpoch(nextTime);
      setChannels((prev) =>
        prev.map((ch) =>
          ch.key === channelKey
            ? {
                ...ch,
                lastDeliveredAt: nextTime,
                lastDeliveryStatus: 'DELIVERED',
              }
            : ch,
        ),
      );
      notify(
        'info',
        `Dispatched signed test notification to channel "${channelKey}".`,
      );
    },
    [backendMode, demoMode, notify, nowEpoch],
  );

  const createChannel = useCallback(
    async (
      draft: ChannelFormDraft,
    ): Promise<{ readonly ok: boolean; readonly error?: string }> => {
      if (demoMode) {
        return {
          ok: false,
          error: '403 Forbidden: Creating channels is disabled in DEMO_MODE.',
        };
      }
      if (backendMode === 'live') {
        try {
          const res = await createChannelApi(draft);
          setChannels((prev) => [...prev, res.channel]);
          notify('info', `Created notification channel "${res.channel.key}".`);
          return { ok: true };
        } catch (error) {
          return {
            ok: false,
            error:
              error instanceof Error
                ? error.message
                : 'Unable to create channel.',
          };
        }
      }
      const created: NotificationChannel = {
        id: String(Date.now()),
        key: draft.key.trim(),
        name: draft.name.trim(),
        type: draft.type,
        source: 'ui',
        enabled: true,
        endpointOrRecipient:
          draft.type === 'TELEGRAM'
            ? `chat_id: ${draft.chatId ?? ''}`
            : draft.type === 'CONSOLE'
              ? 'stdout (JSON / pretty)'
              : (draft.url ?? draft.host ?? ''),
        secretEnvRefs: [],
        lastDeliveredAt: null,
        lastDeliveryStatus: 'IDLE',
        outboxPending: 0,
      };
      setChannels((prev) => [...prev, created]);
      notify('info', `Created preview channel "${created.key}".`);
      return { ok: true };
    },
    [backendMode, demoMode, notify],
  );

  const deleteChannel = useCallback(
    (channelKey: string) => {
      const target = channels.find((c) => c.key === channelKey);
      if (!target) return;
      if (demoMode) {
        notify(
          'error',
          '403 Forbidden (DEMO_MODE): Deleting channels is disabled in demo mode.',
        );
        return;
      }
      if (target.source === 'yaml') {
        notify(
          'warning',
          `409 Conflict: "${channelKey}" is owned by koru.yml.`,
        );
        return;
      }
      if (backendMode === 'live') {
        void deleteChannelApi(channelKey)
          .then(() => {
            setChannels((prev) => prev.filter((c) => c.key !== channelKey));
            notify('info', `Deleted channel "${channelKey}".`);
          })
          .catch((error: unknown) => {
            notify(
              'error',
              error instanceof Error
                ? error.message
                : 'Unable to delete channel.',
            );
          });
        return;
      }
      setChannels((prev) => prev.filter((c) => c.key !== channelKey));
      notify('info', `Deleted preview channel "${channelKey}".`);
    },
    [backendMode, channels, demoMode, notify],
  );

  const selectedMonitor = useMemo(
    () => monitors.find((m) => m.key === selectedMonitorKey) ?? null,
    [monitors, selectedMonitorKey],
  );

  const editingMonitor = useMemo(
    () => monitors.find((m) => m.key === editingMonitorKey) ?? null,
    [editingMonitorKey, monitors],
  );

  const value = useMemo<MonitorStoreValue>(
    () => ({
      backendMode,
      authState,
      login,
      logout,
      monitors,
      incidents,
      channels,
      outbox,
      telemetry,
      nowEpoch,
      datasetPreset,
      liveStreamEnabled,
      connectionLost,
      demoMode,
      densityMode,
      lastProbeTicker,
      selectedProjectFilter,
      defaultProjectForNew,
      selectedMonitorKey,
      selectedMonitor,
      selectedMonitorKeys,
      isCommandPaletteOpen,
      isShortcutsOpen,
      isNewMonitorOpen,
      editingMonitor,
      flashedKeys,
      toasts,
      setDensityMode,
      toggleSelectMonitorKey,
      addMonitorKeysToSelection,
      selectAllMonitorKeys,
      clearMonitorSelection,
      setSelectedProjectFilter,
      setSelectedMonitorKey,
      setCommandPaletteOpen,
      setShortcutsOpen,
      openNewMonitorForm,
      openEditMonitorForm,
      closeMonitorForm,
      setDatasetPreset,
      simulateRecovery,
      simulateOutage,
      setLiveStreamEnabled,
      setDemoMode,
      pushToast: notify,
      dismissToast,
      runCheckNow,
      runBatchChecks,
      toggleBatchPause,
      togglePauseMonitor,
      toggleMaintenanceMonitor,
      togglePublishMonitor,
      simulateOutageTransition,
      saveMonitor,
      archiveMonitor,
      triggerTestNotification,
      createChannel,
      deleteChannel,
    }),
    [
      addMonitorKeysToSelection,
      archiveMonitor,
      authState,
      backendMode,
      channels,
      clearMonitorSelection,
      closeMonitorForm,
      createChannel,
      datasetPreset,
      defaultProjectForNew,
      deleteChannel,
      demoMode,
      densityMode,
      dismissToast,
      editingMonitor,
      flashedKeys,
      incidents,
      isCommandPaletteOpen,
      isNewMonitorOpen,
      isShortcutsOpen,
      lastProbeTicker,
      liveStreamEnabled,
      connectionLost,
      login,
      logout,
      monitors,
      notify,
      nowEpoch,
      openEditMonitorForm,
      openNewMonitorForm,
      outbox,
      runBatchChecks,
      runCheckNow,
      saveMonitor,
      selectAllMonitorKeys,
      selectedMonitor,
      selectedMonitorKey,
      selectedMonitorKeys,
      selectedProjectFilter,
      setDatasetPreset,
      simulateRecovery,
      simulateOutage,
      simulateOutageTransition,
      telemetry,
      toasts,
      toggleBatchPause,
      toggleMaintenanceMonitor,
      togglePauseMonitor,
      togglePublishMonitor,
      toggleSelectMonitorKey,
      triggerTestNotification,
    ],
  );

  return (
    <MonitorStoreContext.Provider value={value}>
      {props.children}
    </MonitorStoreContext.Provider>
  );
}

export function useMonitorStore(): MonitorStoreValue {
  const ctx = useContext(MonitorStoreContext);
  if (!ctx) {
    throw new Error('useMonitorStore must be used inside MonitorStoreProvider');
  }
  return ctx;
}
