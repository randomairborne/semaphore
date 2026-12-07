import { existsSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import { parse, TomlError } from 'smol-toml';
import { MAX_FILES_PER_MESSAGE } from '../files.ts';

// Kept free of extensionless relative imports so `node server.ts` and `node scripts/backup.ts`
// can load it directly.
//
// All configuration lives in config.toml. Semaphore reads no environment variables of its own.

export interface Config {
	/** Absolute path of the file this config came from, or null if defaults were used. */
	source: string | null;
	organization: {
		/** The company running this instance, shown to users; null if not set. */
		name: string | null;
	};
	server: {
		/** Interface to listen on. */
		host: string;
		port: number;
		/** Public URL users reach Semaphore at (scheme + host [+ port]); null to infer per request. */
		origin: string | null;
		/** Header the reverse proxy puts the client IP in (e.g. X-Forwarded-For); null if none. */
		addressHeader: string | null;
		/** Number of trusted proxies in front of Semaphore, for X-Forwarded-For. */
		xffDepth: number;
	};
	database: {
		/** Absolute path to the SQLite database file. */
		path: string;
	};
	backup: {
		enabled: boolean;
		/** Absolute path of the folder backups are written to. */
		directory: string;
		/** Take a backup when the newest one is at least this old. */
		intervalHours: number;
		/** How many of the newest backups to keep; 0 keeps all of them. */
		keep: number;
	};
	login: {
		/** Failed logins allowed per email address before lockouts begin; 0 disables. */
		maxFailuresPerAccount: number;
		/** Failed logins allowed per client IP before lockouts begin; 0 disables. */
		maxFailuresPerAddress: number;
	};
	uploads: {
		/** Whether files can be attached to messages at all (channels can also turn it off). */
		enabled: boolean;
		/** Absolute path of the folder uploaded files are stored in. */
		directory: string;
		/** Largest file accepted, in bytes. */
		maxFileBytes: number;
	};
}

/** Where Semaphore looks for its config when not given `--config`, in order. */
export const CONFIG_SEARCH_PATHS = ['config.toml', '/etc/semaphore/config.toml'];

/** Defaults, with paths relative to the config file's folder. */
export const DEFAULTS = {
	organization: { name: null },
	server: { host: '0.0.0.0', port: 3000, origin: null, address_header: null, xff_depth: 1 },
	database: { path: 'data/chat.db' },
	backup: { enabled: true, directory: 'backups', interval_hours: 24, keep: 14 },
	login: { max_failures_per_account: 5, max_failures_per_address: 30 },
	uploads: { enabled: true, directory: 'uploads', max_file_size_mb: 10 }
} as const;

/** Upper bound for uploads.max_file_size_mb (files stream to disk, so this is about disk and bandwidth). */
export const MAX_UPLOAD_LIMIT_MB = 1024;
const MB = 1024 * 1024;

export class ConfigError extends Error {
	/** `source` (a file path, or a flag like "--config") prefixes the message when given. */
	constructor(source: string | null, message: string) {
		super(source ? `${source}: ${message}` : message);
		this.name = 'ConfigError';
	}
}

/** Shown when no config file exists in any of the places Semaphore looks. */
export const NO_CONFIG_MESSAGE = [
	'No config file found.',
	`Semaphore looked for: ${CONFIG_SEARCH_PATHS.map((p) => (p.startsWith('/') ? p : `./${p}`)).join(', ')}`,
	'Copy config.example.toml to config.toml and edit it, or pass --config /path/to/config.toml.'
].join('\n');

type Table = Record<string, unknown>;
const isTable = (v: unknown): v is Table => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Parse and validate config.toml text. Relative paths resolve against `baseDir`. */
export function parseConfig(text: string, baseDir: string, source = 'config.toml'): Config {
	let raw: Table;
	try {
		raw = parse(text) as Table;
	} catch (err) {
		const detail = err instanceof TomlError ? err.message.split('\n')[0] : String(err);
		throw new ConfigError(source, `not valid TOML: ${detail}`);
	}

	const fail = (msg: string): never => {
		throw new ConfigError(source, msg);
	};
	const plural = (n: number) => (n > 1 ? 's' : '');

	const unknownSections = Object.keys(raw).filter((k) => !(k in DEFAULTS));
	if (unknownSections.length) fail(`unknown section${plural(unknownSections.length)}: ${unknownSections.join(', ')}`);

	const section = (name: keyof typeof DEFAULTS): Table => {
		const value = raw[name] ?? {};
		if (!isTable(value)) fail(`[${name}] must be a table`);
		const known = Object.keys(DEFAULTS[name]);
		const unknown = Object.keys(value as Table).filter((k) => !known.includes(k));
		if (unknown.length) fail(`unknown key${plural(unknown.length)} in [${name}]: ${unknown.join(', ')}`);
		return value as Table;
	};

	// Typed readers. Each takes the section name and key, so error messages say exactly what's wrong.
	const value = (sec: keyof typeof DEFAULTS, t: Table, key: string): unknown =>
		t[key] ?? (DEFAULTS[sec] as Record<string, unknown>)[key];
	const string = (sec: keyof typeof DEFAULTS, t: Table, key: string): string => {
		const v = value(sec, t, key);
		if (typeof v !== 'string' || v.trim() === '') fail(`${sec}.${key} must be a non-empty string`);
		return (v as string).trim();
	};
	const optionalString = (sec: keyof typeof DEFAULTS, t: Table, key: string): string | null =>
		value(sec, t, key) === null ? null : string(sec, t, key);
	const integer = (sec: keyof typeof DEFAULTS, t: Table, key: string, min: number, max: number, hint = ''): number => {
		const v = value(sec, t, key);
		if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) {
			fail(`${sec}.${key} must be a whole number${hint || ` from ${min} to ${max}`}`);
		}
		return v as number;
	};
	const path = (p: string) => (isAbsolute(p) ? p : resolve(baseDir, p));

	// [organization]
	const org = section('organization');
	const name = optionalString('organization', org, 'name');
	if (name !== null && name.length > 80) fail('organization.name must be at most 80 characters');

	// [server]
	const srv = section('server');
	const origin = optionalString('server', srv, 'origin');
	let normalizedOrigin: string | null = null;
	if (origin !== null) {
		let url: URL | null = null;
		try {
			url = new URL(origin);
		} catch {
			// handled below
		}
		if (!url || !['http:', 'https:'].includes(url.protocol) || url.pathname !== '/' || url.search || url.hash) {
			fail('server.origin must be a URL like "https://chat.example.com" (no path)');
		}
		normalizedOrigin = url!.origin;
	}
	const addressHeader = optionalString('server', srv, 'address_header');
	if (addressHeader !== null && !/^[A-Za-z0-9-]+$/.test(addressHeader)) {
		fail('server.address_header must be an HTTP header name, like "X-Forwarded-For"');
	}

	// [database], [backup]
	const db = section('database');
	const bk = section('backup');
	const enabled = value('backup', bk, 'enabled');
	if (typeof enabled !== 'boolean') fail('backup.enabled must be true or false');
	const intervalHours = value('backup', bk, 'interval_hours');
	if (typeof intervalHours !== 'number' || !Number.isFinite(intervalHours) || intervalHours < 0.25) {
		fail('backup.interval_hours must be a number of hours, at least 0.25');
	}

	// [login]
	const login = section('login');
	const limit = (key: string) => integer('login', login, key, 0, 1_000_000, ' (0 turns this limit off)');

	// [uploads]
	const up = section('uploads');
	const uploadsEnabled = value('uploads', up, 'enabled');
	if (typeof uploadsEnabled !== 'boolean') fail('uploads.enabled must be true or false');
	const maxMb = value('uploads', up, 'max_file_size_mb');
	if (typeof maxMb !== 'number' || !Number.isFinite(maxMb) || maxMb <= 0 || maxMb > MAX_UPLOAD_LIMIT_MB) {
		fail(`uploads.max_file_size_mb must be a number of megabytes, above 0 and at most ${MAX_UPLOAD_LIMIT_MB}`);
	}

	return {
		source,
		organization: { name },
		server: {
			host: string('server', srv, 'host'),
			port: integer('server', srv, 'port', 1, 65535),
			origin: normalizedOrigin,
			addressHeader,
			xffDepth: integer('server', srv, 'xff_depth', 1, 100)
		},
		database: { path: path(string('database', db, 'path')) },
		backup: {
			enabled: enabled as boolean,
			directory: path(string('backup', bk, 'directory')),
			intervalHours: intervalHours as number,
			keep: integer('backup', bk, 'keep', 0, 1_000_000, ' (0 keeps every backup)')
		},
		login: {
			maxFailuresPerAccount: limit('max_failures_per_account'),
			maxFailuresPerAddress: limit('max_failures_per_address')
		},
		uploads: {
			enabled: uploadsEnabled as boolean,
			directory: path(string('uploads', up, 'directory')),
			maxFileBytes: Math.floor((maxMb as number) * MB)
		}
	};
}

