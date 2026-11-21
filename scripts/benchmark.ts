// Measures isolated 200-monitor koru serve RSS/startup and compares better-sqlite3 vs node:sqlite.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { arch, cpus, platform, tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';

async function runServeProcessBenchmark(
  headless: boolean,
  monitorCount: number,
) {
  const workDir = mkdtempSync(join(tmpdir(), 'koru-bench-'));
  const dataDir = join(workDir, 'data');
  const configPath = join(workDir, 'koru.yml');
  const server = createServer((_req, res) => {
    res.writeHead(200);
    res.end('ok');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const targetPort = (server.address() as AddressInfo).port;

  try {
    const lines = [
      'version: 1',
      'defaults:',
      '  interval_seconds: 10',
      '  timeout_ms: 2000',
      'monitors:',
    ];
    for (let i = 0; i < monitorCount; i++) {
      lines.push(
        `  - { key: svc-${String(i).padStart(3, '0')}, name: Service ${i}, type: HTTP, url: http://127.0.0.1:${targetPort}/health }`,
      );
    }
    writeFileSync(configPath, `${lines.join('\n')}\n`);

    const apiToken = randomBytes(16).toString('hex');
    const tStart = performance.now();
    const child = spawn(
      process.execPath,
      [
        'dist/cli/index.js',
        'serve',
        '--config',
        configPath,
        '--data-dir',
        dataDir,
        '--host',
        '127.0.0.1',
        '--port',
        '0',
        ...(headless ? ['--headless'] : []),
        '--json',
      ],
      {
        env: { ...process.env, KORU_API_TOKEN: apiToken },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );

    const readyUrl = await new Promise<string>((resolve, reject) => {
      let buf = '';
      const onData = (chunk: Buffer) => {
        buf += chunk.toString('utf8');
        for (const line of buf.split('\n')) {
          if (!line.trim()) continue;
          try {
            const parsed = JSON.parse(line) as { event?: string; url?: string };
            if (parsed.event === 'started' && parsed.url) {
              child.stdout.off('data', onData);
              resolve(parsed.url);
              return;
            }
          } catch {
            /* ignore partial line */
          }
        }
      };
      child.stdout.on('data', onData);
      child.once('exit', (code) => {
        reject(new Error(`Benchmark child exited early with code ${code}`));
      });
    });

    const startupMs = Math.round((performance.now() - tStart) * 10) / 10;
    const initialTelRes = await fetch(`${readyUrl}/api/telemetry`, {
      headers: { authorization: `Bearer ${apiToken}` },
    });
    const initialTel = (await initialTelRes.json()) as { rssMb: number };

    await new Promise((r) => setTimeout(r, 4000));

    const activeTelRes = await fetch(`${readyUrl}/api/telemetry`, {
      headers: { authorization: `Bearer ${apiToken}` },
    });
    const activeTel = (await activeTelRes.json()) as {
      rssMb: number;
      walActiveFrames: number;
    };

    const exitPromise = new Promise<number | null>((resolve) => {
      child.once('exit', (code) => resolve(code));
    });
    child.kill('SIGTERM');
    await exitPromise;

    const dbBytes = statSync(join(dataDir, 'koru.db')).size;
    return {
      headless,
      monitorCount,
      startupMs,
      initialRssMb: initialTel.rssMb,
      activeRssMb: activeTel.rssMb,
      walActiveFrames: activeTel.walActiveFrames,
      dbKb: Math.round((dbBytes / 1024) * 10) / 10,
    };
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    rmSync(workDir, { recursive: true, force: true });
  }
}

async function runSqliteComparison() {
  const dir = mkdtempSync(join(tmpdir(), 'koru-sqlite-bench-'));
  try {
    const betterDb = new Database(join(dir, 'better.db'));
    betterDb.pragma('journal_mode = WAL');
    betterDb.pragma('synchronous = NORMAL');
    betterDb.exec(
      'CREATE TABLE bench (id INTEGER PRIMARY KEY, ts INTEGER NOT NULL, val REAL NOT NULL) STRICT;',
    );
    const insertBetter = betterDb.prepare(
      'INSERT INTO bench (ts, val) VALUES (?, ?)',
    );
    const t0 = performance.now();
    betterDb.transaction(() => {
      for (let i = 0; i < 5000; i++) insertBetter.run(i, i * 0.5);
    })();
    const betterInsertMs = Math.round((performance.now() - t0) * 100) / 100;
    const t1 = performance.now();
    betterDb.prepare('SELECT count(*) AS c FROM bench WHERE ts >= ?').get(2500);
    const betterSelectMs = Math.round((performance.now() - t1) * 100) / 100;
    betterDb.close();

    let nodeSqliteResult: Record<string, unknown> = { supported: false };
    try {
      const nodeSqlite = await import('node:sqlite');
      const ndb = new nodeSqlite.DatabaseSync(join(dir, 'node.db'));
      ndb.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;');
      ndb.exec(
        'CREATE TABLE bench (id INTEGER PRIMARY KEY, ts INTEGER NOT NULL, val REAL NOT NULL) STRICT;',
      );
      const insertNode = ndb.prepare(
        'INSERT INTO bench (ts, val) VALUES (?, ?)',
      );
      const nt0 = performance.now();
      ndb.exec('BEGIN IMMEDIATE');
      for (let i = 0; i < 5000; i++) insertNode.run(i, i * 0.5);
      ndb.exec('COMMIT');
      const nodeInsertMs = Math.round((performance.now() - nt0) * 100) / 100;
      const nt1 = performance.now();
      ndb.prepare('SELECT count(*) AS c FROM bench WHERE ts >= ?').get(2500);
      const nodeSelectMs = Math.round((performance.now() - nt1) * 100) / 100;
      ndb.close();
      nodeSqliteResult = {
        supported: true,
        insert5kMs: nodeInsertMs,
        selectMs: nodeSelectMs,
      };
    } catch (error) {
      nodeSqliteResult = {
        supported: false,
        reason: error instanceof Error ? error.message : String(error),
      };
    }

    return {
      betterSqlite3: {
        insert5kMs: betterInsertMs,
        selectMs: betterSelectMs,
      },
      nodeSqlite: nodeSqliteResult,
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const headlessBench = await runServeProcessBenchmark(true, 200);
const fullBench = await runServeProcessBenchmark(false, 200);
const sqliteBench = await runSqliteComparison();

process.stdout.write(
  `${JSON.stringify(
    {
      environment: {
        node: process.version,
        platform: platform(),
        arch: arch(),
        cpuModel: cpus()[0]?.model ?? 'unknown',
        cpuCount: cpus().length,
      },
      serveHeadless200: headlessBench,
      serveFull200: fullBench,
      sqliteComparison: sqliteBench,
    },
    null,
    2,
  )}\n`,
);
