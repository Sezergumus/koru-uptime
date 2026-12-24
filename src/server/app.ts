// Configures the authenticated Express adapter, SSE streams, heartbeats, and static SPA serving.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Express, type Request, type Response } from 'express';
import { redactHeartbeatUrl, resolveEnvTemplate } from '../core/crypto.ts';
import type { KoruDatabase } from '../core/db.ts';
import type { MonitoringEngine } from '../core/engine.ts';
import type { NotificationDispatcher } from '../core/notifier.ts';
import { StorageError } from '../core/storageError.ts';
import type { Retention } from '../shared/rollupTypes.ts';
import type {
  ChannelConfig,
  ChannelInput,
  MonitorInput,
  MonitorMode,
} from '../shared/storageTypes.ts';
import { gzipAssets } from './assets.ts';
import {
  type AuthContext,
  authenticateRequest,
  clearSessionCookie,
  isSameOriginRequest,
  serializeSessionCookie,
} from './auth.ts';
import { buildMonitorBadge } from './badge.ts';
import { METRICS_CONTENT_TYPE, renderMetrics } from './metrics.ts';
import { RateLimiter } from './rateLimit.ts';
import { resolveAddress } from './resolveAddress.ts';
import {
  buildAllMonitorViews,
  buildChannelView,
  buildIncidentViews,
  buildMonitorView,
  buildOutboxView,
  buildPublicStatusView,
  buildTelemetryView,
} from './viewModels.ts';

export type ServerOptions = {
  readonly storage: KoruDatabase;
  readonly engine: MonitoringEngine;
  readonly notifier: NotificationDispatcher;
  readonly retention: Retention;
  readonly version: string;
  readonly headless?: boolean;
  readonly demoMode?: boolean;
  readonly trustProxy?: boolean;
  readonly cookieSecure?: boolean;
  readonly apiToken?: string;
  readonly secretKey?: Buffer;
  readonly allowedOrigins?: ReadonlySet<string>;
  readonly clientDistDir?: string;
  readonly onAccessLog?: (line: string) => void;
};

type AuthenticatedRequest = Request & { auth?: AuthContext };

function writeSseEvent(res: Response, event: string, data: unknown): void {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function normalizeUiMonitorPayload(
  body: unknown,
  secretKey: Buffer | undefined,
): {
  input: Omit<MonitorInput, 'source'>;
  headersToEncrypt?: Record<string, string>;
} {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new StorageError('INVALID_INPUT', 'Request body must be an object.');
  }
  const raw = body as Record<string, unknown>;
  const rawConfig = raw.config;
  if (!rawConfig || typeof rawConfig !== 'object' || Array.isArray(rawConfig)) {
    throw new StorageError(
      'INVALID_INPUT',
      'Monitor configuration must be an object.',
    );
  }
  const cfg = { ...(rawConfig as Record<string, unknown>) };
  let headersToEncrypt: Record<string, string> | undefined;
  if ('headers' in cfg && cfg.headers !== undefined) {
    if (
      !cfg.headers ||
      typeof cfg.headers !== 'object' ||
      Array.isArray(cfg.headers)
    ) {
      throw new StorageError(
        'INVALID_INPUT',
        'HTTP headers must be a mapping.',
      );
    }
    const headerEntries = Object.entries(
      cfg.headers as Record<string, unknown>,
    );
    if (headerEntries.length > 0) {
      if (!secretKey) {
        throw new StorageError(
          'SECRET_KEY_INVALID',
          'KORU_SECRET_KEY is required to store encrypted HTTP headers.',
        );
      }
      const refs: Record<string, string> = {};
      const resolved: Record<string, string> = {};
      for (const [k, v] of headerEntries) {
        if (typeof v !== 'string' || !v.trim()) {
          throw new StorageError(
            'INVALID_INPUT',
            'HTTP header values must be nonempty strings.',
          );
        }
        refs[k] = '[encrypted]';
        resolved[k] = v.includes('${') ? resolveEnvTemplate(v) : v;
      }
      cfg.headerRefs = refs;
      headersToEncrypt = resolved;
    }
    delete cfg.headers;
  }
  if (cfg.type === 'HEARTBEAT') {
    delete cfg.tokenPreview;
  }
  const input: Omit<MonitorInput, 'source'> = {
    key: String(raw.key ?? ''),
    name: String(raw.name ?? ''),
    config: cfg as MonitorInput['config'],
    ...(raw.intervalSeconds !== undefined
      ? { intervalSeconds: Number(raw.intervalSeconds) }
      : {}),
    ...(raw.failureThreshold !== undefined
      ? { failureThreshold: Number(raw.failureThreshold) }
      : {}),
    ...(raw.recoveryThreshold !== undefined
      ? { recoveryThreshold: Number(raw.recoveryThreshold) }
      : {}),
    ...(raw.project !== undefined ? { project: String(raw.project) } : {}),
    ...(raw.group !== undefined ? { group: String(raw.group) } : {}),
    ...(raw.publishedOnStatusPage !== undefined
      ? { publishedOnStatusPage: Boolean(raw.publishedOnStatusPage) }
      : {}),
    ...(Array.isArray(raw.channels)
      ? { channels: raw.channels.map(String) }
      : {}),
  };
  return {
    input,
    ...(headersToEncrypt ? { headersToEncrypt } : {}),
  };
}

