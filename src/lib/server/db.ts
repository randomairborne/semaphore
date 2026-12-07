import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export type DB = DatabaseSync;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
	id INTEGER PRIMARY KEY,
	email TEXT NOT NULL UNIQUE COLLATE NOCASE, -- private: only ever shown to its owner
	handle TEXT NOT NULL UNIQUE COLLATE NOCASE, -- public, user-chosen, unique within the app
	display_name TEXT NOT NULL,
	password_hash TEXT NOT NULL,
	created_at INTEGER NOT NULL DEFAULT (unixepoch('subsec') * 1000)
);

CREATE TABLE IF NOT EXISTS sessions (
	id TEXT PRIMARY KEY, -- sha256 of the cookie token
	user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS groups (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	name TEXT NOT NULL,
	owner_id INTEGER NOT NULL REFERENCES users(id),
	created_at INTEGER NOT NULL DEFAULT (unixepoch('subsec') * 1000)
);

CREATE TABLE IF NOT EXISTS group_members (
	group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
	user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	role TEXT NOT NULL CHECK (role IN ('owner', 'member')),
	joined_at INTEGER NOT NULL DEFAULT (unixepoch('subsec') * 1000),
	PRIMARY KEY (group_id, user_id)
);

CREATE TABLE IF NOT EXISTS channels (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
	name TEXT NOT NULL,
	created_at INTEGER NOT NULL DEFAULT (unixepoch('subsec') * 1000),
	UNIQUE (group_id, name)
);

CREATE TABLE IF NOT EXISTS messages (
	id INTEGER PRIMARY KEY,
	channel_id INTEGER NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
	user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	body TEXT NOT NULL,
	created_at INTEGER NOT NULL DEFAULT (unixepoch('subsec') * 1000)
);
CREATE INDEX IF NOT EXISTS messages_by_channel ON messages (channel_id, id);

CREATE TABLE IF NOT EXISTS invites (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
	inviter_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	invitee_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined')),
	created_at INTEGER NOT NULL DEFAULT (unixepoch('subsec') * 1000)
);

CREATE TABLE IF NOT EXISTS invite_links (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	token TEXT NOT NULL UNIQUE, -- random, URL-safe; the link is /invite/<token>
	group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
	created_by INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	created_at INTEGER NOT NULL DEFAULT (unixepoch('subsec') * 1000),
	expires_at INTEGER NOT NULL,
	revoked_at INTEGER,
	uses INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS invite_links_by_group ON invite_links (group_id);

CREATE TABLE IF NOT EXISTS direct_messages (
	id INTEGER PRIMARY KEY,
	sender_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	recipient_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	body TEXT NOT NULL,
	invite_id INTEGER REFERENCES invites(id) ON DELETE SET NULL,
	created_at INTEGER NOT NULL DEFAULT (unixepoch('subsec') * 1000)
);
CREATE INDEX IF NOT EXISTS dm_by_sender ON direct_messages (sender_id, recipient_id, id);
CREATE INDEX IF NOT EXISTS dm_by_recipient ON direct_messages (recipient_id, sender_id, id);
`;

/**
 * Connection tuning, applied on every open:
 * - WAL lets readers proceed while a write is in progress; NORMAL sync is safe under WAL
 *   (a crash can lose the last commits but never corrupts the database).
 * - ~64 MiB page cache (negative = KiB), 256 MiB memory-mapped I/O, temp tables in RAM.
 * - Wait up to 5s for a lock instead of failing immediately with SQLITE_BUSY.
 * - Enforce foreign keys (SQLite leaves them off by default); cascading deletes rely on this.
 */
export const PRAGMAS: ReadonlyArray<readonly [string, string]> = [
	['journal_mode', 'WAL'],
	['synchronous', 'NORMAL'],
	['cache_size', '-65536'],
	['mmap_size', '268435456'],
	['temp_store', 'MEMORY'],
	['busy_timeout', '5000'],
	['foreign_keys', 'ON']
];

/** Open (creating if needed) a SQLite database and apply the schema. Pass ':memory:' for tests. */
export function openDb(path: string): DB {
	if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
	const db = new DatabaseSync(path);
	for (const [name, value] of PRAGMAS) db.exec(`PRAGMA ${name} = ${value};`);
	db.exec(SCHEMA);
	return db;
}

/** Run `fn` inside a transaction, rolling back if it throws. */
export function transaction<T>(db: DB, fn: () => T): T {
	db.exec('BEGIN');
	try {
		const result = fn();
		db.exec('COMMIT');
		return result;
	} catch (err) {
		db.exec('ROLLBACK');
		throw err;
	}
}
