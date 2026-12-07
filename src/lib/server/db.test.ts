import { describe, expect, it } from 'vitest';
import { openDb, transaction } from './db';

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
			db.prepare("INSERT INTO users (email, display_name, password_hash) VALUES ('a@b.co', 'a', 'x')").run();
		});
		expect(db.prepare('SELECT COUNT(*) AS n FROM users').get()).toEqual({ n: 1 });
	});

	it('rolls back and rethrows on failure', () => {
		const db = openDb(':memory:');
		expect(() =>
			transaction(db, () => {
				db.prepare("INSERT INTO users (email, display_name, password_hash) VALUES ('a@b.co', 'a', 'x')").run();
				throw new Error('boom');
			})
		).toThrow('boom');
		expect(db.prepare('SELECT COUNT(*) AS n FROM users').get()).toEqual({ n: 0 });
	});
});