function normalizeUiChannelPayload(
  body: unknown,
  secretKey: Buffer | undefined,
  requireSecretsOnCreate: boolean,
): {
  input: Omit<ChannelInput, 'source'>;
  secrets: Record<string, string>;
} {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new StorageError('INVALID_INPUT', 'Request body must be an object.');
  }
  const raw = body as Record<string, unknown>;
  const key = String(raw.key ?? '');
  const name = String(raw.name ?? '');
  const type = String(raw.type ?? '');
  const enabled = raw.enabled === undefined ? true : Boolean(raw.enabled);
  const secrets: Record<string, string> = {};

  const requireKey = () => {
    if (!secretKey) {
      throw new StorageError(
        'SECRET_KEY_INVALID',
        'KORU_SECRET_KEY is required to store encrypted channel secrets.',
      );
    }
  };

  let config: ChannelConfig;
  switch (type) {
    case 'CONSOLE':
      config = { type: 'CONSOLE' };
      break;
    case 'WEBHOOK': {
      const url = String(raw.url ?? '');
      const secret =
        typeof raw.secret === 'string' && raw.secret ? raw.secret : undefined;
      if (secret) {
        requireKey();
        secrets.secret = secret;
      }
      config = {
        type: 'WEBHOOK',
        url,
        hasSecret: Boolean(secret),
      };
      break;
    }
    case 'TELEGRAM': {
      const chatId = String(raw.chatId ?? '');
      const botToken =
        typeof raw.botToken === 'string' && raw.botToken
          ? raw.botToken
          : undefined;
      if (botToken) {
        requireKey();
        secrets.bot_token = botToken;
      } else if (requireSecretsOnCreate) {
        throw new StorageError(
          'INVALID_INPUT',
          'Telegram channel requires botToken.',
        );
      }
      config = {
        type: 'TELEGRAM',
        chatId,
        hasBotToken: true,
      };
      break;
    }
    case 'SLACK':
    case 'DISCORD': {
      const url = typeof raw.url === 'string' && raw.url ? raw.url : undefined;
      if (url) {
        requireKey();
        secrets.url = url;
      } else if (requireSecretsOnCreate) {
        throw new StorageError(
          'INVALID_INPUT',
          `${type} channel requires a webhook URL.`,
        );
      }
      config = {
        type,
        url: '[encrypted]',
        hasEncryptedUrl: true,
      };
      break;
    }
    case 'SMTP': {
      const host = String(raw.host ?? '');
      const port = Number(raw.port ?? 587);
      const secure =
        raw.secure === undefined ? port === 465 : Boolean(raw.secure);
      const from = String(raw.from ?? '');
      const to = Array.isArray(raw.to)
        ? raw.to.map(String)
        : String(raw.to ?? '')
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);
      const username =
        typeof raw.username === 'string' && raw.username.trim()
          ? raw.username.trim()
          : undefined;
      const password =
        typeof raw.password === 'string' && raw.password
          ? raw.password
          : undefined;
      if (password) {
        requireKey();
        secrets.password = password;
      }
      config = {
        type: 'SMTP',
        host,
        port,
        secure,
        from,
        to,
        ...(username === undefined ? {} : { username }),
        hasPassword: Boolean(password),
      };
      break;
    }
    default:
      throw new StorageError(
        'INVALID_INPUT',
        'Channel type must be CONSOLE, WEBHOOK, TELEGRAM, SLACK, DISCORD, or SMTP.',
      );
  }
  return {
    input: { key, name, enabled, config },
    secrets,
  };
}

