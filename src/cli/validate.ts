// Implements koru validate: schema checks only, with no probes, SQLite, or storage files.
import { ConfigError } from '../core/config.ts';
import {
  parseConfigOptions,
  readConfigFile,
  reportConfigIssues,
} from './configFile.ts';

export async function runValidate(args: string[]): Promise<void> {
  const { options } = parseConfigOptions('validate', args);
  try {
    const config = await readConfigFile(options.configPath);
    const types: Record<string, number> = {};
    for (const monitor of config.monitors) {
      types[monitor.config.type] = (types[monitor.config.type] ?? 0) + 1;
    }
    process.stdout.write(
      options.json
        ? `${JSON.stringify({ valid: true, monitors: config.monitors.length, types })}\n`
        : `Configuration is valid: ${config.monitors.length} ${config.monitors.length === 1 ? 'monitor' : 'monitors'}.\n`,
    );
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    reportConfigIssues(error, options.json);
    process.exitCode = 2;
  }
}
