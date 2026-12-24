// Clears the engine lock that this same container left behind after a crash or power loss.
import { readFileSync, unlinkSync } from 'node:fs';
import { hostname } from 'node:os';
import { join } from 'node:path';

const STALE_AFTER_SECONDS = 15;
const GIVE_UP_AFTER_MS = 20_000;

const path = join(process.argv[2] ?? '/data', 'engine.lock');
const startedAt = Date.now();

function readLock() {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
}

// A running engine refreshes the lock every 5 seconds, so only an abandoned one grows old.
// Locks from another container stay in place for the engine to report.
while (Date.now() - startedAt < GIVE_UP_AFTER_MS) {
  const lock = readLock();
  if (lock?.hostname !== hostname()) break;
  if (Date.now() / 1000 - lock.heartbeatAt > STALE_AFTER_SECONDS) {
    unlinkSync(path);
    process.stderr.write('koru: Removed the lock left by an unclean stop.\n');
    break;
  }
  await new Promise((resolve) => setTimeout(resolve, 1_000));
}
