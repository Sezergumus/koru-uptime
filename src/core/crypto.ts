// Provides AES-256-GCM secret envelopes, scrypt password hashing, timing-safe token checks, and env template helpers.
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from 'node:crypto';
import { StorageError } from './storageError.ts';

export const SECRET_KEY_BYTES = 32;
const NONCE_BYTES = 12;
const AUTH_TAG_BYTES = 16;
const ENVELOPE_VERSION = 'v1';
const SCRYPT_PARAMS = { N: 16_384, r: 8, p: 1 } as const;
const SCRYPT_KEY_BYTES = 64;
const VALID_ENV_REF = /\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g;
const ANY_DOLLAR_BRACE = /\$\{[^}]*\}|\$\{[^}]*$/g;

export function parseSecretKey(raw: string | undefined): Buffer {
  if (typeof raw !== 'string') {
    throw new StorageError(
      'SECRET_KEY_INVALID',
      'KORU_SECRET_KEY is required and must be a base64-encoded 32-byte key.',
    );
  }
  const trimmed = raw.trim();
  if (!trimmed || trimmed !== raw || !/^[A-Za-z0-9+/]+={0,2}$/.test(trimmed)) {
    throw new StorageError(
      'SECRET_KEY_INVALID',
      'KORU_SECRET_KEY must be a base64-encoded 32-byte key.',
    );
  }
  const decoded = Buffer.from(trimmed, 'base64');
  if (
    decoded.byteLength !== SECRET_KEY_BYTES ||
    decoded.toString('base64') !== trimmed
  ) {
    throw new StorageError(
      'SECRET_KEY_INVALID',
      'KORU_SECRET_KEY must decode to exactly 32 bytes.',
    );
  }
  return decoded;
}

export function encryptSecret(
  plaintext: string,
  key: Buffer,
  aad: string,
): string {
  if (key.byteLength !== SECRET_KEY_BYTES) {
    throw new StorageError(
      'SECRET_KEY_INVALID',
      'Encryption key must be 32 bytes.',
    );
  }
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(Buffer.from(aad, 'utf8'));
  const ciphertext = Buffer.concat([
    cipher.update(plaintext, 'utf8'),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return `${ENVELOPE_VERSION}:${nonce.toString('base64')}:${tag.toString('base64')}:${ciphertext.toString('base64')}`;
}

export function decryptSecret(
  envelope: string,
  key: Buffer,
  aad: string,
): string {
  if (key.byteLength !== SECRET_KEY_BYTES) {
    throw new StorageError(
      'SECRET_KEY_INVALID',
      'Decryption key must be 32 bytes.',
    );
  }
  const parts = envelope.split(':');
  if (parts.length !== 4 || parts[0] !== ENVELOPE_VERSION) {
    throw new StorageError(
      'SECRET_DECRYPT_FAILED',
      'Encrypted secret envelope has an unsupported format.',
    );
  }
  const nonce = Buffer.from(parts[1] ?? '', 'base64');
  const tag = Buffer.from(parts[2] ?? '', 'base64');
  const ciphertext = Buffer.from(parts[3] ?? '', 'base64');
  if (nonce.byteLength !== NONCE_BYTES || tag.byteLength !== AUTH_TAG_BYTES) {
    throw new StorageError(
      'SECRET_DECRYPT_FAILED',
      'Encrypted secret envelope metadata is invalid.',
    );
  }
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, nonce);
    decipher.setAAD(Buffer.from(aad, 'utf8'));
    decipher.setAuthTag(tag);
    return Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]).toString('utf8');
  } catch (cause) {
    throw new StorageError(
      'SECRET_DECRYPT_FAILED',
      'Unable to decrypt stored secret with the active KORU_SECRET_KEY.',
      { cause },
    );
  }
}

export function hashPassword(password: string): string {
  if (password.length < 8 || password.length > 256) {
    throw new StorageError(
      'INVALID_INPUT',
      'Password must be between 8 and 256 characters.',
    );
  }
  const salt = randomBytes(16);
  const derived = scryptSync(password, salt, SCRYPT_KEY_BYTES, SCRYPT_PARAMS);
  return `scrypt$v1$${salt.toString('base64')}$${derived.toString('base64')}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split('$');
  if (parts.length !== 4 || parts[0] !== 'scrypt' || parts[1] !== 'v1') {
    return false;
  }
  const salt = Buffer.from(parts[2] ?? '', 'base64');
  const expected = Buffer.from(parts[3] ?? '', 'base64');
  if (salt.byteLength !== 16 || expected.byteLength !== SCRYPT_KEY_BYTES) {
    return false;
  }
  const actual = scryptSync(password, salt, SCRYPT_KEY_BYTES, SCRYPT_PARAMS);
  return timingSafeEqual(actual, expected);
}

export function generateToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export function timingSafeTokenEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  if (left.byteLength !== right.byteLength || left.byteLength === 0) {
    return false;
  }
  return timingSafeEqual(left, right);
}

export function hasEnvReference(value: string): boolean {
  VALID_ENV_REF.lastIndex = 0;
  return VALID_ENV_REF.test(value);
}

export function hasInvalidEnvSyntax(value: string): boolean {
  const matches = value.match(ANY_DOLLAR_BRACE);
  if (!matches) return false;
  return matches.some((token) => !/^\$\{[A-Za-z_][A-Za-z0-9_]*\}$/.test(token));
}

export function findEnvReferences(value: string): string[] {
  const names: string[] = [];
  for (const match of value.matchAll(VALID_ENV_REF)) {
    const name = match[1];
    if (name) names.push(name);
  }
  return names;
}

export function resolveEnvTemplate(
  value: string,
  env: NodeJS.ProcessEnv = process.env,
): string {
  if (hasInvalidEnvSyntax(value)) {
    throw new StorageError(
      'INVALID_INPUT',
      'Environment reference syntax must use ${NAME}.',
    );
  }
  return value.replace(VALID_ENV_REF, (_full, name: string) => {
    const resolved = env[name];
    if (resolved === undefined || resolved === '') {
      throw new StorageError(
        'ENV_REFERENCE_UNRESOLVED',
        `Environment variable ${name} is not set or empty.`,
      );
    }
    return resolved;
  });
}

export function redactHeartbeatUrl(path: string): string {
  return path.replace(/^(\/api\/heartbeat\/)([^/?#]+)(.*)$/, '$1[REDACTED]$3');
}