/**
 * Load config from a TOML file. A missing file means "use the defaults" (resolved against
 * the folder the file would have been in) unless `required`; an invalid file is always an
 * error, never ignored.
 */
export function loadConfig(path: string, required = false): Config {
	const absolute = resolve(path);
	const baseDir = dirname(absolute);
	if (!existsSync(absolute)) {
		if (required) throw new ConfigError(absolute, 'file not found');
		return { ...parseConfig('', baseDir, absolute), source: null };
	}
	return parseConfig(readFileSync(absolute, 'utf8'), baseDir, absolute);
}

/**
 * Which config file to use, from command-line arguments: `--config <path>` (or
 * `--config=<path>`) names one explicitly. Otherwise the first of CONFIG_SEARCH_PATHS that
 * exists. Returns null when there is no --config and none of those exist.
 */
export function resolveConfigPath(
	args: readonly string[],
	exists: (path: string) => boolean = existsSync
): { path: string; explicit: boolean } | null {
	for (let i = 0; i < args.length; i++) {
		const arg = args[i];
		if (arg === '--config' || arg.startsWith('--config=')) {
			const value = arg === '--config' ? args[i + 1] : arg.slice('--config='.length);
			if (!value || value.startsWith('--')) throw new ConfigError('--config', 'expects a file path');
			return { path: value, explicit: true };
		}
	}
	const found = CONFIG_SEARCH_PATHS.find((p) => exists(p));
	return found ? { path: found, explicit: false } : null;
}

