import { DatabaseSync } from 'node:sqlite';
import { accessSync, constants, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export type DB = DatabaseSync;

/**
 * Version 1: the schema as it was before migrations were introduced. Uses IF NOT EXISTS so
 * databases created before versioning (user_version = 0) adopt it without changes.
 * Never edit this; add a migration below instead.
 */
const BASE_SCHEMA = `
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

/**
 * Why a folder Semaphore needs to write to isn't usable, in words an admin can act on: which
 * setting, which folder, which user Semaphore runs as, and how to fix it. Used at startup for the
 * database folder (permissions on a mounted Docker volume are the usual cause).
 */
export function unwritableFolderMessage(
	setting: string,
	folder: string,
	code: string,
	uid: number | null = process.getuid?.() ?? null
): string {
	const who = uid === null ? 'the user Semaphore runs as' : `user ${uid}`;
	return (
		`${setting}: can't write to ${folder} (${code}). Semaphore runs as ${who}, which needs to be able to create files there. ` +
		`In Docker the container runs as the "node" user (UID 1000): make the host folder you mounted writable for it, ` +
		`e.g. \`sudo chown -R 1000:1000 /path/on/host\`. Or point ${setting} in config.toml somewhere writable.`
	);
}

/** Open (creating if needed) a SQLite database and apply the schema. Pass ':memory:' for tests. */
export function openDb(path: string): DB {
	if (path !== ':memory:') {
		const folder = dirname(path);
		try {
			mkdirSync(folder, { recursive: true });
			accessSync(folder, constants.W_OK);
		} catch (err) {
			const code = (err as NodeJS.ErrnoException).code ?? String(err);
			throw new Error(unwritableFolderMessage('[database] path', folder, code), { cause: err });
		}
	}
	const db = new DatabaseSync(path);
	for (const [name, value] of PRAGMAS) db.exec(`PRAGMA ${name} = ${value};`);
	migrate(db);
	return db;
}

/**
 * Schema migrations, in order. Migration i brings the database to version i + 1
 * (tracked in `PRAGMA user_version`). Append new ones; never edit or reorder old ones.
 */
