import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ConfigError, loadConfig, parseConfig } from './config';

const BASE = '/srv/semaphore';

describe('parseConfig', () => {
	it('uses defaults for an empty file, resolving paths against the config folder', () => {
		expect(parseConfig('', BASE)).toEqual({
			source: 'config.toml',
			database: { path: '/srv/semaphore/data/chat.db' },
			backup: { enabled: true, directory: '/srv/semaphore/backups', intervalHours: 24, keep: 14 },
			login: { maxFailuresPerAccount: 5, maxFailuresPerAddress: 30 }
		});
	});

	it('reads login limits, where 0 turns a limit off', () => {
		const config = parseConfig('[login]\nmax_failures_per_account = 10\nmax_failures_per_address = 0', BASE);
		expect(config.login).toEqual({ maxFailuresPerAccount: 10, maxFailuresPerAddress: 0 });
	});

	it('reads every setting', () => {
		const config = parseConfig(
			`
			[database]
			path = "db/semaphore.db"

			[backup]
			enabled = false
			directory = "/mnt/nas/semaphore"
			interval_hours = 6
			keep = 0
			`,
			BASE
		);
		expect(config.database.path).toBe('/srv/semaphore/db/semaphore.db');
		expect(config.backup).toEqual({ enabled: false, directory: '/mnt/nas/semaphore', intervalHours: 6, keep: 0 });
	});

	it('accepts fractional intervals', () => {
		expect(parseConfig('[backup]\ninterval_hours = 0.5', BASE).backup.intervalHours).toBe(0.5);
	});

	it.each([
		['[backup]\nkeep = -1', /backup\.keep/],
		['[backup]\nkeep = 2.5', /backup\.keep/],
		['[backup]\ninterval_hours = 0', /interval_hours/],
		['[backup]\ninterval_hours = "daily"', /interval_hours/],
		['[backup]\nenabled = "yes"', /backup\.enabled/],
		['[backup]\ndirectory = ""', /backup\.directory/],
		['[database]\npath = 5', /database\.path/],
		['database = "x"', /\[database\] must be a table/],
		['[backup]\nintervall_hours = 6', /unknown key in \[backup\]: intervall_hours/],
		['[databse]\npath = "x"', /unknown section: databse/],
		['[backup\nkeep = 1', /not valid TOML/],
		['[login]\nmax_failures_per_account = -1', /login\.max_failures_per_account/],
		['[login]\nmax_failures_per_address = "lots"', /login\.max_failures_per_address/],
		['[login]\nmax_failures = 5', /unknown key in \[login\]: max_failures/]
	])('rejects %j', (text, message) => {
		expect(() => parseConfig(text, BASE)).toThrow(ConfigError);
		expect(() => parseConfig(text, BASE)).toThrow(message);
	});

	it('names the file in error messages', () => {
		expect(() => parseConfig('[backup]\nkeep = -1', BASE, '/etc/semaphore/config.toml')).toThrow(
			/^\/etc\/semaphore\/config\.toml: /
		);
	});
});

describe('loadConfig', () => {
	let dir: string | undefined;
	afterEach(() => {
		if (dir) rmSync(dir, { recursive: true, force: true });
		dir = undefined;
	});

	it('falls back to defaults next to where the file would be when it is missing', () => {
		dir = mkdtempSync(join(tmpdir(), 'cfg-'));
		const config = loadConfig(join(dir, 'config.toml'));
		expect(config.source).toBeNull();
		expect(config.database.path).toBe(join(dir, 'data/chat.db'));
	});

	it('loads a file and resolves its paths relative to that file', () => {
		dir = mkdtempSync(join(tmpdir(), 'cfg-'));
		const file = join(dir, 'config.toml');
		writeFileSync(file, '[backup]\ndirectory = "nightly"\n');
		const config = loadConfig(file);
		expect(config.source).toBe(file);
		expect(config.backup.directory).toBe(join(dir, 'nightly'));
	});

	it("the Docker image's config is valid and uses the container volumes", () => {
		const config = parseConfig(readFileSync('docker/config.toml', 'utf8'), '/etc/semaphore');
		expect(config.database.path).toBe('/data/chat.db');
		expect(config.backup).toMatchObject({ enabled: true, directory: '/backups' });
	});

	it('the shipped example config is valid and matches the defaults', () => {
		const example = readFileSync('config.example.toml', 'utf8');
		expect(parseConfig(example, BASE)).toEqual(parseConfig('', BASE));
	});
});
