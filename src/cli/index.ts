#!/usr/bin/env node
// Runs database-free checks and keeps network diagnostics out of CLI error output.
import { readFileSync } from 'node:fs';
import { runProbe } from '../core/probes/index.ts';
import { parseCheck, UsageError } from './arguments.ts';
import { runValidate } from './validate.ts';

const HELP = `koru — uptime checks and configuration validation

Usage: koru check <target> [options]
       koru validate --config <file> [--json]
       koru run --config <file> [--data-dir <dir>] [--json]

Targets:
  https://example.com/health     HTTP status (200–299 by default)
  tcp://127.0.0.1:5432           TCP connection (port required)
  dns://example.com              DNS lookup (A by default)
  ssl://example.com:443          Verified TLS certificate and expiry

Options:
  --timeout <ms>                Overall timeout, 1–300000 (default 10000)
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

validate checks a koru.yml file without probing, opening SQLite, or creating
files. Exit 2 reports an invalid file.

run syncs the YAML-owned monitors into --data-dir (default ./data), owns that
directory exclusively, and prints sanitized events until SIGINT/SIGTERM. Output
is JSON lines with --json, LOG_FORMAT=json, or a non-terminal stdout. Restart it
to apply configuration changes. A signal-initiated graceful stop exits 0.

Exit: 0 UP/valid/stopped; 1 DOWN/DEGRADED; 2 usage or invalid configuration;
      130 SIGINT; 143 SIGTERM.
Server and UI commands are planned; see the project spec.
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
    // Loaded lazily so one-shot commands never import SQLite.
    const { runContinuous } = await import('./run.ts');
    process.exitCode = await runContinuous(args.slice(1));
    return;
  }
  if (args[0] !== 'check') {
    throw new UsageError(
      'This command is not available yet. Run koru --help for supported usage.',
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
    process.removeListener('SIGINT', interrupt);
    process.removeListener('SIGTERM', terminate);
  }
}

await main().catch((error: unknown) => {
  process.stderr.write(
    `koru: ${error instanceof UsageError ? error.message : 'Unexpected error. Check configuration and retry.'}\n`,
  );
  process.exitCode = 2;
});