export const MIGRATIONS: ReadonlyArray<(db: DB) => void> = [
	// 1: baseline
	(db) => db.exec(BASE_SCHEMA),

	// 2: invite links get optional expiry (NULL = never) and an optional use limit;
	//    @mentions are recorded so the mentioned user can be notified.
	(db) =>
		db.exec(`
			CREATE TABLE invite_links_v2 (
				id INTEGER PRIMARY KEY AUTOINCREMENT,
				token TEXT NOT NULL UNIQUE,
				group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
				created_by INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
				created_at INTEGER NOT NULL DEFAULT (unixepoch('subsec') * 1000),
				expires_at INTEGER,          -- NULL = never expires
				max_uses INTEGER,            -- NULL = unlimited
				revoked_at INTEGER,
				uses INTEGER NOT NULL DEFAULT 0
			);
			INSERT INTO invite_links_v2 (id, token, group_id, created_by, created_at, expires_at, revoked_at, uses)
				SELECT id, token, group_id, created_by, created_at, expires_at, revoked_at, uses FROM invite_links;
			DROP TABLE invite_links;
			ALTER TABLE invite_links_v2 RENAME TO invite_links;
			CREATE INDEX invite_links_by_group ON invite_links (group_id);

			CREATE TABLE mentions (
				id INTEGER PRIMARY KEY AUTOINCREMENT,
				message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
				user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
				UNIQUE (message_id, user_id)
			);
			CREATE INDEX mentions_by_user ON mentions (user_id, id);
		`),

	// 3: file uploads. Channels can turn uploads off; uploaded files are attachments of a
	//    message, stored on disk under a random name in the configured uploads folder.
	(db) =>
		db.exec(`
			ALTER TABLE channels ADD COLUMN uploads_enabled INTEGER NOT NULL DEFAULT 1;

			CREATE TABLE attachments (
				id INTEGER PRIMARY KEY AUTOINCREMENT,
				message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
				stored_name TEXT NOT NULL UNIQUE,  -- random; the file's name on disk
				original_name TEXT NOT NULL,       -- sanitized name the uploader used
				mime_type TEXT NOT NULL,           -- sniffed from the bytes, never the client's claim
				size INTEGER NOT NULL,
				created_at INTEGER NOT NULL DEFAULT (unixepoch('subsec') * 1000)
			);
			CREATE INDEX attachments_by_message ON attachments (message_id);
		`),

	// 4: attachments can also belong to a direct message. Exactly one of message_id and
	//    direct_message_id is set. (Rebuilt, as SQLite can't relax NOT NULL in place.)
	(db) =>
		db.exec(`
			CREATE TABLE attachments_v4 (
				id INTEGER PRIMARY KEY AUTOINCREMENT,
				message_id INTEGER REFERENCES messages(id) ON DELETE CASCADE,
				direct_message_id INTEGER REFERENCES direct_messages(id) ON DELETE CASCADE,
				stored_name TEXT NOT NULL UNIQUE,
				original_name TEXT NOT NULL,
				mime_type TEXT NOT NULL,
				size INTEGER NOT NULL,
				created_at INTEGER NOT NULL DEFAULT (unixepoch('subsec') * 1000),
				CHECK ((message_id IS NULL) <> (direct_message_id IS NULL))
			);
			INSERT INTO attachments_v4 (id, message_id, stored_name, original_name, mime_type, size, created_at)
				SELECT id, message_id, stored_name, original_name, mime_type, size, created_at FROM attachments;
			DROP TABLE attachments;
			ALTER TABLE attachments_v4 RENAME TO attachments;
			CREATE INDEX attachments_by_message ON attachments (message_id);
			CREATE INDEX attachments_by_direct_message ON attachments (direct_message_id);
		`),

	// 5: each member's own order for their group tabs. NULL = not arranged yet; those come
	//    after arranged groups, alphabetically.
	(db) => db.exec('ALTER TABLE group_members ADD COLUMN position INTEGER;'),

	// 6: profile pictures. avatar_name is the stored file in the uploads folder (NULL = none,
	//    shown as initials); avatar_type is its image type, sniffed from its bytes.
	(db) =>
		db.exec(`
			ALTER TABLE users ADD COLUMN avatar_name TEXT;
			ALTER TABLE users ADD COLUMN avatar_type TEXT;
			CREATE UNIQUE INDEX users_by_avatar ON users (avatar_name);
		`),

	// 7: deleted accounts. The row stays (so their messages remain, as "Deleted user") but is
	//    scrubbed; deleted_at marks it so it can't be messaged, invited or found.
	(db) => db.exec('ALTER TABLE users ADD COLUMN deleted_at INTEGER;'),

	// 8: one pinned message per channel, shown to everyone in the channel with a yellow
	// highlight. The group creator sets or clears it; deleting the channel (or its group), or
	// deleting the pinned message, removes the pin by cascade.
	(db) =>
		db.exec(`
			CREATE TABLE channel_pins (
				channel_id INTEGER PRIMARY KEY REFERENCES channels(id) ON DELETE CASCADE,
				message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
				pinned_by INTEGER NOT NULL REFERENCES users(id),
				pinned_at INTEGER NOT NULL DEFAULT (unixepoch('subsec') * 1000)
			);
		`),

	// 9: disappearing messages. A channel (set by the group creator) or a DM conversation (set
	//    by either person) can have its new messages deleted after disappear_after seconds
	//    (NULL = kept). Each message records when it expires, fixed when it's sent.
	(db) =>
		db.exec(`
			ALTER TABLE channels ADD COLUMN disappear_after INTEGER;
			CREATE TABLE dm_settings (
				user_low INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
				user_high INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
				disappear_after INTEGER,
				PRIMARY KEY (user_low, user_high),
				CHECK (user_low < user_high)
			);
			ALTER TABLE messages ADD COLUMN expires_at INTEGER;
			ALTER TABLE direct_messages ADD COLUMN expires_at INTEGER;
			CREATE INDEX messages_by_expiry ON messages (expires_at) WHERE expires_at IS NOT NULL;
			CREATE INDEX direct_messages_by_expiry ON direct_messages (expires_at) WHERE expires_at IS NOT NULL;
		`)
];

export const SCHEMA_VERSION = MIGRATIONS.length;

/**
 * SQL condition: the message aliased `alias` (in messages or direct_messages) hasn't expired.
 * Every read of messages uses it, so a disappeared message is never shown, even in the moments
 * before the sweeper deletes it.
 */
export const notExpired = (alias: string) =>
	`(${alias}.expires_at IS NULL OR ${alias}.expires_at > unixepoch('subsec') * 1000)`;

/** Apply any migrations the database hasn't had yet, each in its own transaction. */
export function migrate(db: DB): void {
	const { user_version: current } = db.prepare('PRAGMA user_version').get() as { user_version: number };
	if (current > SCHEMA_VERSION) {
		throw new Error(`Database schema v${current} is newer than this app (v${SCHEMA_VERSION}).`);
	}
	for (let version = current; version < SCHEMA_VERSION; version++) {
		transaction(db, () => {
			MIGRATIONS[version](db);
			db.exec(`PRAGMA user_version = ${version + 1}`);
		});
	}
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
