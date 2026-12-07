import { existsSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import { parse, TomlError } from 'smol-toml';

// Kept free of extensionless relative imports so `node scripts/backup.ts` can load it directly.

export interface Config {
	/** Absolute path of the file this config came from, or null if defaults were used. */
	source: string | null;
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
}

export const DEFAULT_CONFIG_PATH = 'config.toml';

/** Defaults, with paths relative to the config file's folder. */
export const DEFAULTS = {
	database: { path: 'data/chat.db' },
	backup: { enabled: true, directory: 'backups', interval_hours: 24, keep: 14 },
	login: { max_failures_per_account: 5, max_failures_per_address: 30 }
} as const;

export class ConfigError extends Error {
	constructor(source: string, message: string) {
		super(`${source}: ${message}`);
		this.name = 'ConfigError';
	}
}

type Table = Record<string, unknown>;
const isTable = (v: unknown): v is Table => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Parse and validate config.toml text. Relative paths resolve against `baseDir`. */
export function parseConfig(text: string, baseDir: string, source = DEFAULT_CONFIG_PATH): Config {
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
	const section = (name: keyof typeof DEFAULTS, keys: string[]): Table => {
		const value = raw[name] ?? {};
		if (!isTable(value)) fail(`[${name}] must be a table`);
		const unknown = Object.keys(value as Table).filter((k) => !keys.includes(k));
		if (unknown.length) fail(`unknown key${unknown.length > 1 ? 's' : ''} in [${name}]: ${unknown.join(', ')}`);
		return value as Table;
	};

	const unknownSections = Object.keys(raw).filter((k) => !(k in DEFAULTS));
	if (unknownSections.length) fail(`unknown section${unknownSections.length > 1 ? 's' : ''}: ${unknownSections.join(', ')}`);

	const db = section('database', ['path']);
	const bk = section('backup', ['enabled', 'directory', 'interval_hours', 'keep']);

	const str = (t: Table, key: string, fallback: string, where: string): string => {
		const v = t[key] ?? fallback;
		if (typeof v !== 'string' || v.trim() === '') fail(`${where}.${key} must be a non-empty string`);
		return v as string;
	};
	const path = (p: string) => (isAbsolute(p) ? p : resolve(baseDir, p));

	const enabled = bk.enabled ?? DEFAULTS.backup.enabled;
	if (typeof enabled !== 'boolean') fail('backup.enabled must be true or false');

	const intervalHours = bk.interval_hours ?? DEFAULTS.backup.interval_hours;
	if (typeof intervalHours !== 'number' || !Number.isFinite(intervalHours) || intervalHours < 0.25) {
		fail('backup.interval_hours must be a number of hours, at least 0.25');
	}

	const keep = bk.keep ?? DEFAULTS.backup.keep;
	if (typeof keep !== 'number' || !Number.isInteger(keep) || keep < 0) {
		fail('backup.keep must be a whole number (0 keeps every backup)');
	}

	const login = section('login', ['max_failures_per_account', 'max_failures_per_address']);
	const count = (key: keyof typeof DEFAULTS.login): number => {
		const v = login[key] ?? DEFAULTS.login[key];
		if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) {
			fail(`login.${key} must be a whole number (0 turns this limit off)`);
		}
		return v as number;
	};

	return {
		source,
		database: { path: path(str(db, 'path', DEFAULTS.database.path, 'database')) },
		backup: {
			enabled: enabled as boolean,
			directory: path(str(bk, 'directory', DEFAULTS.backup.directory, 'backup')),
			intervalHours: intervalHours as number,
			keep: keep as number
		},
		login: {
			maxFailuresPerAccount: count('max_failures_per_account'),
			maxFailuresPerAddress: count('max_failures_per_address')
		}
	};
}

/**
 * Load config from a TOML file. A missing file means "use the defaults", resolved against
 * the folder the file would have been in; an invalid file is an error, never ignored.
 */
export function loadConfig(path: string = DEFAULT_CONFIG_PATH): Config {
	const absolute = resolve(path);
	const baseDir = dirname(absolute);
	if (!existsSync(absolute)) return { ...parseConfig('', baseDir, absolute), source: null };
	return parseConfig(readFileSync(absolute, 'utf8'), baseDir, absolute);
}
