#!/usr/bin/env node
/**
 * Take a backup now, using the same settings as the server:
 *
 *   npm run backup                                   # finds config.toml like the server does
 *   npm run backup -- --config /path/to/config.toml
 *
 * Safe to run while Semaphore is running (it uses SQLite's online backup API).
 * Backups are written even if scheduled backups are disabled in the config.
 */
import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { createBackup, pruneBackups } from '../src/lib/server/backup.ts';
import { ConfigError, loadConfig, resolveConfigPath } from '../src/lib/server/config.ts';

let config;
try {
	const { path, required } = resolveConfigPath(process.argv.slice(2));
	config = loadConfig(path, required);
} catch (err) {
	if (!(err instanceof ConfigError)) throw err;
	console.error(`Invalid configuration: ${err.message}`);
	process.exit(1);
}
const { path: dbPath } = config.database;
const { directory, keep } = config.backup;

if (!existsSync(dbPath)) {
	console.error(`No database at ${dbPath} (from ${config.source ?? 'default settings'}).`);
	process.exit(1);
}

const db = new DatabaseSync(dbPath);
db.exec('PRAGMA busy_timeout = 5000');
try {
	const path = await createBackup(db, directory);
	const pruned = pruneBackups(directory, keep);
	console.log(`Backed up ${dbPath}\n  -> ${path}`);
	if (pruned.length) console.log(`Removed ${pruned.length} old backup(s) (keeping ${keep}).`);
} catch (err) {
	console.error('Backup failed:', err instanceof Error ? err.message : err);
	process.exitCode = 1;
} finally {
	db.close();
}
