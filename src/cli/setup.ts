// Implements local-only first admin setup/password reset without exposing an open HTTP setup route.
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { openDatabase } from '../core/db.ts';
import { StorageError } from '../core/storageError.ts';
import { UsageError } from './arguments.ts';
import { resolveCommandEnvironment } from './envFile.ts';
import { DEFAULT_DATA_DIRECTORY } from './run.ts';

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
      'Provide password via --password-stdin or KORU_ADMIN_PASSWORD in non-interactive mode.',
    );
  }
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  try {
    const answer = await rl.question('Admin password (min 8 chars): ');
    return answer;
  } finally {
    rl.close();
  }
}

export async function runSetup(
  args: string[],
  dependencies: {
    readonly environment?: NodeJS.ProcessEnv;
    readonly stdout?: { write(chunk: string): unknown };
    readonly stderr?: { write(chunk: string): unknown };
    readonly password?: string;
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
        'data-dir': { type: 'string' },
        username: { type: 'string' },
        'password-stdin': { type: 'boolean' },
        'if-missing': { type: 'boolean' },
        'env-file': { type: 'string' },
      },
    });
  } catch {
    throw new UsageError('Invalid setup options. Run koru --help for usage.');
  }

  const envFile =
    typeof parsed.values['env-file'] === 'string' &&
    parsed.values['env-file'] !== ''
      ? parsed.values['env-file']
      : undefined;
  const environment = resolveCommandEnvironment({
    ...(envFile !== undefined ? { envFile, hasExplicitEnvFile: true } : {}),
    injectedEnvironment: dependencies.environment,
  });

  const dataDirectory =
    typeof parsed.values['data-dir'] === 'string' &&
    parsed.values['data-dir'] !== ''
      ? parsed.values['data-dir']
      : DEFAULT_DATA_DIRECTORY;
  const username =
    typeof parsed.values.username === 'string' && parsed.values.username !== ''
      ? parsed.values.username
      : 'admin';

  if (parsed.values['if-missing'] === true) {
    let checkStorage: ReturnType<typeof openDatabase>;
    try {
      checkStorage = openDatabase(dataDirectory);
    } catch (error) {
      const message =
        error instanceof StorageError
          ? error.message
          : 'Unable to open the data directory.';
      stderr.write(`koru: ${message}\n`);
      return 1;
    }
    try {
      if (checkStorage.hasAdminUser()) {
        stdout.write('Admin user already exists; skipping setup.\n');
        return 0;
      }
    } finally {
      checkStorage.close();
    }
  }

  let password = dependencies.password;
  if (password === undefined) {
    if (parsed.values['password-stdin']) {
      password = await readStdinText();
    } else if (environment.KORU_ADMIN_PASSWORD) {
      password = environment.KORU_ADMIN_PASSWORD;
    } else {
      password = await promptPassword();
    }
  }

  if (!password || password.length < 8) {
    stderr.write('koru: Admin password must be at least 8 characters.\n');
    return 2;
  }

  let storage: ReturnType<typeof openDatabase>;
  try {
    storage = openDatabase(dataDirectory);
  } catch (error) {
    const message =
      error instanceof StorageError
        ? error.message
        : 'Unable to open the data directory.';
    stderr.write(`koru: ${message}\n`);
    return 1;
  }

  try {
    const user = storage.createOrResetAdminUser(username, password);
    stdout.write(`Configured admin user "${user.username}".\n`);
    return 0;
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
