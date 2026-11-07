// Holds exclusive ownership of a local data directory without stealing stale locks.
import { randomBytes } from 'node:crypto';
import {
  closeSync,
  fstatSync,
  fsyncSync,
  ftruncateSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  unlinkSync,
  writeSync,
} from 'node:fs';
import { hostname } from 'node:os';
import { join, resolve } from 'node:path';
import { StorageError } from './storageError.ts';

export const ENGINE_LOCK_FILE = 'engine.lock';

type LockRecord = {
  version: 1;
  token: string;
  pid: number;
  hostname: string;
  createdAt: number;
  heartbeatAt: number;
};

export class EngineLock {
  readonly dataDirectory: string;
  readonly path: string;
  private readonly fd: number;
  private readonly record: LockRecord;
  private readonly timer: NodeJS.Timeout;
  private released = false;
  private failure: StorageError | undefined;

  private constructor(
    dataDirectory: string,
    path: string,
    fd: number,
    heartbeatMs: number,
  ) {
    this.dataDirectory = dataDirectory;
    this.path = path;
    this.fd = fd;
    const now = Math.floor(Date.now() / 1000);
    this.record = {
      version: 1,
      token: randomBytes(32).toString('hex'),
      pid: process.pid,
      hostname: hostname(),
      createdAt: now,
      heartbeatAt: now,
    };
    this.writeRecord();
    this.timer = setInterval(() => {
      try {
        this.heartbeat();
      } catch (error) {
        this.failure =
          error instanceof StorageError ? error : this.ioError(error);
        clearInterval(this.timer);
      }
    }, heartbeatMs);
    this.timer.unref();
  }

  static acquire(
    directory: string,
    options: { heartbeatMs?: number } = {},
  ): EngineLock {
    const heartbeatMs = options.heartbeatMs ?? 5000;
    if (
      !Number.isInteger(heartbeatMs) ||
      heartbeatMs < 10 ||
      heartbeatMs > 300_000
    ) {
      throw new StorageError(
        'INVALID_INPUT',
        'Lock heartbeat must be an integer from 10 to 300000 milliseconds.',
      );
    }
    if (
      !directory.trim() ||
      (process.platform === 'win32' && resolve(directory).startsWith('\\\\'))
    ) {
      throw new StorageError(
        'INVALID_INPUT',
        'Use a nonempty data directory on a local filesystem.',
      );
    }
    let dataDirectory: string;
    let path: string;
    let fd: number;
    try {
      mkdirSync(directory, { recursive: true, mode: 0o700 });
      dataDirectory = realpathSync(directory);
      path = join(dataDirectory, ENGINE_LOCK_FILE);
      fd = openSync(path, 'wx', 0o600);
    } catch (error) {
      if (
        error instanceof Error &&
        'code' in error &&
        error.code === 'EEXIST'
      ) {
        throw new StorageError(
          'DIRECTORY_LOCKED',
          'Data directory is locked. Verify the recorded process and host are inactive before manually removing engine.lock.',
        );
      }
      throw new StorageError(
        'LOCK_IO_ERROR',
        'Cannot acquire engine ownership. Check the local data directory and its permissions.',
        { cause: error },
      );
    }
    try {
      return new EngineLock(dataDirectory, path, fd, heartbeatMs);
    } catch (error) {
      try {
        const file = lstatSync(path);
        const owned = fstatSync(fd);
        if (file.dev === owned.dev && file.ino === owned.ino) unlinkSync(path);
      } finally {
        closeSync(fd);
      }
      throw new StorageError(
        'LOCK_IO_ERROR',
        'Cannot initialize the engine ownership record.',
        { cause: error },
      );
    }
  }

  assertOwned(): void {
    if (this.released)
      throw new StorageError(
        'OWNERSHIP_LOST',
        'Engine ownership has already been released.',
      );
    if (this.failure) throw this.failure;
    try {
      const file = lstatSync(this.path);
      const owned = fstatSync(this.fd);
      if (!file.isFile() || file.dev !== owned.dev || file.ino !== owned.ino) {
        throw new Error('Lock file identity changed.');
      }
      const current: unknown = JSON.parse(readFileSync(this.path, 'utf8'));
      if (
        !current ||
        typeof current !== 'object' ||
        !('token' in current) ||
        current.token !== this.record.token
      ) {
        throw new Error('Lock owner token changed.');
      }
    } catch {
      this.failure = new StorageError(
        'OWNERSHIP_LOST',
        'Engine ownership was lost. Stop work and inspect engine.lock before restarting.',
      );
      throw this.failure;
    }
  }

  heartbeat(): void {
    this.assertOwned();
    try {
      this.record.heartbeatAt = Math.floor(Date.now() / 1000);
      this.writeRecord();
    } catch (error) {
      this.failure = this.ioError(error);
      throw this.failure;
    }
  }

  release(): void {
    if (this.released) return;
    clearInterval(this.timer);
    try {
      // A failed heartbeat does not grant permission to unlink a replacement owner's file.
      const failure = this.failure;
      this.failure = undefined;
      try {
        this.assertOwned();
      } finally {
        this.failure = failure;
      }
      unlinkSync(this.path);
    } catch (error) {
      if (error instanceof StorageError) throw error;
      throw this.ioError(error);
    } finally {
      this.released = true;
      closeSync(this.fd);
    }
  }

  private writeRecord(): void {
    const data = Buffer.from(`${JSON.stringify(this.record)}\n`);
    let offset = 0;
    while (offset < data.length) {
      const written = writeSync(
        this.fd,
        data,
        offset,
        data.length - offset,
        offset,
      );
      if (written === 0) throw new Error('Lock write made no progress.');
      offset += written;
    }
    ftruncateSync(this.fd, data.length);
    fsyncSync(this.fd);
  }

  private ioError(cause: unknown): StorageError {
    return new StorageError(
      'LOCK_IO_ERROR',
      'Cannot update or release engine ownership. Check data directory storage and permissions.',
      { cause },
    );
  }
}
