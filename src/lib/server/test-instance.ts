/**
 * A stand-in for instance.ts in route and hook tests: the same getters, backed by a fresh
 * in-memory database and a temporary uploads folder per test. Use it with
 *
 *   vi.mock('#lib/server/instance.ts', () => import('#lib/server/test-instance.ts'));
 *   beforeEach(() => freshInstance());
 *   afterEach(disposeInstance);
 */
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseConfig, type Config } from './config';
import type { DB } from './db';
import { createLoginLimiters, type LoginLimiters } from './login';
import { testDb } from './test-utils';

interface Instance {
	db: DB;
	config: Config;
	limiters: LoginLimiters;
	/** The temporary folder holding the uploads directory. */
	dir: string;
}

let current: Instance | undefined;

function need(): Instance {
	if (!current) throw new Error('test-instance: call freshInstance() first (e.g. in beforeEach)');
	return current;
}

export const getDb = (): DB => need().db;
export const getConfig = (): Config => need().config;
export const getLoginLimiters = (): LoginLimiters => need().limiters;
/** Shutdown closes the real database; in tests disposeInstance() does that, so this does nothing. */
export const closeDb = (): void => {};

/** Start a test with an empty database and default config; `tweak` adjusts the config first. */
export function freshInstance(tweak?: (config: Config) => void): Instance {
	disposeInstance();
	const dir = mkdtempSync(join(tmpdir(), 'semaphore-route-'));
	const config = parseConfig('[backup]\nenabled = false\n', dir);
	tweak?.(config);
	mkdirSync(config.uploads.directory, { recursive: true });
	current = { db: testDb(), config, limiters: createLoginLimiters(config.login), dir };
	return current;
}

export function disposeInstance(): void {
	if (!current) return;
	current.db.close();
	rmSync(current.dir, { recursive: true, force: true });
	current = undefined;
}
