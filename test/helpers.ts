// Starts disposable loopback fixtures and child CLIs without external services.
import { spawn } from 'node:child_process';
import { createSocket } from 'node:dgram';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import {
  createServer as createHttpServer,
  type RequestListener,
} from 'node:http';
import {
  type AddressInfo,
  createServer as createTcpServer,
  type Server,
  type Socket,
} from 'node:net';
import type { TestContext } from 'node:test';
import { createServer as createTlsServer } from 'node:tls';
import { fileURLToPath } from 'node:url';

export const fixtureCa = readFileSync(
  new URL('./fixtures/localhost.pem', import.meta.url),
  'utf8',
);
export const fixtureKey = readFileSync(
  new URL('./fixtures/localhost-key.pem', import.meta.url),
  'utf8',
);
export const expiredCa = readFileSync(
  new URL('./fixtures/expired.pem', import.meta.url),
  'utf8',
);

async function listen(t: TestContext, server: Server): Promise<number> {
  const sockets = new Set<Socket>();
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('error', () => undefined);
    socket.once('close', () => sockets.delete(socket));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  });
  return (server.address() as AddressInfo).port;
}

export async function httpFixture(t: TestContext, handler: RequestListener) {
  const server = createHttpServer(handler);
  const port = await listen(t, server);
  return { server, port, url: `http://127.0.0.1:${port}` };
}

export async function tcpFixture(t: TestContext) {
  const server = createTcpServer();
  const port = await listen(t, server);
  return { server, port };
}

export async function tlsFixture(t: TestContext, certificate = fixtureCa) {
  const server = createTlsServer({ key: fixtureKey, cert: certificate });
  server.on('tlsClientError', () => undefined);
  const port = await listen(t, server);
  return { server, port };
}

export async function dnsFixture(t: TestContext, silent = false) {
  const server = createSocket('udp4');
  server.on('message', (query, remote) => {
    if (silent) return;
    let cursor = 12;
    const labels: string[] = [];
    while (query[cursor]) {
      const length = query[cursor] ?? 0;
      labels.push(query.subarray(cursor + 1, cursor + length + 1).toString());
      cursor += length + 1;
    }
    cursor++;
    const record = query.readUInt16BE(cursor);
    const missing = labels[0] === 'missing';
    const header = Buffer.alloc(12);
    header.writeUInt16BE(query.readUInt16BE(0), 0);
    header.writeUInt16BE(missing ? 0x8183 : 0x8180, 2);
    header.writeUInt16BE(1, 4);
    header.writeUInt16BE(missing ? 0 : 1, 6);
    const question = query.subarray(12, cursor + 4);
    const address =
      record === 28
        ? Buffer.from('20010db8000000000000000000000001', 'hex')
        : Buffer.from([192, 0, 2, 1]);
    const answer = Buffer.alloc(12);
    answer.writeUInt16BE(0xc00c, 0);
    answer.writeUInt16BE(record, 2);
    answer.writeUInt16BE(1, 4);
    answer.writeUInt32BE(60, 6);
    answer.writeUInt16BE(address.length, 10);
    const packet = missing
      ? Buffer.concat([header, question])
      : Buffer.concat([header, question, answer, address]);
    server.send(packet, remote.port, remote.address);
  });
  server.bind(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise<void>((resolve) => server.close(resolve));
  });
  return { server, resolver: `127.0.0.1:${server.address().port}` };
}

export function cli(
  args: string[],
  compiled = false,
): Promise<{
  code: number | null;
  stdout: string;
  stderr: string;
}> {
  return new Promise((resolve, reject) => {
    const path = new URL(
      compiled ? '../dist/cli/index.js' : '../src/cli/index.ts',
      import.meta.url,
    );
    const child = spawn(process.execPath, [fileURLToPath(path), ...args], {
      timeout: 5000,
      windowsHide: true,
      env: {
        ...process.env,
        NODE_OPTIONS: '',
        HTTP_PROXY: '',
        HTTPS_PROXY: '',
        ALL_PROXY: '',
        http_proxy: '',
        https_proxy: '',
        all_proxy: '',
        NO_PROXY: '*',
        no_proxy: '*',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.once('error', reject);
    child.once('close', (code) => resolve({ code, stdout, stderr }));
  });
}
