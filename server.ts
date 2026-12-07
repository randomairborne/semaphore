#!/usr/bin/env node
/**
 * Production entry point:
 *
 *   node server.ts                      # ./config.toml, else /etc/semaphore/config.toml
 *   node server.ts --config /path/to/config.toml
 *
 * Everything is configured in config.toml; Semaphore reads no environment variables. This file
 * loads the config, hands the [server] settings to SvelteKit's Node adapter (which only reads
 * them from the environment, so they are written there just before it starts), shares the
 * loaded config with the app, then starts the adapter's server.
 */
import { CONFIG_GLOBAL, ConfigError, adapterEnvironment, loadConfig, resolveConfigPath } from './src/lib/server/config.ts';

let config;
try {
	const { path, required } = resolveConfigPath(process.argv.slice(2));
	config = loadConfig(path, required);
} catch (err) {
	if (!(err instanceof ConfigError)) throw err;
	console.error(`Invalid configuration: ${err.message}`);
	process.exit(1);
}

for (const [key, value] of Object.entries(adapterEnvironment(config.server))) {
	if (value === undefined) delete process.env[key];
	else process.env[key] = value;
}
(globalThis as Record<symbol, unknown>)[CONFIG_GLOBAL] = config;

// A variable, not a literal, so type-checking doesn't need the build output to exist.
const entry = './build/index.js';
await import(entry);
