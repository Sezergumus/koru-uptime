// Serves gzip copies of the built client's text assets, compressed once on first request.
import { readdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import type { RequestHandler } from 'express';

const compress = promisify(gzip);

export function gzipAssets(directory: string): RequestHandler {
  // Only names found on disk are ever read, so a request cannot reach other files.
  const names = new Set(
    readdirSync(directory).filter((name) => /\.(?:js|css|svg)$/.test(name)),
  );
  const bodies = new Map<string, Promise<Buffer>>();

  return (req, res, next) => {
    const name = req.path.slice(1);
    if ((req.method !== 'GET' && req.method !== 'HEAD') || !names.has(name)) {
      next();
      return;
    }
    res.vary('Accept-Encoding');
    if (req.acceptsEncodings('gzip', 'identity') !== 'gzip') {
      next();
      return;
    }
    let body = bodies.get(name);
    if (!body) {
      body = readFile(join(directory, name)).then((raw) => compress(raw));
      bodies.set(name, body);
    }
    body.then(
      (compressed) => {
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        res.setHeader('Content-Encoding', 'gzip');
        res.type(name.slice(name.lastIndexOf('.'))).send(compressed);
      },
      () => {
        bodies.delete(name);
        next();
      },
    );
  };
}