/**
 * Load the config for the server and the backup command, which require a config file:
 * there is no built-in fallback, so a missing file is an error explaining where to put one.
 */
export function loadRequiredConfig(
	args: readonly string[],
	exists: (path: string) => boolean = existsSync
): Config {
	const found = resolveConfigPath(args, exists);
	if (!found) throw new ConfigError(null, NO_CONFIG_MESSAGE);
	return loadConfig(found.path, true);
}

/**
 * Settings for SvelteKit's Node adapter, which only reads them from the process environment.
 * server.ts writes these into process.env just before starting the adapter: they come from
 * config.toml, and keys mapped to undefined are removed, so stray variables can't override it.
 */
export function adapterEnvironment(config: Pick<Config, 'server' | 'uploads'>): Record<string, string | undefined> {
	const { server, uploads } = config;
	return {
		HOST: server.host,
		PORT: String(server.port),
		ORIGIN: server.origin ?? undefined,
		ADDRESS_HEADER: server.addressHeader ?? undefined,
		XFF_DEPTH: String(server.xffDepth),
		// Hard cap on a whole request: a message with the most files at the largest size, plus
		// the rest of the form. (Each file's own limit is enforced while it streams.) With
		// uploads off, the adapter's small default.
		BODY_SIZE_LIMIT: uploads.enabled ? String(uploads.maxFileBytes * MAX_FILES_PER_MESSAGE + MB) : '512K',
		// Unused: `origin` covers these. Cleared so they can't be set behind config.toml's back.
		PROTOCOL_HEADER: undefined,
		HOST_HEADER: undefined,
		PORT_HEADER: undefined,
		SOCKET_PATH: undefined
	};
}

/** server.ts hands its loaded config to the SvelteKit app through this global. */
export const CONFIG_GLOBAL = Symbol.for('semaphore.config');
