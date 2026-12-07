import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { NO_CONFIG_MESSAGE } from '../src/lib/server/config';

const SERVER = resolve('server.ts');

let dir: string | undefined;
afterEach(() => {
	if (dir) rmSync(dir, { recursive: true, force: true });
	dir = undefined;
});

/** Run `node server.ts` from an empty folder, so ./config.toml can't be found. */
const start = (...args: string[]) => {
	const cwd = (dir = mkdtempSync(join(tmpdir(), 'server-')));
	return { cwd, result: spawnSync(process.execPath, [SERVER, ...args], { cwd, encoding: 'utf8', timeout: 10_000 }) };
};

describe('node server.ts', () => {
	it('refuses to start without a config file, saying where it looked', () => {
		const { result } = start();
		expect(result.status).toBe(1);
		expect(result.stderr).toContain("Semaphore can't start: No config file found.");
		expect(result.stderr).toContain(NO_CONFIG_MESSAGE.split('\n')[1]); // the paths it searched
		expect(result.stdout).toBe('');
	});

	it('refuses to start when --config names a missing file', () => {
		const { result } = start('--config', 'nope.toml');
		expect(result.status).toBe(1);
		expect(result.stderr).toMatch(/nope\.toml: file not found/);
	});

	it('refuses to start with an invalid config, naming the problem', () => {
		const { cwd } = start();
		writeFileSync(join(cwd, 'config.toml'), '[server]\nport = 0\n');
		const result = spawnSync(process.execPath, [SERVER], { cwd, encoding: 'utf8', timeout: 10_000 });
		expect(result.status).toBe(1);
		expect(result.stderr).toMatch(/server\.port must be a whole number/);
	});
});
