// Delivers durable notification outbox entries via console, signed webhooks, and lazy-loaded SMTP.
import { createHmac } from 'node:crypto';
import { EventEmitter } from 'node:events';
import type {
  OutboxPayload,
  StoredChannel,
  StoredMonitor,
  StoredOutboxEntry,
} from '../shared/storageTypes.ts';
import type { Monitor, ResolvedHttpMonitor } from '../shared/types.ts';
import { hasEnvReference } from './crypto.ts';
import type { KoruDatabase } from './db.ts';
import { type Runtime, systemRuntime } from './runtime.ts';
import { StorageError } from './storageError.ts';

const RETRY_DELAYS_SECONDS = [
  5, 15, 45, 120, 300, 600, 1800, 3600, 3600, 3600,
] as const;
const MAX_ATTEMPTS = RETRY_DELAYS_SECONDS.length;
const DELIVERY_TIMEOUT_MS = 10_000;

export type NotifierStorage = Pick<
  KoruDatabase,
  | 'assertOwned'
  | 'getChannel'
  | 'getSecret'
  | 'listDueOutbox'
  | 'markOutboxDelivered'
  | 'markOutboxRetry'
>;

export type SmtpSendRequest = {
  readonly host: string;
  readonly port: number;
  readonly secure: boolean;
  readonly from: string;
  readonly to: readonly string[];
  readonly username?: string;
  readonly password?: string;
  readonly subject: string;
  readonly text: string;
};

export type NotifierDependencies = {
  readonly secretKey?: Buffer;
  readonly demoMode?: boolean;
  readonly pollIntervalMs?: number;
  readonly runtime?: Runtime;
  readonly consoleWriter?: { write(chunk: string): unknown };
  readonly fetchFn?: typeof fetch;
  readonly telegramBaseUrl?: string;
  readonly smtpSender?: (request: SmtpSendRequest) => Promise<void>;
};

export type NotifierEvents = {
  updated: [StoredOutboxEntry];
  error: [Error];
};

function sanitizeDeliveryError(cause: unknown): string {
  if (cause instanceof StorageError) return cause.message;
  if (cause instanceof Error) {
    if (cause.name === 'TimeoutError' || cause.name === 'AbortError') {
      return 'Notification delivery timed out.';
    }
    if (cause.message.startsWith('Webhook returned HTTP ')) {
      return cause.message;
    }
    if (cause.message.startsWith('SMTP ')) {
      return cause.message;
    }
  }
  return 'Notification delivery failed.';
}

async function defaultSmtpSender(request: SmtpSendRequest): Promise<void> {
  const nodemailer = await import('nodemailer');
  const transport = nodemailer.createTransport({
    host: request.host,
    port: request.port,
    secure: request.secure,
    ...(request.username !== undefined && request.password !== undefined
      ? { auth: { user: request.username, pass: request.password } }
      : {}),
    connectionTimeout: DELIVERY_TIMEOUT_MS,
    greetingTimeout: DELIVERY_TIMEOUT_MS,
    socketTimeout: DELIVERY_TIMEOUT_MS,
  });
  try {
    await transport.sendMail({
      from: request.from,
      to: [...request.to],
      subject: request.subject,
      text: request.text,
    });
  } catch {
    throw new Error('SMTP delivery failed.');
  } finally {
    transport.close();
  }
}

