// Owns isolated temporary storage and closes every resource before removing its directory.
import { execFile } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import type { TestContext } from 'node:test';
import { promisify } from 'node:util';
import { openDatabase } from '../src/core/db.ts';
import type { MonitorInput } from '../src/shared/storageTypes.ts';
import type { ProbeResult } from '../src/shared/types.ts';

export function temporaryStorage(t: TestContext) {
  const root = realpathSync(tmpdir());
  const directory = mkdtempSync(join(root, 'koru-test-'));
  const cleaners: (() => unknown)[] = [];
  const cleanup = (cleaner: () => unknown) => {
    cleaners.unshift(cleaner);
  };
  t.after(async () => {
    const errors: unknown[] = [];
    for (const clean of cleaners) {
      try {
        await clean();
      } catch (error) {
        errors.push(error);
      }
    }
    if (
      dirname(directory) !== root ||
      !basename(directory).startsWith('koru-test-')
    ) {
      throw new Error(
        'Refusing to remove a path outside the allocated test directory.',
      );
    }
    try {
      rmSync(directory, { recursive: true, force: true, maxRetries: 3 });
    } catch (error) {
      errors.push(error);
    }
    if (errors.length)
      throw new AggregateError(errors, 'Storage fixture cleanup failed.');
  });
  return {
    directory,
    cleanup,
    open() {
      const db = openDatabase(directory);
      cleanup(() => db.close());
      return db;
    },
  };
}

export function monitorInput(key = 'api'): MonitorInput {
  return {
    key,
    name: 'API health',
    source: 'yaml',
    config: {
      type: 'HTTP',
      url: 'http://127.0.0.1:8080/health',
      timeoutMs: 1000,
    },
  };
}

export function up(checkedAt = Math.floor(Date.now() / 1000)): ProbeResult {
  return { status: 'UP', checkedAt, latencyMs: 1.25, statusCode: 200 };
}

export function down(checkedAt = Math.floor(Date.now() / 1000)): ProbeResult {
  return { status: 'DOWN', errorCode: 'TIMEOUT', checkedAt, latencyMs: 1000 };
}

export const confirmedDown = (firstFailureAt: number) =>
  ({
    health: 'DOWN',
    failureStreak: 3,
    recoveryStreak: 0,
    firstFailureAt,
  }) as const;
export const confirmedUp = {
  health: 'UP',
  failureStreak: 0,
  recoveryStreak: 2,
  firstFailureAt: null,
} as const;

export async function nodeScript(
  script: string,
  args: string[] = [],
  options: { cwd?: string } = {},
) {
  return promisify(execFile)(
    process.execPath,
    ['--input-type=module', '--eval', script, ...args],
    {
      ...options,
      windowsHide: true,
      timeout: 5000,
      env: { ...process.env, NODE_OPTIONS: '' },
    },
  );
}
