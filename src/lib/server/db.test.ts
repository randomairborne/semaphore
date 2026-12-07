import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { PRAGMAS, openDb, transaction } from './db';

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
	let dir: string | undefined;
	afterEach(() => {
		if (dir) rmSync(dir, { recursive: true, force: true });
		dir = undefined;
	});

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