export function resolveRuntimeMonitor(
  storage: Pick<KoruDatabase, 'getSecret'>,
  monitor: StoredMonitor,
  secretKey?: Buffer,
): Monitor {
  if (monitor.config.type !== 'HTTP') {
    if (monitor.config.type === 'HEARTBEAT') {
      throw new StorageError(
        'INVALID_INPUT',
        'Heartbeat monitors do not run active probes.',
      );
    }
    return monitor.config;
  }
  let url = monitor.config.url;
  const needsUrlSecret = hasEnvReference(url);
  const needsHeaderSecret = monitor.config.headerRefs !== undefined;
  if (!needsUrlSecret && !needsHeaderSecret) {
    return monitor.config;
  }
  if (!secretKey) {
    throw new StorageError(
      'SECRET_KEY_INVALID',
      'KORU_SECRET_KEY is required to decrypt monitor secrets.',
    );
  }
  if (needsUrlSecret) {
    const decryptedUrl = storage.getSecret(
      'monitor',
      monitor.key,
      'url',
      secretKey,
    );
    if (!decryptedUrl) {
      throw new StorageError(
        'SECRET_DECRYPT_FAILED',
        'Encrypted URL secret is missing for monitor.',
      );
    }
    url = decryptedUrl;
  }
  let headers: Record<string, string> | undefined;
  if (needsHeaderSecret) {
    const raw = storage.getSecret('monitor', monitor.key, 'headers', secretKey);
    if (!raw) {
      throw new StorageError(
        'SECRET_DECRYPT_FAILED',
        'Encrypted header secret is missing for monitor.',
      );
    }
    headers = JSON.parse(raw) as Record<string, string>;
  }
  const resolved: ResolvedHttpMonitor = {
    ...monitor.config,
    url,
    ...(headers ? { headers } : {}),
  };
  return resolved;
}

export class NotificationDispatcher extends EventEmitter<NotifierEvents> {
  private readonly storage: NotifierStorage;
  private readonly secretKey: Buffer | undefined;
  private readonly demoMode: boolean;
  private readonly pollIntervalMs: number;
  private readonly runtime: Runtime;
  private readonly consoleWriter: { write(chunk: string): unknown };
  private readonly fetchFn: typeof fetch;
  private readonly telegramBaseUrl: string;
  private readonly smtpSender: (request: SmtpSendRequest) => Promise<void>;
  private readonly abortController = new AbortController();
  private timer: (() => void) | undefined;
  private activeDrain: Promise<void> | undefined;
  private wakeRequested = false;
  private stopped = false;

  constructor(storage: NotifierStorage, deps: NotifierDependencies = {}) {
    super();
    this.storage = storage;
    this.secretKey = deps.secretKey;
    this.demoMode = deps.demoMode ?? false;
    this.pollIntervalMs = deps.pollIntervalMs ?? 2000;
    this.runtime = deps.runtime ?? systemRuntime;
    this.consoleWriter = deps.consoleWriter ?? process.stdout;
    this.fetchFn = deps.fetchFn ?? fetch;
    this.telegramBaseUrl = (
      deps.telegramBaseUrl ?? 'https://api.telegram.org'
    ).replace(/\/+$/, '');
    this.smtpSender = deps.smtpSender ?? defaultSmtpSender;
  }

  start(): void {
    if (this.stopped || this.timer) return;
    this.scheduleNext();
  }

  wake(): void {
    if (this.stopped) return;
    this.wakeRequested = true;
    if (!this.activeDrain) {
      void this.runDrain();
    }
  }

  async stop(): Promise<void> {
    if (this.stopped) return;
    this.stopped = true;
    this.timer?.();
    this.timer = undefined;
    this.abortController.abort();
    await this.activeDrain?.catch(() => undefined);
  }

  async deliverChannelTest(channelKey: string): Promise<void> {
    if (this.demoMode) {
      throw new StorageError(
        'INVALID_INPUT',
        'Notifications are disabled in demo mode.',
      );
    }
    this.storage.assertOwned();
    const channel = this.storage.getChannel(channelKey);
    if (!channel) {
      throw new StorageError(
        'CHANNEL_NOT_FOUND',
        'Notification channel was not found.',
      );
    }
    const now = this.runtime.wallTime();
    const payload: OutboxPayload = {
      monitorKey: 'koru-test',
      monitorName: 'Koru Test Notification',
      monitorType: 'HTTP',
      transition: 'INCIDENT_OPENED',
      incidentId: 0,
      firstFailureAt: now,
      confirmedAt: now,
      resolvedAt: null,
      resolutionReason: null,
      errorCode: 'HTTP_STATUS',
      statusCode: 503,
      daysRemaining: null,
    };
    await this.deliverToChannel(
      channel,
      `test:${channel.key}:${now}`,
      'INCIDENT_OPENED',
      payload,
    );
  }

