// Enforces session cookie auth, timing-safe API tokens, and same-Origin browser mutation checks.
import type { Request, Response } from 'express';
import { timingSafeTokenEqual } from '../core/crypto.ts';
import type { KoruDatabase } from '../core/db.ts';
import type { StoredUser } from '../shared/storageTypes.ts';

export const SESSION_COOKIE_NAME = 'koru_session';

export type AuthContext = {
  readonly user:
    | StoredUser
    | { readonly username: 'api-token'; readonly role: 'admin' };
  readonly method: 'session' | 'token';
  readonly sessionToken?: string;
};

export function parseCookieHeader(
  header: string | undefined,
): Record<string, string> {
  const result: Record<string, string> = {};
  if (!header) return result;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const name = part.slice(0, eq).trim();
    const rawValue = part.slice(eq + 1).trim();
    if (!name || !rawValue) continue;
    try {
      result[name] = decodeURIComponent(rawValue);
    } catch {
      result[name] = rawValue;
    }
  }
  return result;
}

export function authenticateRequest(
  req: Request,
  storage: Pick<KoruDatabase, 'getSessionUser'>,
  apiToken: string | undefined,
): AuthContext | undefined {
  const authHeader = req.get('authorization');
  if (authHeader && apiToken) {
    const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
    if (match?.[1] && timingSafeTokenEqual(match[1], apiToken)) {
      return {
        user: { username: 'api-token', role: 'admin' },
        method: 'token',
      };
    }
    return undefined;
  }
  const cookies = parseCookieHeader(req.get('cookie'));
  const sessionToken = cookies[SESSION_COOKIE_NAME];
  if (!sessionToken) return undefined;
  const user = storage.getSessionUser(sessionToken);
  if (!user) return undefined;
  return { user, method: 'session', sessionToken };
}

export function isSameOriginRequest(
  req: Request,
  allowedOrigins?: ReadonlySet<string>,
): boolean {
  const origin = req.get('origin');
  if (!origin) return false;
  if (allowedOrigins?.has(origin)) return true;
  const host = req.get('host');
  if (!host) return false;
  try {
    const parsed = new URL(origin);
    return (
      parsed.host === host &&
      (parsed.protocol === `${req.protocol}:` ||
        parsed.protocol === 'https:' ||
        parsed.protocol === 'http:')
    );
  } catch {
    return false;
  }
}

export function serializeSessionCookie(
  token: string,
  options: { readonly maxAgeSeconds: number; readonly secure: boolean },
): string {
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    `Max-Age=${options.maxAgeSeconds}`,
  ];
  if (options.secure) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

export function clearSessionCookie(res: Response, secure: boolean): void {
  res.setHeader(
    'Set-Cookie',
    serializeSessionCookie('', { maxAgeSeconds: 0, secure }),
  );
}
