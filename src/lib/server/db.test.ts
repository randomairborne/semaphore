import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { MIGRATIONS, PRAGMAS, SCHEMA_VERSION, migrate, openDb, transaction, unwritableFolderMessage } from './db';

let dir: string | undefined;
afterEach(() => {
	if (dir) rmSync(dir, { recursive: true, force: true });
	dir = undefined;
});

describe('openDb', () => {
	it('creates all tables', () => {
		const db = openDb(':memory:');
		const tables = (
			db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]
		).map((t) => t.name);
		expect(tables).toEqual(
			expect.arrayContaining([
				'users',
				'sessions',
				'groups',
				'group_members',
				'channels',
				'messages',
				'invites',
				'direct_messages'
			])
		);
	});

	it('is idempotent when the schema already exists', () => {
		const db = openDb(':memory:');
		expect(() => db.exec('SELECT 1')).not.toThrow();
	});

	it('enforces foreign keys', () => {
		const db = openDb(':memory:');
		expect(() =>
			db.prepare('INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)').run('x', 999, 0)
		).toThrow();
	});
});

describe('openDb folder problems', () => {
	it('explains an unwritable database folder in terms an admin can act on', () => {
		dir = mkdtempSync(join(tmpdir(), 'chat-perm-'));
		const blocker = join(dir, 'file');
		writeFileSync(blocker, 'x');
		// A folder can't be created under a plain file, as a folder can't be under a root-owned mount.
		expect(() => openDb(join(blocker, 'live', 'chat.db'))).toThrow(
			/^\[database\] path: can't write to .*file\/live \(E\w+\)\. Semaphore runs as user \d+.*UID 1000.*chown/s
		);
	});

	it('unwritableFolderMessage names the setting, folder, error and user', () => {
		const message = unwritableFolderMessage('[backup] directory', '/backups', 'EACCES', 1000);
		expect(message).toContain("[backup] directory: can't write to /backups (EACCES)");
		expect(message).toContain('Semaphore runs as user 1000');
		expect(message).toContain('sudo chown -R 1000:1000');
		expect(unwritableFolderMessage('[x]', '/y', 'EACCES', null)).toContain('the user Semaphore runs as');
	});
});

describe('transaction', () => {
	it('commits on success', () => {
		const db = openDb(':memory:');
		transaction(db, () => {
			db.prepare("INSERT INTO users (email, handle, display_name, password_hash) VALUES ('a@b.co', 'a', 'a', 'x')").run();
		});
		expect(db.prepare('SELECT COUNT(*) AS n FROM users').get()).toEqual({ n: 1 });
	});

	it('rolls back and rethrows on failure', () => {
		const db = openDb(':memory:');
		expect(() =>
			transaction(db, () => {
				db.prepare("INSERT INTO users (email, handle, display_name, password_hash) VALUES ('a@b.co', 'a', 'a', 'x')").run();
				throw new Error('boom');
			})
		).toThrow('boom');
		expect(db.prepare('SELECT COUNT(*) AS n FROM users').get()).toEqual({ n: 0 });
	});
});

describe('pragmas', () => {
	// WAL and mmap only apply to file-backed databases, so test against a temp file.

	const read = (db: ReturnType<typeof openDb>, name: string) =>
		Object.values(db.prepare(`PRAGMA ${name}`).get() as object)[0];

	it('applies every tuning pragma to a file database', () => {
		dir = mkdtempSync(join(tmpdir(), 'chat-db-'));
		const db = openDb(join(dir, 'nested', 'test.db'));
		expect(read(db, 'journal_mode')).toBe('wal');
		expect(read(db, 'synchronous')).toBe(1); // NORMAL
		expect(read(db, 'cache_size')).toBe(-65536);
		expect(read(db, 'mmap_size')).toBe(268435456);
		expect(read(db, 'temp_store')).toBe(2); // MEMORY
		expect(read(db, 'busy_timeout')).toBe(5000);
		expect(read(db, 'foreign_keys')).toBe(1);
		db.close();
	});

	it('covers the expected set of pragmas', () => {
		expect(PRAGMAS.map(([name]) => name)).toEqual([
			'journal_mode',
			'synchronous',
			'cache_size',
			'mmap_size',
			'temp_store',
			'busy_timeout',
			'foreign_keys'
		]);
	});
});

