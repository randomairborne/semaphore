import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
	CONFIG_SEARCH_PATHS,
	ConfigError,
	NO_CONFIG_MESSAGE,
	adapterEnvironment,
	loadConfig,
	loadRequiredConfig,
	parseConfig,
	resolveConfigPath
} from './config';

const BASE = '/srv/semaphore';

describe('parseConfig', () => {
	it('uses defaults for an empty file, resolving paths against the config folder', () => {
		expect(parseConfig('', BASE)).toEqual({
			source: 'config.toml',
			organization: { name: null },
			server: { host: '0.0.0.0', port: 3000, origin: null, addressHeader: null, xffDepth: 1 },
			database: { path: '/srv/semaphore/data/chat.db' },
			backup: { enabled: true, directory: '/srv/semaphore/backups', intervalHours: 24, keep: 14 },
			login: { maxFailuresPerAccount: 5, maxFailuresPerAddress: 30 },
			uploads: { enabled: true, directory: '/srv/semaphore/uploads', maxFileBytes: 10 * 1024 * 1024 }
		});
	});

	it('reads upload settings, allowing fractional megabytes', () => {
		const config = parseConfig(
			'[uploads]\nenabled = false\ndirectory = "/mnt/files"\nmax_file_size_mb = 2.5',
			BASE
		);
		expect(config.uploads).toEqual({ enabled: false, directory: '/mnt/files', maxFileBytes: 2.5 * 1024 * 1024 });
	});

	it('reads every setting', () => {
		const config = parseConfig(
			`
			[organization]
			name = "  Acme Corp  "

			[server]
			host = "127.0.0.1"
			port = 8080
			origin = "https://chat.acme.example/"
			address_header = "X-Forwarded-For"
			xff_depth = 2

			[database]
			path = "db/semaphore.db"

			[backup]
			enabled = false
			directory = "/mnt/nas/semaphore"
			interval_hours = 6
			keep = 0

			[login]
			max_failures_per_account = 10
			max_failures_per_address = 0
			`,
			BASE
		);
		expect(config.organization).toEqual({ name: 'Acme Corp' });
		expect(config.server).toEqual({
			host: '127.0.0.1',
			port: 8080,
			origin: 'https://chat.acme.example', // normalized: no trailing slash
			addressHeader: 'X-Forwarded-For',
			xffDepth: 2
		});
		expect(config.database.path).toBe('/srv/semaphore/db/semaphore.db');
		expect(config.backup).toEqual({ enabled: false, directory: '/mnt/nas/semaphore', intervalHours: 6, keep: 0 });
		expect(config.login).toEqual({ maxFailuresPerAccount: 10, maxFailuresPerAddress: 0 });
	});

	it('accepts fractional backup intervals and origins with ports', () => {
		expect(parseConfig('[backup]\ninterval_hours = 0.5', BASE).backup.intervalHours).toBe(0.5);
		expect(parseConfig('[server]\norigin = "http://chat.internal:8080"', BASE).server.origin).toBe(
			'http://chat.internal:8080'
		);
	});

	it.each([
		['[organization]\nname = ""', /organization\.name must be a non-empty string/],
		[`[organization]\nname = "${'x'.repeat(81)}"`, /organization\.name must be at most 80/],
		['[organization]\nname = 5', /organization\.name/],
		['[server]\nport = 0', /server\.port must be a whole number from 1 to 65535/],
		['[server]\nport = 70000', /server\.port/],
		['[server]\nport = "3000"', /server\.port/],
		['[server]\nhost = ""', /server\.host/],
		['[server]\norigin = "chat.example.com"', /server\.origin must be a URL/],
		['[server]\norigin = "ftp://chat.example.com"', /server\.origin must be a URL/],
		['[server]\norigin = "https://chat.example.com/semaphore"', /server\.origin must be a URL/],
		['[server]\naddress_header = "X Forwarded For"', /server\.address_header/],
		['[server]\nxff_depth = 0', /server\.xff_depth/],
		['[backup]\nkeep = -1', /backup\.keep/],
		['[backup]\nkeep = 2.5', /backup\.keep/],
		['[backup]\ninterval_hours = 0', /interval_hours/],
		['[backup]\ninterval_hours = "daily"', /interval_hours/],
		['[backup]\nenabled = "yes"', /backup\.enabled/],
		['[backup]\ndirectory = ""', /backup\.directory/],
		['[database]\npath = 5', /database\.path/],
		['database = "x"', /\[database\] must be a table/],
		['[backup]\nintervall_hours = 6', /unknown key in \[backup\]: intervall_hours/],
		['[server]\nORIGIN = "https://x.example"', /unknown key in \[server\]: ORIGIN/],
		['[databse]\npath = "x"', /unknown section: databse/],
		['[backup\nkeep = 1', /not valid TOML/],
		['[login]\nmax_failures_per_account = -1', /login\.max_failures_per_account/],
		['[login]\nmax_failures_per_address = "lots"', /login\.max_failures_per_address/],
		['[login]\nmax_failures = 5', /unknown key in \[login\]: max_failures/],
		['[uploads]\nenabled = 1', /uploads\.enabled must be true or false/],
		['[uploads]\nmax_file_size_mb = 0', /uploads\.max_file_size_mb/],
		['[uploads]\nmax_file_size_mb = 2048', /uploads\.max_file_size_mb .*at most 1024/],
		['[uploads]\nmax_file_size_mb = "10MB"', /uploads\.max_file_size_mb/],
		['[uploads]\ndirectory = ""', /uploads\.directory/],
		['[uploads]\nmax_size = 10', /unknown key in \[uploads\]: max_size/]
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

describe('resolveConfigPath', () => {
	const none = () => false;
	it('uses --config <path> or --config=<path>', () => {
		expect(resolveConfigPath(['--config', '/opt/x.toml'], none)).toEqual({ path: '/opt/x.toml', explicit: true });
		expect(resolveConfigPath(['--config=/opt/x.toml'], none)).toEqual({ path: '/opt/x.toml', explicit: true });
	});
	it('rejects --config without a path', () => {
		expect(() => resolveConfigPath(['--config'], none)).toThrow(/expects a file path/);
		expect(() => resolveConfigPath(['--config', '--other'], none)).toThrow(/expects a file path/);
		expect(() => resolveConfigPath(['--config='], none)).toThrow(/expects a file path/);
	});
	it('otherwise searches ./config.toml, then /etc/semaphore/config.toml', () => {
		expect(CONFIG_SEARCH_PATHS).toEqual(['config.toml', '/etc/semaphore/config.toml']);
		expect(resolveConfigPath([], (p) => p === '/etc/semaphore/config.toml')).toEqual({
			path: '/etc/semaphore/config.toml',
			explicit: false
		});
		expect(resolveConfigPath([], () => true)).toEqual({ path: 'config.toml', explicit: false });
	});
	it('returns null when there is no --config and nothing exists', () => {
		expect(resolveConfigPath([], none)).toBeNull();
	});
});

describe('loadRequiredConfig', () => {
	it('explains where it looked when no config file exists', () => {
		const attempt = () => loadRequiredConfig([], () => false);
		expect(attempt).toThrow(ConfigError);
		expect(attempt).toThrow(NO_CONFIG_MESSAGE);
		expect(NO_CONFIG_MESSAGE).toBe(
			'No config file found.\n' +
				'Semaphore looked for: ./config.toml, /etc/semaphore/config.toml\n' +
				'Copy config.example.toml to config.toml and edit it, or pass --config /path/to/config.toml.'
		);
	});
	it('errors when --config names a missing file', () => {
		expect(() => loadRequiredConfig(['--config', '/definitely/not/here.toml'])).toThrow(
			/here\.toml: file not found/
		);
	});
	it('loads the file it finds', () => {
		expect(loadRequiredConfig(['--config', 'config.example.toml']).source).toMatch(/config\.example\.toml$/);
	});
});

describe('adapterEnvironment', () => {
	it("maps [server] to the Node adapter's settings and clears the rest", () => {
		const config = parseConfig(
			'[server]\nport = 8080\norigin = "https://chat.example.com"\naddress_header = "X-Forwarded-For"\nxff_depth = 2\n[uploads]\nmax_file_size_mb = 5',
			BASE
		);
		expect(adapterEnvironment(config)).toEqual({
			HOST: '0.0.0.0',
			PORT: '8080',
			ORIGIN: 'https://chat.example.com',
			ADDRESS_HEADER: 'X-Forwarded-For',
			XFF_DEPTH: '2',
			BODY_SIZE_LIMIT: String(51 * 1024 * 1024), // 10 files × 5 MB + 1 MB for the rest of the form
			PROTOCOL_HEADER: undefined,
			HOST_HEADER: undefined,
			PORT_HEADER: undefined,
			SOCKET_PATH: undefined
		});
	});
	it('clears ORIGIN and ADDRESS_HEADER when they are not configured', () => {
		const env = adapterEnvironment(parseConfig('', BASE));
		expect(env).toHaveProperty('ORIGIN', undefined);
		expect(env).toHaveProperty('ADDRESS_HEADER', undefined);
	});
	it("keeps the adapter's small body limit when uploads are off", () => {
		expect(adapterEnvironment(parseConfig('[uploads]\nenabled = false', BASE)).BODY_SIZE_LIMIT).toBe('512K');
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

	it('errors when a required file is missing', () => {
		const root = (dir = mkdtempSync(join(tmpdir(), 'cfg-')));
		expect(() => loadConfig(join(root, 'nope.toml'), true)).toThrow(/nope\.toml: file not found/);
	});

	it('loads a file and resolves its paths relative to that file', () => {
		dir = mkdtempSync(join(tmpdir(), 'cfg-'));
		const file = join(dir, 'config.toml');
		writeFileSync(file, '[backup]\ndirectory = "nightly"\n');
		const config = loadConfig(file);
		expect(config.source).toBe(file);
		expect(config.backup.directory).toBe(join(dir, 'nightly'));
	});

	it('the Docker example config is valid and uses the container volumes', () => {
		const config = parseConfig(readFileSync('docker/config.example.toml', 'utf8'), '/etc/semaphore');
		expect(config.database.path).toBe('/data/chat.db');
		expect(config.backup).toMatchObject({ enabled: true, directory: '/backups' });
		expect(config.server).toMatchObject({ host: '0.0.0.0', port: 3000 });
		// Uploads must land in a writable volume, not next to the read-only mounted config.
		expect(config.uploads.directory).toBe('/data/uploads');
	});

	it('the shipped example config is valid and matches the defaults', () => {
		const example = readFileSync('config.example.toml', 'utf8');
		expect(parseConfig(example, BASE)).toEqual(parseConfig('', BASE));
	});
});