  async deliverDue(now = this.runtime.wallTime()): Promise<{
    delivered: number;
    retried: number;
    failed: number;
  }> {
    if (this.demoMode || this.stopped) {
      return { delivered: 0, retried: 0, failed: 0 };
    }
    this.storage.assertOwned();
    const due = this.storage.listDueOutbox(now, 20);
    let delivered = 0;
    let retried = 0;
    let failed = 0;
    for (const entry of due) {
      if (this.stopped) break;
      this.storage.assertOwned();
      const channel = this.storage.getChannel(entry.channelKey);
      if (!channel || !channel.enabled) {
        const updated = this.storage.markOutboxRetry(
          entry.id,
          MAX_ATTEMPTS,
          null,
          'FAILED',
          'Notification channel is missing or disabled.',
          now,
        );
        failed++;
        this.emit('updated', updated);
        continue;
      }
      try {
        await this.deliverToChannel(
          channel,
          entry.idempotencyKey,
          entry.transition,
          entry.payload,
        );
        const updated = this.storage.markOutboxDelivered(
          entry.id,
          Math.max(now, entry.createdAt, this.runtime.wallTime()),
        );
        delivered++;
        this.emit('updated', updated);
      } catch (cause) {
        if (this.stopped) break;
        const attempts = entry.attempts + 1;
        const attemptAt = Math.max(
          now,
          entry.createdAt,
          this.runtime.wallTime(),
        );
        const isTerminal = attempts >= MAX_ATTEMPTS;
        const delay =
          RETRY_DELAYS_SECONDS[
            Math.min(attempts - 1, RETRY_DELAYS_SECONDS.length - 1)
          ] ?? 3600;
        const updated = this.storage.markOutboxRetry(
          entry.id,
          attempts,
          isTerminal ? null : attemptAt + delay,
          isTerminal ? 'FAILED' : 'RETRYING',
          sanitizeDeliveryError(cause),
          attemptAt,
        );
        if (isTerminal) {
          failed++;
        } else {
          retried++;
        }
        this.emit('updated', updated);
      }
    }
    return { delivered, retried, failed };
  }

  private scheduleNext(): void {
    if (this.stopped) return;
    this.timer?.();
    this.timer = this.runtime.setTimer(() => {
      this.timer = undefined;
      void this.runDrain();
    }, this.pollIntervalMs);
  }

  private async runDrain(): Promise<void> {
    if (this.activeDrain || this.stopped) return;
    this.activeDrain = (async () => {
      do {
        this.wakeRequested = false;
        try {
          await this.deliverDue();
        } catch (cause) {
          if (!this.stopped) {
            this.emit(
              'error',
              cause instanceof Error ? cause : new Error(String(cause)),
            );
          }
        }
      } while (this.wakeRequested && !this.stopped);
    })();
    try {
      await this.activeDrain;
    } finally {
      this.activeDrain = undefined;
      if (!this.stopped) {
        this.scheduleNext();
      }
    }
  }

