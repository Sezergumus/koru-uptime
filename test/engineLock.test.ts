// Checks exclusive ownership across processes and safe behavior after lock replacement.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ENGINE_LOCK_FILE, EngineLock } from '../src/core/engineLock.ts';
import { nodeScript, temporaryStorage } from './storageHelpers.ts';

test('a lock records its owner and rejects a second process', async (t) => {
  const fixture = temporaryStorage(t);
  const lock = EngineLock.acquire(fixture.directory);
  fixture.cleanup(() => lock.release());
  const before = readFileSync(lock.path, 'utf8');
  const record = JSON.parse(before);
  assert.equal(record.pid, process.pid);
  assert.match(record.token, /^[a-f0-9]{64}$/);
  assert.ok(record.hostname);
  assert.ok(Number.isInteger(record.createdAt));
  assert.throws(() => EngineLock.acquire(join(fixture.directory, '.')), {
    code: 'DIRECTORY_LOCKED',
  });
  const moduleUrl = new URL('../src/core/engineLock.ts', import.meta.url).href;
  const child = await nodeScript(
    `
    const { EngineLock } = await import(${JSON.stringify(moduleUrl)});
    try { EngineLock.acquire(process.argv[1]); process.stdout.write('unexpected'); }
    catch (error) { process.stdout.write(error.code); }
  `,
    [fixture.directory],
  );
  assert.equal(child.stdout, 'DIRECTORY_LOCKED');
  assert.equal(readFileSync(lock.path, 'utf8'), before);
});

test('stale or malformed lock records are never automatically stolen', (t) => {
  const fixture = temporaryStorage(t);
  const path = join(fixture.directory, ENGINE_LOCK_FILE);
  for (const contents of [
    'not json',
    JSON.stringify({ token: 'old', pid: 0, heartbeatAt: 0 }),
  ]) {
    writeFileSync(path, contents);
    assert.throws(() => EngineLock.acquire(fixture.directory), {
      code: 'DIRECTORY_LOCKED',
    });
    assert.equal(readFileSync(path, 'utf8'), contents);
  }
});

test('heartbeat retains identity and updates its timestamp without appending records', (t) => {
  const fixture = temporaryStorage(t);
  const lock = EngineLock.acquire(fixture.directory);
  fixture.cleanup(() => lock.release());
  const record = JSON.parse(readFileSync(lock.path, 'utf8'));
  writeFileSync(
    lock.path,
    `${JSON.stringify({ ...record, heartbeatAt: 0 })}\n`,
  );
  lock.heartbeat();
  const updated = JSON.parse(readFileSync(lock.path, 'utf8'));
  assert.equal(updated.token, record.token);
  assert.equal(updated.createdAt, record.createdAt);
  assert.ok(updated.heartbeatAt > 0);
  assert.equal(readFileSync(lock.path, 'utf8').trim().split('\n').length, 1);
});

test('the periodic heartbeat is active while the lock is held', async (t) => {
  const fixture = temporaryStorage(t);
  const lock = EngineLock.acquire(fixture.directory, { heartbeatMs: 10 });
  fixture.cleanup(() => lock.release());
  const record = JSON.parse(readFileSync(lock.path, 'utf8'));
  writeFileSync(lock.path, JSON.stringify({ ...record, heartbeatAt: 0 }));
  await new Promise<void>((resolve, reject) => {
    const deadline = setTimeout(() => {
      clearInterval(poll);
      reject(new Error('Heartbeat did not update its record.'));
    }, 2000);
    const poll = setInterval(() => {
      if (JSON.parse(readFileSync(lock.path, 'utf8')).heartbeatAt > 0) {
        clearInterval(poll);
        clearTimeout(deadline);
        resolve();
      }
    }, 10);
  });
});

test('release refuses to delete a different owner token and still closes its descriptor', (t) => {
  const fixture = temporaryStorage(t);
  const lock = EngineLock.acquire(fixture.directory);
  fixture.cleanup(() => lock.release());
  const replacement = JSON.stringify({ token: 'replacement-owner' });
  writeFileSync(lock.path, replacement);
  assert.throws(() => lock.heartbeat(), { code: 'OWNERSHIP_LOST' });
  assert.throws(() => lock.release(), { code: 'OWNERSHIP_LOST' });
  assert.equal(readFileSync(lock.path, 'utf8'), replacement);
  lock.release();
});

test('release is idempotent and a subsequent owner receives a fresh token', (t) => {
  const fixture = temporaryStorage(t);
  const first = EngineLock.acquire(fixture.directory);
  fixture.cleanup(() => first.release());
  const token = JSON.parse(readFileSync(first.path, 'utf8')).token;
  first.release();
  first.release();
  assert.equal(existsSync(first.path), false);
  assert.throws(() => first.assertOwned(), { code: 'OWNERSHIP_LOST' });
  const second = EngineLock.acquire(fixture.directory);
  fixture.cleanup(() => second.release());
  assert.notEqual(JSON.parse(readFileSync(second.path, 'utf8')).token, token);
});

test('a replacement file with a copied token is not treated as the owned file', (t) => {
  const fixture = temporaryStorage(t);
  const lock = EngineLock.acquire(fixture.directory);
  fixture.cleanup(() => lock.release());
  const contents = readFileSync(lock.path, 'utf8');
  renameSync(lock.path, join(fixture.directory, 'original.lock'));
  writeFileSync(lock.path, contents);
  assert.throws(() => lock.assertOwned(), { code: 'OWNERSHIP_LOST' });
  assert.throws(() => lock.release(), { code: 'OWNERSHIP_LOST' });
  assert.equal(readFileSync(lock.path, 'utf8'), contents);
});

test('an abruptly terminated process leaves a lock that requires explicit recovery', async (t) => {
  const fixture = temporaryStorage(t);
  const moduleUrl = new URL('../src/core/engineLock.ts', import.meta.url).href;
  const child = await nodeScript(
    `
    const { EngineLock } = await import(${JSON.stringify(moduleUrl)});
    EngineLock.acquire(process.argv[1]);
    process.stdout.write('acquired');
    process.exit(0);
  `,
    [fixture.directory],
  );
  assert.equal(child.stdout, 'acquired');
  assert.throws(() => EngineLock.acquire(fixture.directory), {
    code: 'DIRECTORY_LOCKED',
  });
});
