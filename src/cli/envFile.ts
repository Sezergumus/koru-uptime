// Loads optional .env files cleanly without overriding explicit process environment variables.
import { lstatSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { UsageError } from './arguments.ts';

const MAX_ENV_FILE_BYTES = 256 * 1024;
const VALID_ENV_KEY = /^[A-Za-z_][A-Za-z0-9_]*$/;

function decodeDoubleQuoted(raw: string): string {
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch !== '\\' || i + 1 >= raw.length) {
      out += ch;
      continue;
    }
    const next = raw[i + 1];
    i += 1;
    switch (next) {
      case 'n':
        out += '\n';
        break;
      case 'r':
        out += '\r';
        break;
      case 't':
        out += '\t';
        break;
      case '"':
        out += '"';
        break;
      case '\\':
        out += '\\';
        break;
      default:
        out += `\\${next}`;
        break;
    }
  }
  return out;
}

function stripUnquotedComment(raw: string): string {
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] === '#' && (i === 0 || /\s/.test(raw[i - 1] ?? ''))) {
      break;
    }
    out += raw[i];
  }
  return out.trim();
}

export function parseEnvContent(text: string): Record<string, string> {
  const result: Record<string, string> = {};
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      continue;
    }
    const withoutExport = trimmed.startsWith('export ')
      ? trimmed.slice(7).trimStart()
      : trimmed;
    const eqIndex = withoutExport.indexOf('=');
    if (eqIndex <= 0) {
      throw new UsageError(
        'Invalid .env line format. Expected KEY=VALUE entries.',
      );
    }
    const key = withoutExport.slice(0, eqIndex).trim();
    if (!VALID_ENV_KEY.test(key)) {
      throw new UsageError(
        `Invalid environment variable name "${key}" in .env.`,
      );
    }
    const rawValue = withoutExport.slice(eqIndex + 1).trimStart();
    if (rawValue.startsWith('"')) {
      const closing = rawValue.indexOf('"', 1);
      let endIdx = -1;
      for (let i = 1; i < rawValue.length; i++) {
        if (rawValue[i] === '\\') {
          i += 1;
          continue;
        }
        if (rawValue[i] === '"') {
          endIdx = i;
          break;
        }
      }
      if (endIdx === -1 && closing === -1) {
        throw new UsageError(`Unterminated quoted value for "${key}" in .env.`);
      }
      const tail = rawValue.slice(endIdx + 1).trim();
      if (tail && !tail.startsWith('#')) {
        throw new UsageError(
          `Unexpected characters after quoted value for "${key}" in .env.`,
        );
      }
      result[key] = decodeDoubleQuoted(rawValue.slice(1, endIdx));
    } else if (rawValue.startsWith("'")) {
      const endIdx = rawValue.indexOf("'", 1);
      if (endIdx === -1) {
        throw new UsageError(
          `Unterminated single-quoted value for "${key}" in .env.`,
        );
      }
      const tail = rawValue.slice(endIdx + 1).trim();
      if (tail && !tail.startsWith('#')) {
        throw new UsageError(
          `Unexpected characters after quoted value for "${key}" in .env.`,
        );
      }
      result[key] = rawValue.slice(1, endIdx);
    } else {
      result[key] = stripUnquotedComment(rawValue);
    }
  }
  return result;
}

export function resolveCommandEnvironment(options: {
  readonly envFile?: string | undefined;
  readonly hasExplicitEnvFile?: boolean;
  readonly injectedEnvironment?: NodeJS.ProcessEnv | undefined;
  readonly cwd?: string;
}): NodeJS.ProcessEnv {
  const baseEnv = options.injectedEnvironment ?? process.env;
  const explicit = Boolean(
    options.hasExplicitEnvFile ||
      (typeof options.envFile === 'string' && options.envFile !== ''),
  );

  // Tests that inject a synthetic environment object stay isolated unless --env-file is explicit.
  if (options.injectedEnvironment !== undefined && !explicit) {
    return options.injectedEnvironment;
  }

  const candidate = resolve(
    options.cwd ?? process.cwd(),
    options.envFile && options.envFile !== '' ? options.envFile : '.env',
  );

  let stat: ReturnType<typeof lstatSync>;
  try {
    stat = lstatSync(candidate);
  } catch {
    if (explicit) {
      throw new UsageError(
        'Unable to read the specified --env-file. Check its path and permissions.',
      );
    }
    return baseEnv;
  }

  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new UsageError(
      'Environment file must be a regular file, not a symlink or directory.',
    );
  }
  if (stat.size > MAX_ENV_FILE_BYTES) {
    throw new UsageError('Environment file must not exceed 256 KiB.');
  }

  let parsed: Record<string, string>;
  try {
    const raw = readFileSync(candidate);
    const text = new TextDecoder('utf-8', { fatal: true }).decode(raw);
    parsed = parseEnvContent(text);
  } catch (error) {
    if (error instanceof UsageError) throw error;
    throw new UsageError('Unable to decode environment file as UTF-8.');
  }

  const merged: NodeJS.ProcessEnv = { ...parsed };
  for (const [key, value] of Object.entries(baseEnv)) {
    if (value !== undefined) {
      merged[key] = value;
    }
  }
  return merged;
}
