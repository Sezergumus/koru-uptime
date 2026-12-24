// Typed HTTP and SSE client helpers for connecting the React workspace to koru serve.
import type { MonitorMode } from '../shared/storageTypes.ts';
import type {
  ClientIncident,
  ClientMonitor,
  EngineTelemetry,
  NotificationChannel,
  OutboxEntry,
  PublicStatusSnapshot,
} from './types.ts';

export type SessionInfo =
  | { readonly mode: 'preview' }
  | {
      readonly mode: 'live';
      readonly authenticated: boolean;
      readonly user?: { readonly username: string; readonly role: 'admin' };
      readonly demoMode: boolean;
      readonly setupRequired: boolean;
    };

export type WorkspacePayload = {
  readonly monitors: readonly ClientMonitor[];
  readonly incidents: readonly ClientIncident[];
  readonly channels: readonly NotificationChannel[];
  readonly outbox: readonly OutboxEntry[];
  readonly telemetry: EngineTelemetry;
  readonly nowEpoch: number;
  readonly demoMode: boolean;
};

export class ApiError extends Error {
  readonly status: number;
  readonly code: string | undefined;

  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    credentials: 'same-origin',
    ...init,
    headers: {
      accept: 'application/json',
      ...(init?.body ? { 'content-type': 'application/json' } : {}),
      ...init?.headers,
    },
  });
  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.includes('application/json')) {
    throw new ApiError(response.status, 'Non-JSON server response.');
  }
  const body = (await response.json()) as T & { error?: string; code?: string };
  if (!response.ok) {
    throw new ApiError(
      response.status,
      body.error ?? `Request failed (HTTP ${response.status}).`,
      body.code,
    );
  }
  return body;
}

export async function fetchSession(): Promise<SessionInfo> {
  try {
    const response = await fetch('/api/auth/session', {
      credentials: 'same-origin',
      headers: { accept: 'application/json' },
    });
    const contentType = response.headers.get('content-type') ?? '';
    if (!response.ok || !contentType.includes('application/json')) {
      return { mode: 'preview' };
    }
    const data = (await response.json()) as {
      authenticated: boolean;
      user?: { username: string; role: 'admin' };
      demoMode: boolean;
      setupRequired: boolean;
    };
    return { mode: 'live', ...data };
  } catch {
    return { mode: 'preview' };
  }
}

export function loginApi(username: string, password: string) {
  return requestJson<{
    authenticated: boolean;
    user: { username: string; role: 'admin' };
  }>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username, password }),
  });
}

export function logoutApi() {
  return requestJson<{ ok: boolean }>('/api/auth/logout', {
    method: 'POST',
  });
}

export function fetchWorkspaceApi() {
  return requestJson<WorkspacePayload>('/api/workspace');
}

export function fetchPublicStatusApi() {
  return requestJson<PublicStatusSnapshot>('/api/public/status');
}

export function createMonitorApi(payload: unknown) {
  return requestJson<{ monitor: ClientMonitor; heartbeatToken?: string }>(
    '/api/monitors',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
  );
}

export function updateMonitorApi(key: string, payload: unknown) {
  return requestJson<{ monitor: ClientMonitor }>(
    `/api/monitors/${encodeURIComponent(key)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
    },
  );
}

export function setMonitorModeApi(key: string, mode: MonitorMode) {
  return requestJson<{ monitor: ClientMonitor }>(
    `/api/monitors/${encodeURIComponent(key)}/mode`,
    {
      method: 'POST',
      body: JSON.stringify({ mode }),
    },
  );
}

export function setMonitorPublishedApi(key: string, published: boolean) {
  return requestJson<{ monitor: ClientMonitor }>(
    `/api/monitors/${encodeURIComponent(key)}/publish`,
    {
      method: 'POST',
      body: JSON.stringify({ published }),
    },
  );
}

export function runMonitorCheckApi(key: string) {
  return requestJson<{ ok: boolean; triggered: boolean }>(
    `/api/monitors/${encodeURIComponent(key)}/check`,
    {
      method: 'POST',
    },
  );
}

export function triggerTestChannelApi(key: string) {
  return requestJson<{ ok: boolean }>(
    `/api/channels/${encodeURIComponent(key)}/test`,
    {
      method: 'POST',
    },
  );
}

export function createChannelApi(payload: unknown) {
  return requestJson<{ channel: NotificationChannel }>('/api/channels', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function attachChannelApi(key: string) {
  return requestJson<{ monitors: ClientMonitor[] }>(
    `/api/channels/${encodeURIComponent(key)}/attach`,
    { method: 'POST' },
  );
}

export function resolveAddressApi(url: string) {
  return requestJson<{ url: string }>('/api/resolve-address', {
    method: 'POST',
    body: JSON.stringify({ url }),
  });
}

export function deleteChannelApi(key: string) {
  return requestJson<{ ok: boolean }>(
    `/api/channels/${encodeURIComponent(key)}`,
    {
      method: 'DELETE',
    },
  );
}

export function purgeMonitorHistoryApi(key: string) {
  return requestJson<{ ok: boolean }>(
    `/api/monitors/${encodeURIComponent(key)}/history`,
    {
      method: 'DELETE',
    },
  );
}
