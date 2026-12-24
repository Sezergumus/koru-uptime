#!/usr/bin/env node
// Dispatches Koru CLI subcommands while keeping one-shot and API client commands free of SQLite.
import { readFileSync } from 'node:fs';
import { runProbe } from '../core/probes/index.ts';
import { parseCheck, UsageError } from './arguments.ts';
import { runValidate } from './validate.ts';

const HELP = `koru - lightweight self-hosted uptime monitoring engine

Usage: koru check <target> [options]
       koru init [--dir <dir>] [--data-dir <dir>] [--config <file>] [--env-file <file>] [--username <name>] [--password-stdin] [--force]
       koru validate --config <file> [--mode run|serve] [--json]
       koru run --config <file> [--data-dir <dir>] [--env-file <file>] [--quiet] [--log-level <level>] [--json]
       koru serve [--config <file>] [--data-dir <dir>] [--env-file <file>] [--host <addr>] [--port <port>] [--headless] [--trust-proxy] [--tls-cert <file> --tls-key <file>] [--demo] [--json]
       koru setup [--data-dir <dir>] [--env-file <file>] [--username <name>] [--password-stdin] [--if-missing]
       koru status [--url <baseUrl>] [--token <token>] [--env-file <file>] [--json]
       koru backup [--data-dir <dir>] --out <file>
       koru unlock [--data-dir <dir>] --confirm [--force]
       koru rotate-key [--data-dir <dir>] [--env-file <file>]
       koru purge-history [--data-dir <dir>] --key <monitorKey> --confirm

Targets:
  https://example.com/health     HTTP status (200-299 by default)
  tcp://127.0.0.1:5432           TCP connection (port required)
  dns://example.com              DNS lookup (A by default)
  ssl://example.com:443          Verified TLS certificate and expiry

Options (check):
  --timeout <ms>                Overall timeout, 1-300000 (default 10000)
  --json                        Emit one sanitized JSON result
  --status <code>               HTTP: exact expected status
  --contains <text>             HTTP: UTF-8 assertion, body capped at 1 MiB
  --record <A|AAAA>              DNS: record type
  --expect <address>             DNS: require this address in the answer
  --server <ip[:port]>           DNS: resolver override
  --warn-days <days>             SSL: expiry warning (default 14)
  --ca <file>                    SSL: add a private PEM trust anchor
  --help, -h                     Show this help
  --version, -v                  Show package version

Exit: 0 UP/valid/stopped; 1 DOWN/DEGRADED/runtime error; 2 usage or invalid configuration;
      130 SIGINT; 143 SIGTERM.
`;

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (
    args.length === 0 ||
    (args.length === 1 && ['--help', '-h'].includes(args[0] ?? ''))
  ) {
    process.stdout.write(HELP);
    return;
  }
  if (args.length === 1 && ['--version', '-v'].includes(args[0] ?? '')) {
    const pkg = JSON.parse(
      readFileSync(new URL('../../package.json', import.meta.url), 'utf8'),
    ) as { version: string };
    process.stdout.write(`${pkg.version}\n`);
    return;
  }
  if (args[0] === 'init') {
    if (args.length === 2 && ['--help', '-h'].includes(args[1] ?? '')) {
      process.stdout.write(HELP);
      return;
    }
    const { runInit } = await import('./init.ts');
    process.exitCode = await runInit(args.slice(1));
    return;
  }
  if (args[0] === 'validate') {
    if (args.length === 2 && ['--help', '-h'].includes(args[1] ?? '')) {
      process.stdout.write(HELP);
      return;
    }
    await runValidate(args.slice(1));
    return;
  }
  if (args[0] === 'run') {
    if (args.length === 2 && ['--help', '-h'].includes(args[1] ?? '')) {
      process.stdout.write(HELP);
      return;
    }
    const { runContinuous } = await import('./run.ts');
    process.exitCode = await runContinuous(args.slice(1));
    return;
  }
  if (args[0] === 'serve') {
    if (args.length === 2 && ['--help', '-h'].includes(args[1] ?? '')) {
      process.stdout.write(HELP);
      return;
    }
    const { runServe } = await import('./serve.ts');
    process.exitCode = await runServe(args.slice(1));
    return;
  }
  if (args[0] === 'setup') {
    if (args.length === 2 && ['--help', '-h'].includes(args[1] ?? '')) {
      process.stdout.write(HELP);
      return;
    }
    const { runSetup } = await import('./setup.ts');
    process.exitCode = await runSetup(args.slice(1));
    return;
  }
  if (args[0] === 'status') {
    if (args.length === 2 && ['--help', '-h'].includes(args[1] ?? '')) {
      process.stdout.write(HELP);
      return;
    }
    const { runStatus } = await import('./status.ts');
    process.exitCode = await runStatus(args.slice(1));
    return;
  }
  if (args[0] === 'backup') {
    if (args.length === 2 && ['--help', '-h'].includes(args[1] ?? '')) {
      process.stdout.write(HELP);
      return;
    }
    const { runBackup } = await import('./adminOps.ts');
    process.exitCode = await runBackup(args.slice(1));
    return;
  }
  if (args[0] === 'unlock') {
    if (args.length === 2 && ['--help', '-h'].includes(args[1] ?? '')) {
      process.stdout.write(HELP);
      return;
    }
    const { runUnlock } = await import('./adminOps.ts');
    process.exitCode = await runUnlock(args.slice(1));
    return;
  }
  if (args[0] === 'rotate-key') {
    if (args.length === 2 && ['--help', '-h'].includes(args[1] ?? '')) {
      process.stdout.write(HELP);
      return;
    }
    const { runRotateKey } = await import('./adminOps.ts');
    process.exitCode = await runRotateKey(args.slice(1));
    return;
  }
  if (args[0] === 'purge-history') {
    if (args.length === 2 && ['--help', '-h'].includes(args[1] ?? '')) {
      process.stdout.write(HELP);
      return;
    }
    const { runPurgeHistory } = await import('./adminOps.ts');
    process.exitCode = await runPurgeHistory(args.slice(1));
    return;
  }
  if (args[0] !== 'check') {
    throw new UsageError(
      'Unknown command. Run koru --help for supported usage.',
    );
  }
  if (args.length === 2 && ['--help', '-h'].includes(args[1] ?? '')) {
    process.stdout.write(HELP);
    return;
  }
  const { monitor, json } = await parseCheck(args.slice(1));
  const controller = new AbortController();
  let signalExitCode = 130;
  const interrupt = () => {
    signalExitCode = 130;
    controller.abort();
  };
  const terminate = () => {
    signalExitCode = 143;
    controller.abort();
  };
  process.once('SIGINT', interrupt);
  process.once('SIGTERM', terminate);
  try {
    const result = await runProbe(monitor, controller.signal);
    if (json) {
      process.stdout.write(`${JSON.stringify(result)}\n`);
    } else {
      const details = [
        'errorCode' in result ? result.errorCode : '',
        result.statusCode === undefined ? '' : `HTTP ${result.statusCode}`,
        result.daysRemaining === undefined
          ? ''
          : `${result.daysRemaining}d remaining`,
      ].filter(Boolean);
      process.stdout.write(
        `${result.status} ${result.latencyMs}ms${details.length ? ` ${details.join(' ')}` : ''}\n`,
      );
    }
    process.exitCode =
      result.status === 'UP'
        ? 0
        : result.status === 'CANCELLED'
          ? signalExitCode
          : 1;
  } finally {
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', terminate);
  }
}

main().catch((error: unknown) => {
  const message =
    error instanceof UsageError
      ? error.message
      : 'Check failed due to an unexpected error.';
  process.stderr.write(`koru: ${message}\n`);
  process.exitCode = error instanceof UsageError ? 2 : 1;
});