export function createKoruServerApp(options: ServerOptions): {
  readonly app: Express;
  readonly closeServer: () => void;
} {
  const {
    storage,
    engine,
    notifier,
    retention,
    version,
    headless = false,
    demoMode = false,
    trustProxy = false,
    apiToken,
    secretKey,
    allowedOrigins,
    onAccessLog,
  } = options;

  const distRelative = fileURLToPath(new URL('../client', import.meta.url));
  const repoRelative = fileURLToPath(
    new URL('../../dist/client', import.meta.url),
  );
  const clientDistDir =
    options.clientDistDir ??
    (existsSync(join(distRelative, 'index.html'))
      ? distRelative
      : repoRelative);

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', trustProxy);

  const loginLimiter = new RateLimiter({ maxRequests: 10, windowMs: 60_000 });
  const heartbeatLimiter = new RateLimiter({
    maxRequests: 300,
    windowMs: 60_000,
  });
  const publicLimiter = new RateLimiter({
    maxRequests: 120,
    windowMs: 60_000,
  });

  const privateSse = new Set<Response>();
  const publicSse = new Set<Response>();
  let lastCheckpointStatus: 'done' | 'busy' | 'deferred' = 'done';

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    if (onAccessLog) {
      res.on('finish', () => {
        const safePath = redactHeartbeatUrl(
          req.originalUrl.split('?')[0] ?? req.path,
        );
        onAccessLog(`${req.method} ${safePath} ${res.statusCode}`);
      });
    }
    next();
  });

  app.use(express.json({ limit: '256kb' }));

  const isCookieSecure = (req: Request): boolean =>
    options.cookieSecure ?? req.secure;

  const requireAuth = (
    req: AuthenticatedRequest,
    res: Response,
    next: () => void,
  ) => {
    const auth = authenticateRequest(req, storage, apiToken);
    if (!auth) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    req.auth = auth;
    next();
  };

  const requireBrowserOrigin = (
    req: AuthenticatedRequest,
    res: Response,
    next: () => void,
  ) => {
    if (req.auth?.method === 'token') {
      next();
      return;
    }
    if (!isSameOriginRequest(req, allowedOrigins)) {
      res.status(403).json({ error: 'Invalid or missing Origin header.' });
      return;
    }
    next();
  };

  const requireNotDemo = (_req: Request, res: Response, next: () => void) => {
    if (demoMode) {
      res.status(403).json({
        error: 'DEMO_MODE is active; mutations and test alerts are disabled.',
      });
      return;
    }
    next();
  };

  const broadcastPrivate = (event: string, data: unknown) => {
    for (const client of privateSse) {
      writeSseEvent(client, event, data);
    }
  };

  const broadcastPublicSnapshot = () => {
    if (publicSse.size === 0) return;
    const snapshot = buildPublicStatusView(storage);
    for (const client of publicSse) {
      writeSseEvent(client, 'statusUpdate', snapshot);
    }
  };

  const onCheck = ({
    key,
    checkId,
    result,
  }: Parameters<MonitoringEngine['on']> extends never
    ? never
    : {
        readonly key: string;
        readonly checkId: number;
        readonly result: unknown;
      }) => {
    const monitor = storage.getMonitor(key);
    broadcastPrivate('check', {
      key,
      checkId,
      result,
      ...(monitor ? { monitor: buildMonitorView(storage, monitor) } : {}),
    });
  };
  const onStateChange = (payload: {
    readonly key: string;
    readonly previousHealth: string;
    readonly state: unknown;
  }) => {
    const monitor = storage.getMonitor(payload.key);
    broadcastPrivate('stateChange', {
      ...payload,
      ...(monitor ? { monitor: buildMonitorView(storage, monitor) } : {}),
    });
    if (monitor?.publishedOnStatusPage) {
      broadcastPublicSnapshot();
    }
  };
  const onIncident = (
    event: 'incidentOpened' | 'incidentResolved',
    payload: { readonly key: string; readonly incident: unknown },
  ) => {
    broadcastPrivate(event, {
      ...payload,
      incidents: buildIncidentViews(storage),
    });
    const monitor = storage.getMonitor(payload.key);
    if (monitor?.publishedOnStatusPage) {
      broadcastPublicSnapshot();
    }
  };
  const onMaintenance = (result: {
    readonly checkpoint?: 'done' | 'busy' | 'deferred';
  }) => {
    if (result.checkpoint) {
      lastCheckpointStatus = result.checkpoint;
    }
    broadcastPrivate(
      'telemetry',
      buildTelemetryView(
        storage,
        engine,
        retention,
        version,
        lastCheckpointStatus,
      ),
    );
  };
  const onOutboxUpdated = (entry: Parameters<typeof buildOutboxView>[0]) => {
    broadcastPrivate('outboxUpdated', buildOutboxView(entry));
  };

  engine.on('check', onCheck);
  engine.on('stateChange', onStateChange);
  const onIncidentOpened = (p: {
    readonly key: string;
    readonly incident: unknown;
  }) => onIncident('incidentOpened', p);
  const onIncidentResolved = (p: {
    readonly key: string;
    readonly incident: unknown;
  }) => onIncident('incidentResolved', p);
  engine.on('incidentOpened', onIncidentOpened);
  engine.on('incidentResolved', onIncidentResolved);
  engine.on('maintenance', onMaintenance);
  notifier.on('updated', onOutboxUpdated);

  const keepaliveTimer = setInterval(() => {
    for (const client of privateSse) {
      client.write(': keepalive\n\n');
    }
    for (const client of publicSse) {
      client.write(': keepalive\n\n');
    }
  }, 25_000);
  keepaliveTimer.unref();

  // --- Public Routes ---
  app.get('/healthz', publicLimiter.middleware('healthz'), (_req, res) => {
    res.json({
      ok: true,
      status: engine.status === 'running' ? 'ready' : engine.status,
      version,
    });
  });

  app.get(
    '/status/badge/:key.svg',
    publicLimiter.middleware('status-badge'),
    (req, res) => {
      const svg = buildMonitorBadge(storage, String(req.params.key ?? ''));
      if (svg === undefined) {
        res.status(404).json({ error: 'Not found.' });
        return;
      }
      // Badges exist to be embedded on other sites.
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      res.setHeader('Cache-Control', 'public, max-age=60');
      res.type('image/svg+xml').send(svg);
    },
  );

  app.get(
    '/api/public/status',
    publicLimiter.middleware('public-status'),
    (_req, res) => {
      res.json(buildPublicStatusView(storage));
    },
  );

  app.get(
    '/api/public/events',
    publicLimiter.middleware('public-sse'),
    (req, res) => {
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders?.();
      publicSse.add(res);
      writeSseEvent(res, 'statusUpdate', buildPublicStatusView(storage));
      req.on('close', () => {
        publicSse.delete(res);
      });
    },
  );

  const handleHeartbeat = (failed: boolean) => {
    return (req: Request, res: Response) => {
      const token = String(req.params.token ?? '');
      const monitor = storage.findMonitorByHeartbeatToken(token);
      if (monitor?.mode !== 'ACTIVE' || monitor.config.type !== 'HEARTBEAT') {
        res.status(404).json({ error: 'Not found.' });
        return;
      }
      const result = engine.recordHeartbeat(monitor.key, failed);
      res.json({
        ok: true,
        status: result.status,
        checkedAt: result.checkedAt,
      });
    };
  };

  app.post(
    '/api/heartbeat/:token',
    heartbeatLimiter.middleware('heartbeat'),
    handleHeartbeat(false),
  );
  app.post(
    '/api/heartbeat/:token/fail',
    heartbeatLimiter.middleware('heartbeat'),
    handleHeartbeat(true),
  );

  // --- Auth Routes ---
  app.get('/api/auth/session', (req, res) => {
    const auth = authenticateRequest(req, storage, apiToken);
    res.json({
      authenticated: auth !== undefined,
      ...(auth
        ? { user: { username: auth.user.username, role: auth.user.role } }
        : {}),
      demoMode,
      setupRequired: !storage.hasAdminUser(),
    });
  });

  app.post('/api/auth/login', loginLimiter.middleware('login'), (req, res) => {
    if (!isSameOriginRequest(req, allowedOrigins)) {
      res.status(403).json({ error: 'Invalid or missing Origin header.' });
      return;
    }
    if (!storage.hasAdminUser()) {
      res.status(503).json({
        error: 'Admin user is not configured. Run `koru setup` locally first.',
      });
      return;
    }
    const body = req.body as Record<string, unknown> | undefined;
    const username = typeof body?.username === 'string' ? body.username : '';
    const password = typeof body?.password === 'string' ? body.password : '';
    const user = storage.authenticateUser(username, password);
    if (!user) {
      res.status(401).json({ error: 'Invalid username or password.' });
      return;
    }
    const session = storage.createSession(user.id);
    res.setHeader(
      'Set-Cookie',
      serializeSessionCookie(session.token, {
        maxAgeSeconds: 86_400,
        secure: isCookieSecure(req),
      }),
    );
    res.json({
      authenticated: true,
      user: { username: user.username, role: user.role },
    });
  });

  app.post(
    '/api/auth/logout',
    requireAuth,
    requireBrowserOrigin,
    (req: AuthenticatedRequest, res) => {
      if (req.auth?.sessionToken) {
        storage.revokeSession(req.auth.sessionToken);
      }
      clearSessionCookie(res, isCookieSecure(req));
      res.json({ ok: true });
    },
  );

  // --- Authenticated Management API ---
  app.get('/api/workspace', requireAuth, (_req, res) => {
    res.json({
      monitors: buildAllMonitorViews(storage),
      incidents: buildIncidentViews(storage),
      channels: storage
        .listChannels()
        .map((ch) => buildChannelView(storage, ch)),
      outbox: storage.listOutbox({ limit: 100 }).map(buildOutboxView),
      telemetry: buildTelemetryView(
        storage,
        engine,
        retention,
        version,
        lastCheckpointStatus,
      ),
      nowEpoch: Math.floor(Date.now() / 1000),
      demoMode,
    });
  });

  app.get('/api/monitors', requireAuth, (_req, res) => {
    res.json({
      monitors: buildAllMonitorViews(storage),
      nowEpoch: Math.floor(Date.now() / 1000),
    });
  });

  app.post(
    '/api/monitors',
    requireAuth,
    requireBrowserOrigin,
    requireNotDemo,
    (req, res) => {
      const { input, headersToEncrypt } = normalizeUiMonitorPayload(
        req.body,
        secretKey,
      );
      let createdHeartbeatToken: string | undefined;
      const created = storage.atomically(() => {
        const monitor = storage.createMonitor({ ...input, source: 'ui' });
        if (headersToEncrypt && secretKey) {
          storage.setSecret(
            'monitor',
            monitor.key,
            'headers',
            JSON.stringify(headersToEncrypt),
            secretKey,
          );
        }
        if (monitor.config.type === 'HEARTBEAT') {
          createdHeartbeatToken = storage.ensureHeartbeatToken(
            monitor.key,
          )?.token;
        }
        return monitor;
      });
      engine.reloadMonitor(created.key);
      const view = buildMonitorView(storage, created);
      broadcastPrivate('monitorUpdated', view);
      if (created.publishedOnStatusPage) broadcastPublicSnapshot();
      res.status(201).json({
        monitor: view,
        ...(createdHeartbeatToken
          ? { heartbeatToken: createdHeartbeatToken }
          : {}),
      });
    },
  );

  app.patch(
    '/api/monitors/:key',
    requireAuth,
    requireBrowserOrigin,
    requireNotDemo,
    (req, res) => {
      const key = String(req.params.key ?? '');
      const existing = storage.getMonitor(key);
      if (!existing) {
        res.status(404).json({ error: 'Monitor not found.' });
        return;
      }
      if (existing.source === 'yaml') {
        res.status(409).json({
          error:
            'Monitor is managed by koru.yml. Edit the configuration file and restart koru serve.',
        });
        return;
      }
      const { input, headersToEncrypt } = normalizeUiMonitorPayload(
        { ...(req.body as Record<string, unknown>), key },
        secretKey,
      );
      const { key: _ignoredKey, ...updates } = input;
      const updated = storage.atomically(() => {
        const monitor = storage.updateMonitor(key, updates);
        if (headersToEncrypt && secretKey) {
          storage.setSecret(
            'monitor',
            key,
            'headers',
            JSON.stringify(headersToEncrypt),
            secretKey,
          );
        } else if (
          monitor.config.type !== 'HTTP' ||
          !monitor.config.headerRefs
        ) {
          storage.deleteSecret('monitor', key, 'headers');
        }
        return monitor;
      });
      engine.reloadMonitor(key);
      const view = buildMonitorView(storage, updated);
      broadcastPrivate('monitorUpdated', view);
      broadcastPublicSnapshot();
      res.json({ monitor: view });
    },
  );

  app.post(
    '/api/monitors/:key/mode',
    requireAuth,
    requireBrowserOrigin,
    requireNotDemo,
    (req, res) => {
      const key = String(req.params.key ?? '');
      const existing = storage.getMonitor(key);
      if (!existing) {
        res.status(404).json({ error: 'Monitor not found.' });
        return;
      }
      if (existing.source === 'yaml') {
        res.status(409).json({
          error:
            'Monitor mode is managed by koru.yml. Edit the configuration file and restart koru serve.',
        });
        return;
      }
      const mode = (req.body as { mode?: string } | undefined)?.mode;
      if (
        mode !== 'ACTIVE' &&
        mode !== 'PAUSED' &&
        mode !== 'MAINTENANCE' &&
        mode !== 'ARCHIVED'
      ) {
        res.status(400).json({ error: 'Invalid monitor mode.' });
        return;
      }
      const updated = storage.setMonitorMode(key, mode as MonitorMode);
      engine.reloadMonitor(key);
      const view = buildMonitorView(storage, updated);
      broadcastPrivate('monitorUpdated', view);
      broadcastPublicSnapshot();
      res.json({ monitor: view });
    },
  );

  app.post(
    '/api/monitors/:key/publish',
    requireAuth,
    requireBrowserOrigin,
    requireNotDemo,
    (req, res) => {
      const key = String(req.params.key ?? '');
      const existing = storage.getMonitor(key);
      if (!existing) {
        res.status(404).json({ error: 'Monitor not found.' });
        return;
      }
      if (existing.source === 'yaml') {
        res.status(409).json({
          error:
            'Monitor publication is managed by koru.yml. Edit the configuration file and restart koru serve.',
        });
        return;
      }
      const published = (req.body as { published?: unknown } | undefined)
        ?.published;
      if (typeof published !== 'boolean') {
        res.status(400).json({ error: 'published must be a boolean.' });
        return;
      }
      const updated = storage.setMonitorPublished(key, published);
      const view = buildMonitorView(storage, updated);
      broadcastPrivate('monitorUpdated', view);
      broadcastPublicSnapshot();
      res.json({ monitor: view });
    },
  );

  app.post(
    '/api/monitors/:key/check',
    requireAuth,
    requireBrowserOrigin,
    (req, res) => {
      const key = String(req.params.key ?? '');
      const monitor = storage.getMonitor(key);
      if (!monitor) {
        res.status(404).json({ error: 'Monitor not found.' });
        return;
      }
      if (monitor.config.type === 'HEARTBEAT') {
        res.status(400).json({
          error: 'Heartbeat monitors cannot be actively probed.',
        });
        return;
      }
      if (monitor.mode !== 'ACTIVE') {
        res.status(400).json({
          error: 'Only ACTIVE monitors can run immediate checks.',
        });
        return;
      }
      const triggered = engine.triggerCheckNow(key);
      res.status(202).json({ ok: true, triggered });
    },
  );

  app.post(
    '/api/monitors/:key/heartbeat-token/rotate',
    requireAuth,
    requireBrowserOrigin,
    requireNotDemo,
    (req, res) => {
      const key = String(req.params.key ?? '');
      const existing = storage.getMonitor(key);
      if (!existing) {
        res.status(404).json({ error: 'Monitor not found.' });
        return;
      }
      if (existing.source === 'yaml') {
        res.status(409).json({
          error:
            'YAML-managed monitor tokens must be rotated via configuration management.',
        });
        return;
      }
      const rotated = storage.rotateHeartbeatToken(key);
      const view = buildMonitorView(storage, existing);
      broadcastPrivate('monitorUpdated', view);
      res.json({
        token: rotated.token,
        tokenPreview: rotated.info.tokenPreview,
      });
    },
  );

  app.get('/api/incidents', requireAuth, (_req, res) => {
    res.json({
      incidents: buildIncidentViews(storage),
      nowEpoch: Math.floor(Date.now() / 1000),
    });
  });

  app.get('/api/channels', requireAuth, (_req, res) => {
    res.json({
      channels: storage
        .listChannels()
        .map((ch) => buildChannelView(storage, ch)),
      outbox: storage.listOutbox({ limit: 100 }).map(buildOutboxView),
    });
  });

  app.post(
    '/api/channels',
    requireAuth,
    requireBrowserOrigin,
    requireNotDemo,
    (req, res) => {
      const { input, secrets } = normalizeUiChannelPayload(
        req.body,
        secretKey,
        true,
      );
      const created = storage.atomically(() => {
        if (storage.getChannel(input.key)) {
          throw new StorageError(
            'CONSTRAINT_VIOLATION',
            `Channel key "${input.key}" already exists.`,
          );
        }
        const channel = storage.upsertChannel({ ...input, source: 'ui' });
        if (secretKey) {
          for (const [field, plaintext] of Object.entries(secrets)) {
            storage.setSecret(
              'channel',
              channel.key,
              field,
              plaintext,
              secretKey,
            );
          }
        }
        return channel;
      });
      const view = buildChannelView(storage, created);
      broadcastPrivate('channelUpdated', view);
      res.status(201).json({ channel: view });
    },
  );

  app.patch(
    '/api/channels/:key',
    requireAuth,
    requireBrowserOrigin,
    requireNotDemo,
    (req, res) => {
      const key = String(req.params.key ?? '');
      const existing = storage.getChannel(key);
      if (!existing) {
        res.status(404).json({ error: 'Channel not found.' });
        return;
      }
      if (existing.source === 'yaml') {
        res.status(409).json({
          error:
            'Channel is managed by koru.yml. Edit the configuration file and restart koru serve.',
        });
        return;
      }
      const { input, secrets } = normalizeUiChannelPayload(
        { ...(req.body as Record<string, unknown>), key },
        secretKey,
        false,
      );
      const updated = storage.atomically(() => {
        const channel = storage.upsertChannel({ ...input, source: 'ui' });
        if (secretKey) {
          for (const [field, plaintext] of Object.entries(secrets)) {
            storage.setSecret(
              'channel',
              channel.key,
              field,
              plaintext,
              secretKey,
            );
          }
        }
        return channel;
      });
      const view = buildChannelView(storage, updated);
      broadcastPrivate('channelUpdated', view);
      res.json({ channel: view });
    },
  );

  app.delete(
    '/api/channels/:key',
    requireAuth,
    requireBrowserOrigin,
    requireNotDemo,
    (req, res) => {
      const key = String(req.params.key ?? '');
      const existing = storage.getChannel(key);
      if (!existing) {
        res.status(404).json({ error: 'Channel not found.' });
        return;
      }
      if (existing.source === 'yaml') {
        res.status(409).json({
          error:
            'Channel is managed by koru.yml. Edit the configuration file and restart koru serve.',
        });
        return;
      }
      storage.deleteChannel(key);
      broadcastPrivate('channelDeleted', { key });
      res.json({ ok: true });
    },
  );

  app.delete(
    '/api/monitors/:key/history',
    requireAuth,
    requireBrowserOrigin,
    requireNotDemo,
    (req, res) => {
      const key = String(req.params.key ?? '');
      const existing = storage.getMonitor(key);
      if (!existing) {
        res.status(404).json({ error: 'Monitor not found.' });
        return;
      }
      if (existing.source === 'yaml') {
        res.status(409).json({
          error:
            'YAML-owned monitor history cannot be purged while defined in koru.yml.',
        });
        return;
      }
      if (existing.mode !== 'ARCHIVED') {
        storage.setMonitorMode(key, 'ARCHIVED');
        engine.reloadMonitor(key);
      }
      storage.deleteMonitorHistory(key);
      broadcastPrivate('monitorDeleted', { key });
      broadcastPublicSnapshot();
      res.json({ ok: true });
    },
  );

  app.post(
    '/api/channels/:key/test',
    requireAuth,
    requireBrowserOrigin,
    requireNotDemo,
    async (req, res, next) => {
      try {
        await notifier.deliverChannelTest(String(req.params.key ?? ''));
        res.json({ ok: true });
      } catch (error) {
        next(error);
      }
    },
  );

  // A new channel stays silent until monitors use it, so this adds it to all of them at once.
  app.post(
    '/api/channels/:key/attach',
    requireAuth,
    requireBrowserOrigin,
    requireNotDemo,
    (req, res) => {
      const key = String(req.params.key ?? '');
      if (!storage.getChannel(key)) {
        res.status(404).json({ error: 'Channel not found.' });
        return;
      }
      const updated = storage.atomically(() =>
        storage
          .listMonitors()
          .filter(
            (m) =>
              m.source === 'ui' &&
              m.mode !== 'ARCHIVED' &&
              !m.channels.includes(key),
          )
          .map((m) =>
            storage.updateMonitor(m.key, {
              name: m.name,
              config: m.config,
              intervalSeconds: m.intervalSeconds,
              failureThreshold: m.failureThreshold,
              recoveryThreshold: m.recoveryThreshold,
              project: m.project,
              group: m.group,
              publishedOnStatusPage: m.publishedOnStatusPage,
              channels: [...m.channels, key],
            }),
          ),
      );
      const views = updated.map((m) => buildMonitorView(storage, m));
      for (const view of views) broadcastPrivate('monitorUpdated', view);
      res.json({ monitors: views });
    },
  );

  app.post(
    '/api/resolve-address',
    requireAuth,
    requireBrowserOrigin,
    requireNotDemo,
    async (req, res, next) => {
      try {
        const address = (req.body as { url?: unknown } | undefined)?.url;
        if (typeof address !== 'string' || !/^https?:\/\//i.test(address)) {
          res.status(400).json({ error: 'url must be an HTTP address.' });
          return;
        }
        if (!URL.canParse(address)) {
          res.status(400).json({ error: 'url must be an HTTP address.' });
          return;
        }
        res.json({ url: await resolveAddress(address) });
      } catch (error) {
        next(error);
      }
    },
  );

  app.get('/metrics', requireAuth, (_req, res) => {
    res.setHeader('Content-Type', METRICS_CONTENT_TYPE);
    res.send(renderMetrics(storage, version));
  });

  app.get('/api/telemetry', requireAuth, (_req, res) => {
    res.json(
      buildTelemetryView(
        storage,
        engine,
        retention,
        version,
        lastCheckpointStatus,
      ),
    );
  });

  app.get('/api/events', requireAuth, (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
    privateSse.add(res);
    writeSseEvent(res, 'ready', {
      nowEpoch: Math.floor(Date.now() / 1000),
    });
    req.on('close', () => {
      privateSse.delete(res);
    });
  });

  if (headless) {
    app.get('/status', publicLimiter.middleware('status-json'), (_req, res) => {
      res.json(buildPublicStatusView(storage));
    });
  } else if (existsSync(join(clientDistDir, 'index.html'))) {
    // Asset names change with their content, so browsers may keep them for good.
    const assetsDir = join(clientDistDir, 'assets');
    if (existsSync(assetsDir)) app.use('/assets', gzipAssets(assetsDir));
    app.use(
      '/assets',
      express.static(assetsDir, {
        immutable: true,
        maxAge: '1y',
      }),
    );
    app.use(express.static(clientDistDir, { index: false }));
    app.get(
      [
        '/',
        '/monitors',
        '/compare',
        '/incidents',
        '/settings',
        '/status',
        '/login',
      ],
      (_req, res) => {
        res.sendFile(join(clientDistDir, 'index.html'));
      },
    );
  }

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  app.use((err: unknown, _req: Request, res: Response, _next: () => void) => {
    if (err instanceof StorageError) {
      const status =
        err.code === 'MONITOR_NOT_FOUND' ||
        err.code === 'CHANNEL_NOT_FOUND' ||
        err.code === 'OUTBOX_NOT_FOUND'
          ? 404
          : err.code === 'CONSTRAINT_VIOLATION' ||
              err.code === 'SOURCE_CONFLICT'
            ? 409
            : 400;
      res.status(status).json({ error: err.message, code: err.code });
      return;
    }
    if (err instanceof SyntaxError) {
      res.status(400).json({ error: 'Malformed JSON request body.' });
      return;
    }
    res.status(500).json({ error: 'Internal server error.' });
  });

  const closeServer = () => {
    clearInterval(keepaliveTimer);
    engine.off('check', onCheck);
    engine.off('stateChange', onStateChange);
    engine.off('incidentOpened', onIncidentOpened);
    engine.off('incidentResolved', onIncidentResolved);
    engine.off('maintenance', onMaintenance);
    notifier.off('updated', onOutboxUpdated);
    for (const client of privateSse) client.end();
    for (const client of publicSse) client.end();
    privateSse.clear();
    publicSse.clear();
  };

  return { app, closeServer };
}
