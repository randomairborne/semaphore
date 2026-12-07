import { SEMAPHORE_CONFIG } from '$app/env/private';
import { loadConfig, type Config } from './config';
import { openDb, type DB } from './db';
import { createLoginLimiters, type LoginLimiters } from './login';

let config: Config | undefined;
let db: DB | undefined;
let loginLimiters: LoginLimiters | undefined;

/** The process-wide login rate limiters, sized from config.toml's [login] section. */
export function getLoginLimiters(): LoginLimiters {
	loginLimiters ??= createLoginLimiters(getConfig().login);
	return loginLimiters;
}

/** The app's configuration, read once from config.toml (or $SEMAPHORE_CONFIG). */
export function getConfig(): Config {
	config ??= loadConfig(SEMAPHORE_CONFIG);
	return config;
}

/** Lazily-opened app-wide database handle. */
export function getDb(): DB {
	db ??= openDb(getConfig().database.path);
	return db;
}
