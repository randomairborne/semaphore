import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { listBackups } from '../src/lib/server/backup';
import { openDb } from '../src/lib/server/db';

/** Runs the real script with plain `node`, exactly as `npm run backup -- --config <path>` does. */
const run = (configPath: string) =>
	spawnSync(process.execPath, ['scripts/backup.ts', '--config', configPath], { encoding: 'utf8' });

let dir: string | undefined;
afterEach(() => {
	if (dir) rmSync(dir, { recursive: true, force: true });
	dir = undefined;
});

function setup(extra = '') {
	dir = mkdtempSync(join(tmpdir(), 'backup-cli-'));
	const config = join(dir, 'config.toml');
	writeFileSync(config, `[database]\npath = "live.db"\n[backup]\ndirectory = "out"\nkeep = 2\n${extra}`);
	return { root: dir, config };
}

describe('npm run backup', () => {
	it('backs up the configured database into the configured folder', () => {
		const { root, config } = setup();
		const db = openDb(join(root, 'live.db'));
		db.exec("INSERT INTO users (email, handle, display_name, password_hash) VALUES ('a@b.co', 'cli_user', 'A', 'x')");
		db.close();

		const result = run(config);
		expect(result.stderr).toBe('');
		expect(result.status).toBe(0);
		const [backup] = listBackups(join(root, 'out'));
		expect(result.stdout).toContain(backup.path);
		const copy = new DatabaseSync(backup.path, { readOnly: true });
		expect(copy.prepare('SELECT handle FROM users').all()).toEqual([{ handle: 'cli_user' }]);
		copy.close();
	});

	it('prunes to the configured number of backups', () => {
		const { root, config } = setup();
		openDb(join(root, 'live.db')).close();
		for (let i = 0; i < 3; i++) expect(run(config).status).toBe(0);
		expect(listBackups(join(root, 'out'))).toHaveLength(2);
	});

	it('fails clearly when the database does not exist', () => {
		const { config } = setup();
		const result = run(config);
		expect(result.status).toBe(1);
		expect(result.stderr).toMatch(/No database at .*live\.db/);
	});

	it('fails clearly when no config file can be found', () => {
		const root = (dir = mkdtempSync(join(tmpdir(), 'backup-cli-')));
		const result = spawnSync(process.execPath, [resolve('scripts/backup.ts')], { cwd: root, encoding: 'utf8' });
		expect(result.status).toBe(1);
		expect(result.stderr).toContain("Can't back up: No config file found.");
	});

	it('fails clearly when --config names a file that does not exist', () => {
		const { root } = setup();
		const result = run(join(root, 'missing.toml'));
		expect(result.status).toBe(1);
		expect(result.stderr).toMatch(/missing\.toml: file not found/);
	});

	it('fails clearly on an invalid config', () => {
		const { config } = setup('bogus = 1\n');
		const result = run(config);
		expect(result.status).not.toBe(0);
		expect(result.stderr).toMatch(/unknown key in \[backup\]: bogus/);
	});
});
