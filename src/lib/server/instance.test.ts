import { existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CONFIG_GLOBAL, parseConfig, type Config } from './config';

// instance.ts keeps process-wide singletons, so each test imports a fresh copy of it.
const fresh = async () => {
	vi.resetModules();
	return import('./instance');
};
const slot = globalThis as Record<symbol, unknown>;

let dir: string;
beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), 'instance-'));
});
afterEach(() => {
	delete slot[CONFIG_GLOBAL];
	vi.doUnmock('./config');
	vi.restoreAllMocks();
	rmSync(dir, { recursive: true, force: true });
});

function serverConfig(text = ''): Config {
	const config = parseConfig(text, dir, join(dir, 'config.toml'));
	slot[CONFIG_GLOBAL] = config; // what server.ts does before starting the app
	return config;
}

describe('getConfig', () => {
	it('uses the config server.ts loaded, as is', async () => {
		const config = serverConfig('[organization]\nname = "Acme"\n');
		const { getConfig } = await fresh();
		expect(getConfig()).toBe(config);
		expect(getConfig()).toBe(getConfig()); // loaded once
	});

	it('under vite dev, falls back to the defaults (with a warning) when no config.toml is found', async () => {
		const defaults = parseConfig('', dir);
		const loadConfig = vi.fn(() => ({ ...defaults, source: null }));
		vi.doMock('./config', async (original) => ({ ...(await original<object>()), resolveConfigPath: () => null, loadConfig }));
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const { getConfig } = await fresh();
		expect(getConfig().source).toBeNull();
		// Not required: a missing ./config.toml means defaults, rather than refusing to start.
		expect(loadConfig).toHaveBeenCalledWith('config.toml');
		expect(warn).toHaveBeenCalledWith(expect.stringContaining('no config.toml found'));
	});

	it('under vite dev, reads the config.toml it finds', async () => {
		const path = join(dir, 'config.toml');
		writeFileSync(path, '[organization]\nname = "Found"\n');
		vi.doMock('./config', async (original) => ({ ...(await original<object>()), resolveConfigPath: () => ({ path }) }));
		const { getConfig } = await fresh();
		expect(getConfig().organization.name).toBe('Found');
		expect(getConfig().source).toBe(path);
	});
});

describe('closeDb', () => {
	it('folds the write-ahead log back in and closes; getDb opens it again if needed', async () => {
		serverConfig('[database]\npath = "data/test.db"\n');
		const { getDb, closeDb } = await fresh();
		const db = getDb();
		db.exec("CREATE TABLE t (x); INSERT INTO t VALUES ('kept');");
		const wal = join(dir, 'data', 'test.db-wal');
		expect(statSync(wal).size).toBeGreaterThan(0); // the write is in the log so far
		closeDb();
		expect(existsSync(wal) ? statSync(wal).size : 0).toBe(0); // checkpointed
		expect(() => db.prepare('SELECT 1').get()).toThrow(); // closed
		closeDb(); // twice is fine
		const again = getDb();
		expect(again === db).toBe(false); // (a plain boolean: describing a closed handle throws)
		expect(again.prepare('SELECT x FROM t').get()).toEqual({ x: 'kept' });
		closeDb();
	});

	it('does nothing when the database was never opened', async () => {
		const { closeDb } = await fresh();
		expect(() => closeDb()).not.toThrow();
	});
});

describe('getDb / getLoginLimiters', () => {
	it('opens the configured database once, migrated', async () => {
		serverConfig('[database]\npath = "data/test.db"\n');
		const { getDb } = await fresh();
		const db = getDb();
		expect(getDb()).toBe(db);
		expect(db.prepare('PRAGMA user_version').get()).not.toEqual({ user_version: 0 });
		db.close();
	});

	it('sizes the login limiters from [login]', async () => {
		serverConfig('[login]\nmax_failures_per_account = 2\nmax_failures_per_address = 0\n');
		const { getLoginLimiters } = await fresh();
		const limiters = getLoginLimiters();
		expect(getLoginLimiters()).toBe(limiters);
		// The second failure (reaching the allowance of 2) locks the account; the address limiter is off (0).
		limiters.account.recordFailure('k');
		expect(limiters.account.retryAfterMs('k')).toBe(0);
		limiters.account.recordFailure('k');
		expect(limiters.account.retryAfterMs('k')).toBeGreaterThan(0);
		for (let i = 0; i < 50; i++) limiters.address.recordFailure('ip');
		expect(limiters.address.retryAfterMs('ip')).toBe(0);
	});
});
