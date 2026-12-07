#!/usr/bin/env node
/**
 * Production entry point:
 *
 *   node server.ts                      # ./config.toml, else /etc/semaphore/config.toml
 *   node server.ts --config /path/to/config.toml
 *
 * A config file is required: with none found, it prints where it looked and exits.
 *
 * Everything is configured in config.toml; Semaphore reads no environment variables. This file
 * loads the config, hands the [server] settings to SvelteKit's Node adapter (which only reads
 * them from the environment, so they are written there just before it starts), shares the
 * loaded config with the app, then starts the adapter's server and hands its WebSocket
 * upgrades (live updates, at /realtime) to the app.
 */
import type { Server } from 'node:http';
import { CONFIG_GLOBAL, ConfigError, adapterEnvironment, loadRequiredConfig } from './src/lib/server/config.ts';
import { forwardUpgrades } from './src/lib/server/realtime-bridge.ts';
import { installShutdown } from './src/lib/server/shutdown.ts';

let config;
try {
	config = loadRequiredConfig(process.argv.slice(2));
} catch (err) {
	if (!(err instanceof ConfigError)) throw err;
	console.error(`Semaphore can't start: ${err.message}`);
	process.exit(1);
}

for (const [key, value] of Object.entries(adapterEnvironment(config))) {
	if (value === undefined) delete process.env[key];
	else process.env[key] = value;
}
(globalThis as Record<symbol, unknown>)[CONFIG_GLOBAL] = config;

// A variable, not a literal, so type-checking doesn't need the build output to exist.
const entry = './build/index.js';
// The adapter exports the HTTP server it has just started listening on.
const { server } = (await import(entry)) as { server: Server };
forwardUpgrades(server, 'reject');
// On SIGINT/SIGTERM/SIGQUIT: finish requests, close live sockets and the database, then exit.
installShutdown(server);
