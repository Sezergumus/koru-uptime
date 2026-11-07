// Parses config-command options and reads koru.yml without echoing paths or file contents.
import { open } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import type { KoruConfig } from '../core/config.ts';
import { ConfigError, MAX_CONFIG_BYTES, parseConfig } from '../core/config.ts';
import { UsageError } from './arguments.ts';

export type ConfigCommandOptions = {
  readonly configPath: string;
  readonly json: boolean;
};

export function parseConfigOptions(
  command: string,
  args: string[],
  extra: Record<string, { type: 'string' | 'boolean' }> = {},
) {
  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs({
      args,
      allowPositionals: true,
      strict: true,
      options: {
        config: { type: 'string' },
        json: { type: 'boolean' },
        ...extra,
      },
    });
  } catch {
    throw new UsageError(
      `Invalid ${command} options. Run koru --help for usage.`,
    );
  }
  const { values, positionals } = parsed;
  if (positionals.length > 0) {
    throw new UsageError(
      `koru ${command} takes no positional arguments. Run koru --help for usage.`,
    );
  }
  if (typeof values.config !== 'string' || values.config === '') {
    throw new UsageError(`koru ${command} requires --config <file>.`);
  }
  return {
    values,
    options: {
      configPath: values.config,
      json: values.json === true,
    } satisfies ConfigCommandOptions,
  };
}

export async function readConfigFile(path: string): Promise<KoruConfig> {
  let text: string;
  try {
    const handle = await open(path, 'r');
    try {
      const details = await handle.stat();
      if (!details.isFile()) throw new Error('not a regular file');
      if (details.size > MAX_CONFIG_BYTES) {
        throw new ConfigError([
          { path: '', message: 'Configuration must not exceed 1 MiB.' },
        ]);
      }
      const buffer = await handle.readFile();
      text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    } finally {
      await handle.close();
    }
  } catch (error) {
    if (error instanceof ConfigError) throw error;
    throw new UsageError(
      'Unable to read the configuration file as UTF-8 text. Check its path and permissions.',
    );
  }
  return parseConfig(text);
}

export function reportConfigIssues(
  error: ConfigError,
  json: boolean,
  stdout: { write(chunk: string): unknown } = process.stdout,
  stderr: { write(chunk: string): unknown } = process.stderr,
): void {
  if (json) {
    stdout.write(`${JSON.stringify({ valid: false, issues: error.issues })}\n`);
    return;
  }
  const lines = error.issues.map(
    (issue) => `  ${issue.path ? `${issue.path}: ` : ''}${issue.message}`,
  );
  stderr.write(`koru: ${error.message}\n${lines.join('\n')}\n`);
}
