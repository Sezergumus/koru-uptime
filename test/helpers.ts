// Starts disposable loopback fixtures and child CLIs without external services.
import { spawn } from 'node:child_process';
import {
  generateKeyPairSync,
  type KeyObject,
  randomBytes,
  sign,
} from 'node:crypto';
import { createSocket } from 'node:dgram';
import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { createServer as createTlsServer } from 'node:tls';
import { fileURLToPath } from 'node:url';

function derLength(length: number): Buffer {
  if (length < 0x80) return Buffer.from([length]);
  const bytes: number[] = [];
  let remaining = length;
  while (remaining > 0) {
    bytes.unshift(remaining & 0xff);
    remaining >>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function derTag(tag: number, content: Buffer): Buffer {
  return Buffer.concat([
    Buffer.from([tag]),
    derLength(content.length),
    content,
  ]);
}

function derSequence(items: readonly Buffer[]): Buffer {
  return derTag(0x30, Buffer.concat(items));
}

function derInteger(bytes: Buffer): Buffer {
  let start = 0;
  while (start < bytes.length - 1 && bytes[start] === 0) start++;
  let trimmed = bytes.subarray(start);
  if ((trimmed[0] ?? 0) & 0x80) {
    trimmed = Buffer.concat([Buffer.from([0x00]), trimmed]);
  }
  return derTag(0x02, trimmed);
}

function derBitString(bytes: Buffer): Buffer {
  return derTag(0x03, Buffer.concat([Buffer.from([0x00]), bytes]));
}

function derOctetString(bytes: Buffer): Buffer {
  return derTag(0x04, bytes);
}

function derTime(date: Date): Buffer {
  const pad = (n: number) => String(n).padStart(2, '0');
  const year = date.getUTCFullYear();
  const body =
    `${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}` +
    `${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`;
  if (year >= 1950 && year < 2050) {
    return derTag(0x17, Buffer.from(`${pad(year % 100)}${body}`, 'ascii'));
  }
  return derTag(0x18, Buffer.from(`${year}${body}`, 'ascii'));
}

function createSelfSignedCertPem(
  privateKey: KeyObject,
  publicKeyDer: Buffer,
  notBefore: Date,
  notAfter: Date,
): string {
  // ecdsa-with-SHA256 (1.2.840.10045.4.3.2)
  const ecdsaSha256 = derSequence([
    Buffer.from([0x06, 0x08, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x04, 0x03, 0x02]),
  ]);
  const serial = randomBytes(8);
  serial[0] = (serial[0] ?? 0) & 0x7f;
  if (serial[0] === 0) serial[0] = 1;

  // CN=localhost (OID 2.5.4.3)
  const cnName = derSequence([
    derTag(
      0x31,
      derSequence([
        Buffer.from([0x06, 0x03, 0x55, 0x04, 0x03]),
        derTag(0x0c, Buffer.from('localhost', 'utf8')),
      ]),
    ),
  ]);

  const basicConstraints = derSequence([
    Buffer.from([0x06, 0x03, 0x55, 0x1d, 0x13]),
    Buffer.from([0x01, 0x01, 0xff]),
    derOctetString(derSequence([Buffer.from([0x01, 0x01, 0xff])])),
  ]);

  const sanValue = derSequence([
    derTag(0x82, Buffer.from('localhost', 'ascii')),
    derTag(0x87, Buffer.from([127, 0, 0, 1])),
    derTag(0x87, Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1])),
  ]);
  const subjectAltName = derSequence([
    Buffer.from([0x06, 0x03, 0x55, 0x1d, 0x11]),
    derOctetString(sanValue),
  ]);

  const tbs = derSequence([
    derTag(0xa0, derInteger(Buffer.from([0x02]))),
    derInteger(serial),
    ecdsaSha256,
    cnName,
    derSequence([derTime(notBefore), derTime(notAfter)]),
    cnName,
    publicKeyDer,
    derTag(0xa3, derSequence([basicConstraints, subjectAltName])),
  ]);

  const signature = sign('sha256', tbs, privateKey);
  const certDer = derSequence([tbs, ecdsaSha256, derBitString(signature)]);
  const b64 = certDer
    .toString('base64')
    .replace(/.{1,64}/g, '$&\n')
    .trimEnd();
  return `-----BEGIN CERTIFICATE-----\n${b64}\n-----END CERTIFICATE-----\n`;
}

function generateEphemeralTlsFixtures(): {
  ca: string;
  key: string;
  expired: string;
} {
  const { privateKey, publicKey } = generateKeyPairSync('ec', {
    namedCurve: 'prime256v1',
  });
  const publicKeyDer = publicKey.export({ type: 'spki', format: 'der' });
  const now = Date.now();
  const validStart = new Date(now - 86_400_000);
  const validEnd = new Date(now + 10 * 365 * 86_400_000);
  const expiredStart = new Date(Date.UTC(2020, 0, 1, 0, 0, 0));
  const expiredEnd = new Date(Date.UTC(2020, 0, 2, 0, 0, 0));
  return {
    ca: createSelfSignedCertPem(privateKey, publicKeyDer, validStart, validEnd),
    key: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    expired: createSelfSignedCertPem(
      privateKey,
      publicKeyDer,
      expiredStart,
      expiredEnd,
    ),
  };
}

const ephemeralTls = generateEphemeralTlsFixtures();
export const fixtureCa = ephemeralTls.ca;
export const fixtureKey = ephemeralTls.key;
export const expiredCa = ephemeralTls.expired;

export function writeTlsFixtureFiles(t: TestContext): {
  certPath: string;
  keyPath: string;
} {
  const dir = mkdtempSync(join(tmpdir(), 'koru-tls-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const certPath = join(dir, 'localhost.pem');
  const keyPath = join(dir, 'localhost-key.pem');
  writeFileSync(certPath, fixtureCa, 'utf8');
  writeFileSync(keyPath, fixtureKey, 'utf8');
  return { certPath, keyPath };
}

export function ephemeralTestToken(prefix = 'test'): string {
  return `${prefix}-${randomBytes(8).toString('hex')}`;
}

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
