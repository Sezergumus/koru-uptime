// Verifies compressed asset delivery, its fallback, and that only listed files are served.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import express from 'express';
import { gzipAssets } from '../src/server/assets.ts';

test('assets are sent as gzip only to clients that accept it and never from outside the directory', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'koru-assets-'));
  const assets = join(root, 'assets');
  mkdirSync(assets);
  const source = 'export const value = 1;\n'.repeat(200);
  writeFileSync(join(assets, 'app-abc.js'), source);
  writeFileSync(join(root, 'private.js'), 'private');

  const app = express();
  app.use('/assets', gzipAssets(assets));
  app.use('/assets', express.static(assets));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    rmSync(root, { recursive: true, force: true });
  });
  const { port } = server.address() as AddressInfo;
  const { get } = await import('node:http');
  const load = (path: string, encoding: string) =>
    new Promise<{
      status: number | undefined;
      headers: import('node:http').IncomingHttpHeaders;
      body: Buffer;
    }>((resolve, reject) => {
      get(
        {
          host: '127.0.0.1',
          port,
          path,
          headers: { 'accept-encoding': encoding },
        },
        (response) => {
          const parts: Buffer[] = [];
          response.on('data', (part: Buffer) => parts.push(part));
          response.on('end', () =>
            resolve({
              status: response.statusCode,
              headers: response.headers,
              body: Buffer.concat(parts),
            }),
          );
        },
      ).on('error', reject);
    });

  const zipped = await load('/assets/app-abc.js', 'gzip, br');
  assert.equal(zipped.headers['content-encoding'], 'gzip');
  assert.match(zipped.headers['content-type'] ?? '', /javascript/);
  assert.match(zipped.headers.vary ?? '', /Accept-Encoding/);
  assert.equal(gunzipSync(zipped.body).toString(), source);
  assert.ok(zipped.body.length < source.length / 4);

  const plain = await load('/assets/app-abc.js', 'identity');
  assert.equal(plain.headers['content-encoding'], undefined);
  assert.equal(plain.body.toString(), source);

  assert.equal((await load('/assets/../private.js', 'gzip')).status, 404);
  assert.equal((await load('/assets/%2e%2e%2fprivate.js', 'gzip')).status, 404);
});
