// Implements operational CLI commands: backup, unlock, rotate-key, and purge-history.
import { chmodSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { parseSecretKey } from '../core/crypto.ts';
import { openDatabase } from '../core/db.ts';
import { unlockEngineDirectory } from '../core/engineLock.ts';
import { StorageError } from '../core/storageError.ts';
import { UsageError } from './arguments.ts';
import { resolveCommandEnvironment } from './envFile.ts';
import { DEFAULT_DATA_DIRECTORY } from './run.ts';

function safeCliError(error: unknown): string {
  if (error instanceof StorageError) return error.message;
  return 'Operation failed. Check storage path, permissions, and arguments.';
}

export async function runBackup(
  args: string[],
  deps: {
    readonly stdout?: { write(chunk: string): unknown };
    readonly stderr?: { write(chunk: string): unknown };
  } = {},
): Promise<number> {
  const stdout = deps.stdout ?? process.stdout;
  const stderr = deps.stderr ?? process.stderr;
  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs({
      args,
      allowPositionals: false,
      strict: true,
      options: {
        'data-dir': { type: 'string' },
        out: { type: 'string' },
      },
    });
  } catch {
    throw new UsageError('Invalid backup options. Run koru --help for usage.');
  }
  const out = parsed.values.out;
  if (typeof out !== 'string' || !out.trim()) {
    throw new UsageError('koru backup requires --out <file>.');
  }
  const dataDir =
    typeof parsed.values['data-dir'] === 'string' &&
    parsed.values['data-dir'] !== ''
      ? parsed.values['data-dir']
      : DEFAULT_DATA_DIRECTORY;
  const destPath = resolve(out);
  let storage: ReturnType<typeof openDatabase>;
  try {
    storage = openDatabase(dataDir);
  } catch (error) {
    stderr.write(`koru: ${safeCliError(error)}\n`);
    return 1;
  }
  try {
    if (resolve(storage.filename) === destPath) {
      stderr.write('koru: Backup destination must differ from koru.db.\n');
      return 2;
    }
    dirname(destPath);
    await storage.backupDatabase(destPath);
    try {
      chmodSync(destPath, 0o600);
    } catch {
      /* Ignore chmod errors on filesystems without POSIX modes. */
    }
    stdout.write(`Database backup written to ${destPath}.\n`);
    return 0;
  } catch (error) {
    stderr.write(`koru: ${safeCliError(error)}\n`);
    return 1;
  } finally {
    storage.close();
  }
}

export async function runUnlock(
  args: string[],
  deps: {
    readonly stdout?: { write(chunk: string): unknown };
    readonly stderr?: { write(chunk: string): unknown };
  } = {},
): Promise<number> {
  const stdout = deps.stdout ?? process.stdout;
  const stderr = deps.stderr ?? process.stderr;
  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs({
      args,
      allowPositionals: false,
      strict: true,
      options: {
        'data-dir': { type: 'string' },
        confirm: { type: 'boolean' },
        force: { type: 'boolean' },
      },
    });
  } catch {
    throw new UsageError('Invalid unlock options. Run koru --help for usage.');
  }
  const dataDir =
    typeof parsed.values['data-dir'] === 'string' &&
    parsed.values['data-dir'] !== ''
      ? parsed.values['data-dir']
      : DEFAULT_DATA_DIRECTORY;
  try {
    const result = unlockEngineDirectory(dataDir, {
      confirm: parsed.values.confirm === true,
      force: parsed.values.force === true,
    });
    if (!result.removed) {
      stdout.write('No engine.lock file is present.\n');
    } else {
      stdout.write(
        `Removed engine.lock (previous PID ${result.holder?.pid} on ${result.holder?.hostname}).\n`,
      );
    }
    return 0;
  } catch (error) {
    stderr.write(`koru: ${safeCliError(error)}\n`);
    return 1;
  }
}

