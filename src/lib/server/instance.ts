import { CONFIG_GLOBAL, loadConfig, resolveConfigPath, type Config } from './config';
import { openDb, type DB } from './db';
import { createLoginLimiters, type LoginLimiters } from './login';

let config: Config | undefined;
let db: DB | undefined;
let loginLimiters: LoginLimiters | undefined;

/**
 * The app's configuration. In production, server.ts has already loaded it (honouring
 * `--config`); in `vite dev` it's found by searching the usual places.
 */
export function getConfig(): Config {
	if (!config) {
		const fromServer = (globalThis as Record<symbol, unknown>)[CONFIG_GLOBAL] as Config | undefined;
		if (fromServer) {
			config = fromServer;
		} else {
			// Deliberately not process.argv: under `vite dev`, those are Vite's arguments.
			const { path, required } = resolveConfigPath([]);
			config = loadConfig(path, required);
		}
	}
	return config;
}

/** The process-wide login rate limiters, sized from config.toml's [login] section. */
export function getLoginLimiters(): LoginLimiters {
	loginLimiters ??= createLoginLimiters(getConfig().login);
	return loginLimiters;
}

/** Lazily-opened app-wide database handle. */
export function getDb(): DB {
	db ??= openDb(getConfig().database.path);
	return db;
}