  private async deliverToChannel(
    channel: StoredChannel,
    idempotencyKey: string,
    transition: StoredOutboxEntry['transition'],
    payload: OutboxPayload,
  ): Promise<void> {
    switch (channel.config.type) {
      case 'CONSOLE': {
        const line = JSON.stringify({
          event: 'notification',
          channel: channel.key,
          idempotencyKey,
          transition,
          monitorKey: payload.monitorKey,
          incidentId: payload.incidentId,
          errorCode: payload.errorCode,
        });
        this.consoleWriter.write(`${line}\n`);
        return;
      }
      case 'WEBHOOK': {
        let url = channel.config.url;
        const needsKey =
          hasEnvReference(url) ||
          channel.config.hasSecret ||
          channel.config.headerRefs !== undefined;
        if (needsKey && !this.secretKey) {
          throw new StorageError(
            'SECRET_KEY_INVALID',
            'KORU_SECRET_KEY is required to decrypt webhook secrets.',
          );
        }
        if (hasEnvReference(url) && this.secretKey) {
          const decrypted = this.storage.getSecret(
            'channel',
            channel.key,
            'url',
            this.secretKey,
          );
          if (!decrypted) {
            throw new StorageError(
              'SECRET_DECRYPT_FAILED',
              'Encrypted webhook URL is missing.',
            );
          }
          url = decrypted;
        }
        let extraHeaders: Record<string, string> = {};
        if (channel.config.headerRefs && this.secretKey) {
          const rawHeaders = this.storage.getSecret(
            'channel',
            channel.key,
            'headers',
            this.secretKey,
          );
          if (!rawHeaders) {
            throw new StorageError(
              'SECRET_DECRYPT_FAILED',
              'Encrypted webhook headers are missing.',
            );
          }
          extraHeaders = JSON.parse(rawHeaders) as Record<string, string>;
        }
        const body = JSON.stringify({
          idempotencyKey,
          transition,
          payload,
        });
        const headers: Record<string, string> = {
          ...extraHeaders,
          'content-type': 'application/json',
          'user-agent': 'koru/0.1',
          'x-koru-delivery': idempotencyKey,
          'x-koru-event': transition,
        };
        if (channel.config.hasSecret && this.secretKey) {
          const secret = this.storage.getSecret(
            'channel',
            channel.key,
            'secret',
            this.secretKey,
          );
          if (!secret) {
            throw new StorageError(
              'SECRET_DECRYPT_FAILED',
              'Encrypted webhook signing secret is missing.',
            );
          }
          const sig = createHmac('sha256', secret).update(body).digest('hex');
          headers['x-koru-signature-256'] = `sha256=${sig}`;
        }
        const signal = AbortSignal.any([
          this.abortController.signal,
          AbortSignal.timeout(DELIVERY_TIMEOUT_MS),
        ]);
        const response = await this.fetchFn(url, {
          method: 'POST',
          headers,
          body,
          signal,
          redirect: 'manual',
        });
        await response.body?.cancel().catch(() => undefined);
        if (response.status < 200 || response.status >= 300) {
          throw new Error(`Webhook returned HTTP ${response.status}.`);
        }
        return;
      }
      case 'SMTP': {
        const needsKey =
          (channel.config.username !== undefined &&
            hasEnvReference(channel.config.username)) ||
          channel.config.hasPassword;
        if (needsKey && !this.secretKey) {
          throw new StorageError(
            'SECRET_KEY_INVALID',
            'KORU_SECRET_KEY is required to decrypt SMTP credentials.',
          );
        }
        let username = channel.config.username;
        if (username && hasEnvReference(username) && this.secretKey) {
          username = this.storage.getSecret(
            'channel',
            channel.key,
            'username',
            this.secretKey,
          );
        }
        let password: string | undefined;
        if (channel.config.hasPassword && this.secretKey) {
          password = this.storage.getSecret(
            'channel',
            channel.key,
            'password',
            this.secretKey,
          );
          if (!password) {
            throw new StorageError(
              'SECRET_DECRYPT_FAILED',
              'Encrypted SMTP password is missing.',
            );
          }
        }
        const stateLabel =
          transition === 'INCIDENT_OPENED' ? 'DOWN' : 'RESOLVED';
        const subject = `[Koru] ${stateLabel}: ${payload.monitorName} (${payload.monitorKey})`;
        const lines = [
          `Monitor: ${payload.monitorName} (${payload.monitorKey})`,
          `Type: ${payload.monitorType}`,
          `Transition: ${transition}`,
          `Incident ID: ${payload.incidentId}`,
          `Confirmed at: ${new Date(payload.confirmedAt * 1000).toISOString()}`,
          ...(payload.resolvedAt !== null
            ? [
                `Resolved at: ${new Date(payload.resolvedAt * 1000).toISOString()}`,
              ]
            : []),
          ...(payload.errorCode ? [`Error code: ${payload.errorCode}`] : []),
          ...(payload.statusCode !== null
            ? [`HTTP status: ${payload.statusCode}`]
            : []),
          `Idempotency key: ${idempotencyKey}`,
        ];
        await this.smtpSender({
          host: channel.config.host,
          port: channel.config.port,
          secure: channel.config.secure,
          from: channel.config.from,
          to: channel.config.to,
          ...(username === undefined ? {} : { username }),
          ...(password === undefined ? {} : { password }),
          subject,
          text: `${lines.join('\n')}\n`,
        });
        return;
      }
      case 'TELEGRAM': {
        if (!this.secretKey) {
          throw new StorageError(
            'SECRET_KEY_INVALID',
            'KORU_SECRET_KEY is required to decrypt Telegram bot token.',
          );
        }
        const botToken = this.storage.getSecret(
          'channel',
          channel.key,
          'bot_token',
          this.secretKey,
        );
        if (!botToken) {
          throw new StorageError(
            'SECRET_DECRYPT_FAILED',
            'Encrypted Telegram bot token is missing.',
          );
        }
        const isDown = transition === 'INCIDENT_OPENED';
        const lines = [
          `${isDown ? 'DOWN' : 'RESOLVED'}: ${payload.monitorName} (${payload.monitorKey})`,
          `Type: ${payload.monitorType} · Incident #${payload.incidentId}`,
          ...(payload.errorCode ? [`Reason: ${payload.errorCode}`] : []),
          ...(payload.statusCode !== null
            ? [`HTTP Status: ${payload.statusCode}`]
            : []),
          `Time: ${new Date((payload.resolvedAt ?? payload.confirmedAt) * 1000).toISOString()}`,
        ];
        const signal = AbortSignal.any([
          this.abortController.signal,
          AbortSignal.timeout(DELIVERY_TIMEOUT_MS),
        ]);
        const response = await this.fetchFn(
          `${this.telegramBaseUrl}/bot${encodeURIComponent(botToken)}/sendMessage`,
          {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'user-agent': 'koru/0.1',
            },
            body: JSON.stringify({
              chat_id: channel.config.chatId,
              text: lines.join('\n'),
              disable_web_page_preview: true,
            }),
            signal,
            redirect: 'manual',
          },
        );
        await response.body?.cancel().catch(() => undefined);
        if (response.status < 200 || response.status >= 300) {
          throw new Error(`Webhook returned HTTP ${response.status}.`);
        }
        return;
      }
      case 'SLACK':
      case 'DISCORD': {
        let url = channel.config.url;
        if (channel.config.hasEncryptedUrl || hasEnvReference(url)) {
          if (!this.secretKey) {
            throw new StorageError(
              'SECRET_KEY_INVALID',
              `KORU_SECRET_KEY is required to decrypt ${channel.config.type} webhook URL.`,
            );
          }
          const decrypted = this.storage.getSecret(
            'channel',
            channel.key,
            'url',
            this.secretKey,
          );
          if (!decrypted) {
            throw new StorageError(
              'SECRET_DECRYPT_FAILED',
              `Encrypted ${channel.config.type} webhook URL is missing.`,
            );
          }
          url = decrypted;
        }
        const isDown = transition === 'INCIDENT_OPENED';
        const title = `[Koru] ${isDown ? 'DOWN' : 'RESOLVED'}: ${payload.monitorName} (${payload.monitorKey})`;
        const summary = [
          `Type: ${payload.monitorType}`,
          `Incident #${payload.incidentId}`,
          ...(payload.errorCode ? [`Code: ${payload.errorCode}`] : []),
          ...(payload.statusCode !== null
            ? [`HTTP: ${payload.statusCode}`]
            : []),
        ].join(' · ');
        const payloadBody =
          channel.config.type === 'SLACK'
            ? {
                text: `${title}\n${summary}`,
                attachments: [
                  {
                    color: isDown ? '#EF4444' : '#10B981',
                    title,
                    text: summary,
                  },
                ],
              }
            : {
                embeds: [
                  {
                    title,
                    description: summary,
                    color: isDown ? 0xef4444 : 0x10b981,
                    timestamp: new Date(
                      (payload.resolvedAt ?? payload.confirmedAt) * 1000,
                    ).toISOString(),
                  },
                ],
              };
        const signal = AbortSignal.any([
          this.abortController.signal,
          AbortSignal.timeout(DELIVERY_TIMEOUT_MS),
        ]);
        const response = await this.fetchFn(url, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'user-agent': 'koru/0.1',
          },
          body: JSON.stringify(payloadBody),
          signal,
          redirect: 'manual',
        });
        await response.body?.cancel().catch(() => undefined);
        if (response.status < 200 || response.status >= 300) {
          throw new Error(`Webhook returned HTTP ${response.status}.`);
        }
      }
    }
  }
}
