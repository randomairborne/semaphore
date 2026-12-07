import { CONFIG_GLOBAL, loadConfig, resolveConfigPath, type Config } from './config';
import { openDb, type DB } from './db';
import { createLoginLimiters, type LoginLimiters } from './login';

let config: Config | undefined;
let db: DB | undefined;
let loginLimiters: LoginLimiters | undefined;

/**
 * The app's configuration. In production, server.ts has already loaded it (and refuses to
 * start without a config file). Under `vite dev` it's found by searching the usual places,
 * falling back to the defaults so development works without one.
 */
export function getConfig(): Config {
	if (!config) {
		const fromServer = (globalThis as Record<symbol, unknown>)[CONFIG_GLOBAL] as Config | undefined;
		if (fromServer) {
			config = fromServer;
		} else {
			// Deliberately not process.argv: under `vite dev`, those are Vite's arguments.
			const found = resolveConfigPath([]);
			config = found ? loadConfig(found.path, true) : loadConfig('config.toml');
			if (!found) console.warn('[semaphore] dev: no config.toml found, using defaults');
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

/**
 * Close the database cleanly (at shutdown): fold the write-ahead log back into the database file
 * first, so it's left as one tidy file. Safe to call when it was never opened, or twice.
 */
export function closeDb(): void {
	if (!db) return;
	const open = db;
	db = undefined;
	try {
		open.exec('PRAGMA wal_checkpoint(TRUNCATE);');
	} finally {
		open.close();
	}
}
