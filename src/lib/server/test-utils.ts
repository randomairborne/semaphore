import { openDb, type DB } from './db';
import { hashPassword } from './auth';
import type { Account } from './types';

export const TEST_PASSWORD = 'password123';

/** Hashed once for the whole test run; real signup is covered by auth.test.ts. */
const TEST_PASSWORD_HASH = await hashPassword(TEST_PASSWORD);

export function testDb() {
	return openDb(':memory:');
}

let counter = 0;

/**
 * Insert a user directly (no per-user hashing), so test setups stay synchronous and fast.
 * `name` becomes the handle and display name, and `<name>@example.com` the email.
 */
export function makeUser(db: DB, name = `user${++counter}`): Account {
	const email = `${name}@example.com`;
	const { lastInsertRowid } = db
		.prepare('INSERT INTO users (email, handle, display_name, password_hash) VALUES (?, ?, ?, ?)')
		.run(email, name, name, TEST_PASSWORD_HASH);
	return { id: Number(lastInsertRowid), email, handle: name, displayName: name, avatar: null };
}