describe('ids', () => {
	it('never reuses a deleted channel id, so stale links cannot point at a new channel', () => {
		const db = openDb(':memory:');
		db.prepare("INSERT INTO users (email, handle, display_name, password_hash) VALUES ('a@b.co', 'a', 'a', 'x')").run();
		db.prepare("INSERT INTO groups (name, owner_id) VALUES ('g', 1)").run();
		const add = (name: string) =>
			Number(db.prepare('INSERT INTO channels (group_id, name) VALUES (1, ?)').run(name).lastInsertRowid);
		add('one');
		const two = add('two');
		db.prepare('DELETE FROM channels WHERE id = ?').run(two);
		expect(add('three')).toBeGreaterThan(two);
	});
});

describe('migrations', () => {
	const version = (db: ReturnType<typeof openDb>) =>
		(db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
	const columns = (db: ReturnType<typeof openDb>, table: string) =>
		db.prepare(`PRAGMA table_info(${table})`).all() as { name: string; notnull: number }[];

	it('brings a fresh database to the latest version', () => {
		const db = openDb(':memory:');
		expect(version(db)).toBe(SCHEMA_VERSION);
		const link = columns(db, 'invite_links');
		expect(link.find((c) => c.name === 'max_uses')).toBeDefined();
		expect(link.find((c) => c.name === 'expires_at')?.notnull).toBe(0);
		expect(columns(db, 'mentions').map((c) => c.name)).toEqual(['id', 'message_id', 'user_id']);
		expect(columns(db, 'channels').map((c) => c.name)).toContain('uploads_enabled');
		expect(columns(db, 'attachments').map((c) => c.name)).toEqual([
			'id',
			'message_id',
			'direct_message_id',
			'stored_name',
			'original_name',
			'mime_type',
			'size',
			'created_at'
		]);
	});

	it('turns uploads on for channels that existed before migration 3', () => {
		const db = new DatabaseSync(':memory:');
		db.exec('PRAGMA foreign_keys = ON');
		MIGRATIONS[0](db);
		MIGRATIONS[1](db);
		db.exec(`
			INSERT INTO users (id, email, handle, display_name, password_hash) VALUES (1, 'a@b.co', 'a', 'A', 'x');
			INSERT INTO groups (id, name, owner_id) VALUES (1, 'G', 1);
			INSERT INTO channels (id, group_id, name) VALUES (1, 1, 'general');
			PRAGMA user_version = 2;
		`);
		migrate(db);
		expect(db.prepare('SELECT uploads_enabled FROM channels').get()).toEqual({ uploads_enabled: 1 });
	});

	it('keeps channel attachments through migration 4, and requires exactly one owner', () => {
		const db = new DatabaseSync(':memory:');
		db.exec('PRAGMA foreign_keys = ON');
		for (const m of MIGRATIONS.slice(0, 3)) m(db);
		db.exec(`
			INSERT INTO users (id, email, handle, display_name, password_hash) VALUES (1, 'a@b.co', 'a', 'A', 'x');
			INSERT INTO groups (id, name, owner_id) VALUES (1, 'G', 1);
			INSERT INTO channels (id, group_id, name) VALUES (1, 1, 'general');
			INSERT INTO messages (id, channel_id, user_id, body) VALUES (1, 1, 1, '');
			INSERT INTO attachments (id, message_id, stored_name, original_name, mime_type, size)
				VALUES (5, 1, 'abc', 'kept.txt', 'application/octet-stream', 3);
			PRAGMA user_version = 3;
		`);
		migrate(db);
		expect(db.prepare('SELECT id, message_id, direct_message_id, original_name FROM attachments').all()).toEqual([
			{ id: 5, message_id: 1, direct_message_id: null, original_name: 'kept.txt' }
		]);
		const insert = (messageId: number | null, dmId: number | null) =>
			db
				.prepare(
					"INSERT INTO attachments (message_id, direct_message_id, stored_name, original_name, mime_type, size) VALUES (?, ?, hex(randomblob(16)), 'x', 'x', 1)"
				)
				.run(messageId, dmId);
		expect(() => insert(null, null)).toThrow(/CHECK constraint/);
		db.exec("INSERT INTO direct_messages (id, sender_id, recipient_id, body) VALUES (1, 1, 1, 'hi')");
		expect(() => insert(1, 1)).toThrow(/CHECK constraint/);
		expect(Number(insert(null, 1).lastInsertRowid)).toBe(6); // ids continue past the copied rows
	});

	it('adds profile pictures in migration 6, keeping existing users (who start with none)', () => {
		const db = new DatabaseSync(':memory:');
		db.exec('PRAGMA foreign_keys = ON');
		for (const m of MIGRATIONS.slice(0, 5)) m(db);
		db.exec(`
			INSERT INTO users (id, email, handle, display_name, password_hash) VALUES (1, 'a@b.co', 'a', 'A', 'x');
			PRAGMA user_version = 5;
		`);
		migrate(db);
		expect(db.prepare('SELECT id, handle, avatar_name, avatar_type FROM users').all()).toEqual([
			{ id: 1, handle: 'a', avatar_name: null, avatar_type: null }
		]);
		// A stored picture belongs to one person only.
		db.exec("INSERT INTO users (id, email, handle, display_name, password_hash) VALUES (2, 'b@b.co', 'b', 'B', 'x')");
		db.exec("UPDATE users SET avatar_name = 'same' WHERE id = 1");
		expect(() => db.exec("UPDATE users SET avatar_name = 'same' WHERE id = 2")).toThrow(/UNIQUE/);
	});

	it('adds deleted_at in migration 7; existing accounts are not deleted', () => {
		const db = new DatabaseSync(':memory:');
		db.exec('PRAGMA foreign_keys = ON');
		for (const m of MIGRATIONS.slice(0, 6)) m(db);
		db.exec(`
			INSERT INTO users (id, email, handle, display_name, password_hash) VALUES (1, 'a@b.co', 'a', 'A', 'x');
			PRAGMA user_version = 6;
		`);
		migrate(db);
		expect(db.prepare('SELECT id, deleted_at FROM users').all()).toEqual([{ id: 1, deleted_at: null }]);
	});

	it('adds channel pins in migration 8: one per channel, gone with its channel or message', () => {
		const db = new DatabaseSync(':memory:');
		db.exec('PRAGMA foreign_keys = ON');
		for (const m of MIGRATIONS.slice(0, 7)) m(db);
		db.exec(`
			INSERT INTO users (id, email, handle, display_name, password_hash) VALUES (1, 'a@b.co', 'a', 'A', 'x');
			INSERT INTO groups (id, name, owner_id) VALUES (1, 'G', 1);
			INSERT INTO channels (id, group_id, name) VALUES (1, 1, 'general');
			INSERT INTO messages (id, channel_id, user_id, body) VALUES (1, 1, 1, 'hi'), (2, 1, 1, 'there');
			PRAGMA user_version = 7;
		`);
		migrate(db);
		db.exec('INSERT INTO channel_pins (channel_id, message_id, pinned_by) VALUES (1, 1, 1)');
		expect(() => db.exec('INSERT INTO channel_pins (channel_id, message_id, pinned_by) VALUES (1, 2, 1)')).toThrow(/UNIQUE|PRIMARY KEY/);
		db.exec('DELETE FROM messages WHERE id = 1');
		expect(db.prepare('SELECT COUNT(*) AS n FROM channel_pins').get()).toEqual({ n: 0 });
	});

	it('adds disappearing messages in migration 9: existing channels and messages are kept', () => {
		const db = new DatabaseSync(':memory:');
		db.exec('PRAGMA foreign_keys = ON');
		for (const m of MIGRATIONS.slice(0, 8)) m(db);
		db.exec(`
			INSERT INTO users (id, email, handle, display_name, password_hash) VALUES (1, 'a@b.co', 'a', 'A', 'x'), (2, 'b@b.co', 'b', 'B', 'x');
			INSERT INTO groups (id, name, owner_id) VALUES (1, 'G', 1);
			INSERT INTO channels (id, group_id, name) VALUES (1, 1, 'general');
			INSERT INTO messages (id, channel_id, user_id, body) VALUES (1, 1, 1, 'hi');
			INSERT INTO direct_messages (id, sender_id, recipient_id, body) VALUES (1, 1, 2, 'yo');
			PRAGMA user_version = 8;
		`);
		migrate(db);
		expect(db.prepare('SELECT disappear_after FROM channels').get()).toEqual({ disappear_after: null });
		expect(db.prepare('SELECT expires_at FROM messages').get()).toEqual({ expires_at: null });
		expect(db.prepare('SELECT expires_at FROM direct_messages').get()).toEqual({ expires_at: null });
		// A DM setting is stored once per pair, lowest id first, and goes with either account.
		db.exec('INSERT INTO dm_settings (user_low, user_high, disappear_after) VALUES (1, 2, 3600)');
		expect(() => db.exec('INSERT INTO dm_settings (user_low, user_high, disappear_after) VALUES (2, 1, 60)')).toThrow(/CHECK/);
		db.exec('DELETE FROM direct_messages; DELETE FROM users WHERE id = 2');
		expect(db.prepare('SELECT COUNT(*) AS n FROM dm_settings').get()).toEqual({ n: 0 });
	});

	it('upgrades a pre-versioning (v0) database without losing data', () => {
		dir = mkdtempSync(join(tmpdir(), 'chat-mig-'));
		const path = join(dir, 'legacy.db');
		// Simulate a database created before migrations existed: baseline tables, user_version 0.
		const legacy = new DatabaseSync(path);
		legacy.exec('PRAGMA foreign_keys = ON');
		MIGRATIONS[0](legacy);
		legacy.exec(`
			INSERT INTO users (id, email, handle, display_name, password_hash) VALUES (1, 'a@b.co', 'a', 'A', 'x');
			INSERT INTO groups (id, name, owner_id) VALUES (1, 'G', 1);
			INSERT INTO invite_links (id, token, group_id, created_by, expires_at, uses)
				VALUES (7, 'tok_tok_tok_tok_tok_', 1, 1, 123, 2);
		`);
		expect(version(legacy as never)).toBe(0);
		legacy.close();

		const db = openDb(path);
		expect(version(db)).toBe(SCHEMA_VERSION);
		expect(db.prepare('SELECT id, token, expires_at, max_uses, uses FROM invite_links').all()).toEqual([
			{ id: 7, token: 'tok_tok_tok_tok_tok_', expires_at: 123, max_uses: null, uses: 2 }
		]);
		expect(db.prepare('SELECT handle FROM users').all()).toEqual([{ handle: 'a' }]);
		// AUTOINCREMENT continues past the copied rows.
		db.prepare("INSERT INTO invite_links (token, group_id, created_by) VALUES ('t2t2t2t2t2t2t2t2', 1, 1)").run();
		expect(db.prepare("SELECT id FROM invite_links WHERE token = 't2t2t2t2t2t2t2t2'").get()).toEqual({ id: 8 });
		db.close();
	});

	it('is a no-op when reopening an up-to-date database', () => {
		dir = mkdtempSync(join(tmpdir(), 'chat-mig-'));
		const path = join(dir, 'x.db');
		openDb(path).close();
		const db = openDb(path);
		expect(version(db)).toBe(SCHEMA_VERSION);
		db.close();
	});

	it('refuses to open a database from a newer version of the app', () => {
		const db = openDb(':memory:');
		db.exec(`PRAGMA user_version = ${SCHEMA_VERSION + 1}`);
		expect(() => migrate(db)).toThrow(/newer than this app/);
	});
});