export async function runRotateKey(
  args: string[],
  deps: {
    readonly environment?: NodeJS.ProcessEnv;
    readonly stdout?: { write(chunk: string): unknown };
    readonly stderr?: { write(chunk: string): unknown };
  } = {},
): Promise<number> {
  const stdout = deps.stdout ?? process.stdout;
  const stderr = deps.stderr ?? process.stderr;
  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs({
      args,
      allowPositionals: false,
      strict: true,
      options: {
        'data-dir': { type: 'string' },
        'env-file': { type: 'string' },
      },
    });
  } catch {
    throw new UsageError(
      'Invalid rotate-key options. Run koru --help for usage.',
    );
  }
  const envFile =
    typeof parsed.values['env-file'] === 'string' &&
    parsed.values['env-file'] !== ''
      ? parsed.values['env-file']
      : undefined;
  const env = resolveCommandEnvironment({
    ...(envFile !== undefined ? { envFile, hasExplicitEnvFile: true } : {}),
    injectedEnvironment: deps.environment,
  });
  const dataDir =
    typeof parsed.values['data-dir'] === 'string' &&
    parsed.values['data-dir'] !== ''
      ? parsed.values['data-dir']
      : DEFAULT_DATA_DIRECTORY;

  let oldKey: Buffer;
  let newKey: Buffer;
  try {
    oldKey = parseSecretKey(env.KORU_OLD_SECRET_KEY);
    newKey = parseSecretKey(env.KORU_NEW_SECRET_KEY ?? env.KORU_SECRET_KEY);
  } catch (error) {
    stderr.write(
      `koru: ${error instanceof StorageError ? error.message : 'Provide valid KORU_OLD_SECRET_KEY and KORU_NEW_SECRET_KEY.'}\n`,
    );
    return 2;
  }

  let storage: ReturnType<typeof openDatabase>;
  try {
    storage = openDatabase(dataDir);
  } catch (error) {
    stderr.write(`koru: ${safeCliError(error)}\n`);
    return 1;
  }
  try {
    const count = storage.rotateSecretKey(oldKey, newKey);
    stdout.write(`Rotated encryption key for ${count} stored secrets.\n`);
    return 0;
  } catch (error) {
    stderr.write(`koru: ${safeCliError(error)}\n`);
    return 1;
  } finally {
    storage.close();
  }
}

export async function runPurgeHistory(
  args: string[],
  deps: {
    readonly stdout?: { write(chunk: string): unknown };
    readonly stderr?: { write(chunk: string): unknown };
  } = {},
): Promise<number> {
  const stdout = deps.stdout ?? process.stdout;
  const stderr = deps.stderr ?? process.stderr;
  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs({
      args,
      allowPositionals: false,
      strict: true,
      options: {
        'data-dir': { type: 'string' },
        key: { type: 'string' },
        confirm: { type: 'boolean' },
      },
    });
  } catch {
    throw new UsageError(
      'Invalid purge-history options. Run koru --help for usage.',
    );
  }
  const key = parsed.values.key;
  if (typeof key !== 'string' || !key.trim()) {
    throw new UsageError('koru purge-history requires --key <monitorKey>.');
  }
  if (parsed.values.confirm !== true) {
    throw new UsageError(
      'koru purge-history requires --confirm because history deletion is permanent.',
    );
  }
  const dataDir =
    typeof parsed.values['data-dir'] === 'string' &&
    parsed.values['data-dir'] !== ''
      ? parsed.values['data-dir']
      : DEFAULT_DATA_DIRECTORY;
  let storage: ReturnType<typeof openDatabase>;
  try {
    storage = openDatabase(dataDir);
  } catch (error) {
    stderr.write(`koru: ${safeCliError(error)}\n`);
    return 1;
  }
  try {
    storage.deleteMonitorHistory(key);
    stdout.write(
      `Permanently deleted archived monitor "${key}" and history.\n`,
    );
    return 0;
  } catch (error) {
    stderr.write(`koru: ${safeCliError(error)}\n`);
    return error instanceof StorageError && error.code === 'INVALID_INPUT'
      ? 2
      : 1;
  } finally {
    storage.close();
  }
}
