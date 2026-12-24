// Implements koru init: initializes koru.yml, .env (KORU_SECRET_KEY), and local admin credentials.
import { randomBytes } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { openDatabase } from '../core/db.ts';
import { StorageError } from '../core/storageError.ts';
import { UsageError } from './arguments.ts';
import { parseEnvContent, resolveCommandEnvironment } from './envFile.ts';

type Writer = { write(chunk: string): unknown };

const STARTER_CONFIG = `# Koru starter configuration (koru serve works even without monitors here).
version: 1

retention:
  raw_hours: 24
  hourly_days: 30
  daily_days: 400

channels:
  - key: console-ops
    name: Console Events
    type: CONSOLE
    enabled: true
  # - key: tg-alerts
  #   name: Telegram Alerts
  #   type: TELEGRAM
  #   chat_id: "-1001234567890"
  #   bot_token: \${TELEGRAM_BOT_TOKEN}

monitors: []
  # - key: api-health
  #   name: API Health
  #   type: HTTP
  #   url: https://example.com/health
  #   expected_status: 200
  #   interval_seconds: 60
  #   timeout_ms: 10000
  #   channels:
  #     - console-ops
`;

async function readStdinText(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  return Buffer.concat(chunks)
    .toString('utf8')
    .replace(/\r?\n$/, '');
}

async function promptPassword(): Promise<string> {
  if (!process.stdin.isTTY) {
    throw new UsageError(
      'Provide admin password via --password-stdin or KORU_ADMIN_PASSWORD in non-interactive mode.',
    );
  }
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  try {
    return await rl.question('Admin password (min 8 chars): ');
  } finally {
    rl.close();
  }
}

export async function runInit(
  args: string[],
  dependencies: {
    readonly stdout?: Writer;
    readonly stderr?: Writer;
    readonly environment?: NodeJS.ProcessEnv;
    readonly password?: string;
    readonly cwd?: string;
  } = {},
): Promise<number> {
  const stdout = dependencies.stdout ?? process.stdout;
  const stderr = dependencies.stderr ?? process.stderr;
  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs({
      args,
      allowPositionals: false,
      strict: true,
      options: {
        dir: { type: 'string' },
        'data-dir': { type: 'string' },
        config: { type: 'string' },
        'env-file': { type: 'string' },
        username: { type: 'string' },
        'password-stdin': { type: 'boolean' },
        force: { type: 'boolean' },
      },
    });
  } catch {
    throw new UsageError('Invalid init options. Run koru --help for usage.');
  }

  const baseCwd = dependencies.cwd ?? process.cwd();
  const targetDir =
    typeof parsed.values.dir === 'string' && parsed.values.dir !== ''
      ? resolve(baseCwd, parsed.values.dir)
      : baseCwd;
  const configPath =
    typeof parsed.values.config === 'string' && parsed.values.config !== ''
      ? resolve(baseCwd, parsed.values.config)
      : join(targetDir, 'koru.yml');
  const envPath =
    typeof parsed.values['env-file'] === 'string' &&
    parsed.values['env-file'] !== ''
      ? resolve(baseCwd, parsed.values['env-file'])
      : join(targetDir, '.env');
  const dataDir =
    typeof parsed.values['data-dir'] === 'string' &&
    parsed.values['data-dir'] !== ''
      ? resolve(baseCwd, parsed.values['data-dir'])
      : join(targetDir, 'data');
  const username =
    typeof parsed.values.username === 'string' && parsed.values.username !== ''
      ? parsed.values.username
      : 'admin';
  const force = parsed.values.force === true;

  mkdirSync(targetDir, { recursive: true });
  mkdirSync(dirname(configPath), { recursive: true });
  mkdirSync(dirname(envPath), { recursive: true });

  // 1. Ensure .env contains KORU_SECRET_KEY without overwriting an existing key.
  let envAction: 'created' | 'updated' | 'kept' = 'kept';
  if (!existsSync(envPath)) {
    const generatedKey = randomBytes(32).toString('base64');
    const body = `# Koru local environment secrets (do not commit this file).\nKORU_SECRET_KEY=${generatedKey}\n`;
    writeFileSync(envPath, body, { encoding: 'utf8', mode: 0o600 });
    try {
      chmodSync(envPath, 0o600);
    } catch {
      /* Ignore chmod errors on non-POSIX filesystems. */
    }
    envAction = 'created';
  } else {
    const existingText = readFileSync(envPath, 'utf8');
    const existingVars = parseEnvContent(existingText);
    if (!existingVars.KORU_SECRET_KEY) {
      const generatedKey = randomBytes(32).toString('base64');
      const prefix =
        existingText.length > 0 && !existingText.endsWith('\n') ? '\n' : '';
      writeFileSync(
        envPath,
        `${existingText}${prefix}KORU_SECRET_KEY=${generatedKey}\n`,
        'utf8',
      );
      try {
        chmodSync(envPath, 0o600);
      } catch {
        /* Ignore chmod errors on non-POSIX filesystems. */
      }
      envAction = 'updated';
    }
  }

  // 2. Write starter koru.yml if absent (or --force).
  let configAction: 'created' | 'kept' = 'kept';
  if (!existsSync(configPath) || force) {
    writeFileSync(configPath, STARTER_CONFIG, 'utf8');
    configAction = 'created';
  }

  // 3. Configure admin credentials in --data-dir if missing or explicitly supplied.
  const effectiveEnv = resolveCommandEnvironment({
    envFile: envPath,
    hasExplicitEnvFile: true,
    injectedEnvironment: dependencies.environment,
    cwd: targetDir,
  });

  let storage = openDatabase(dataDir);
  let hasAdmin = false;
  try {
    hasAdmin = storage.hasAdminUser();
  } finally {
    storage.close();
  }

  let password = dependencies.password;
  if (password === undefined) {
    if (parsed.values['password-stdin']) {
      password = await readStdinText();
    } else if (effectiveEnv.KORU_ADMIN_PASSWORD) {
      password = effectiveEnv.KORU_ADMIN_PASSWORD;
    } else if (!hasAdmin || force) {
      password = await promptPassword();
    }
  }

  let adminAction: 'configured' | 'kept' = 'kept';
  if (password !== undefined) {
    if (password.length < 8) {
      stderr.write('koru: Admin password must be at least 8 characters.\n');
      return 2;
    }
    try {
      storage = openDatabase(dataDir);
      const user = storage.createOrResetAdminUser(username, password);
      stdout.write(`Configured admin user "${user.username}".\n`);
      adminAction = 'configured';
    } catch (error) {
      const message =
        error instanceof StorageError
          ? error.message
          : 'Unable to configure admin user.';
      stderr.write(`koru: ${message}\n`);
      return error instanceof StorageError && error.code === 'INVALID_INPUT'
        ? 2
        : 1;
    } finally {
      storage.close();
    }
  }

  stdout.write(
    [
      `Initialized Koru workspace in ${targetDir}`,
      `  .env     : ${envPath} (${envAction})`,
      `  koru.yml : ${configPath} (${configAction})`,
      `  data dir : ${dataDir} (admin ${adminAction})`,
      '',
      'Start Koru:',
      `  ${process.env.npm_command === 'exec' ? 'npx koru-uptime' : 'koru'} serve`,
      '',
      'Then open http://127.0.0.1:3000 (keep .env private and out of git).',
      '',
    ].join('\n'),
  );
  return 0;
}
