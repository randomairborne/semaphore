import { describe, expect, it } from 'vitest';
import {
	SESSION_TTL_MS,
	authenticate,
	createSession,
	deleteSession,
	findUserByEmail,
	findUserById,
	hashPassword,
	registerUser,
	validateDisplayName,
	validateEmail,
	validatePassword,
	validateSession,
	verifyPassword
} from './auth';
import { ChatError } from './types';
import { testDb } from './test-utils';

const input = { email: 'Alice@Example.com', password: 'hunter2hunter2', displayName: 'Alice' };

describe('validation', () => {
	it('normalizes valid emails', () => {
		expect(validateEmail('  Bob@Example.COM ')).toBe('bob@example.com');
	});
	it.each(['', 'bob', 'bob@', '@example.com', 'bob@example', 'b ob@example.com'])(
		'rejects invalid email %j',
		(email) => {
			expect(() => validateEmail(email)).toThrow(ChatError);
		}
	);
	it('requires passwords of at least 8 characters', () => {
		expect(() => validatePassword('short')).toThrow(/at least 8/);
		expect(() => validatePassword('longenough')).not.toThrow();
	});
	it('trims display names and enforces length', () => {
		expect(validateDisplayName('  Al  ')).toBe('Al');
		expect(() => validateDisplayName('   ')).toThrow(ChatError);
		expect(() => validateDisplayName('x'.repeat(41))).toThrow(ChatError);
	});
});

describe('password hashing', () => {
	it('verifies the correct password only', () => {
		const stored = hashPassword('correct horse');
		expect(verifyPassword('correct horse', stored)).toBe(true);
		expect(verifyPassword('wrong horse', stored)).toBe(false);
	});
	it('salts hashes so equal passwords differ', () => {
		expect(hashPassword('same')).not.toBe(hashPassword('same'));
	});
	it('rejects malformed stored hashes', () => {
		expect(verifyPassword('x', 'garbage')).toBe(false);
	});
});

describe('registerUser / authenticate', () => {
	it('registers with a normalized email and logs in case-insensitively', () => {
		const db = testDb();
		const user = registerUser(db, input);
		expect(user).toMatchObject({ email: 'alice@example.com', displayName: 'Alice' });
		expect(authenticate(db, 'ALICE@example.com', input.password)).toEqual(user);
	});
	it('rejects a duplicate email with 409', () => {
		const db = testDb();
		registerUser(db, input);
		expect(() => registerUser(db, { ...input, email: 'alice@EXAMPLE.com' })).toThrow(
			expect.objectContaining({ status: 409 })
		);
	});
	it('returns null for a wrong password or unknown email', () => {
		const db = testDb();
		registerUser(db, input);
		expect(authenticate(db, input.email, 'wrong-password')).toBeNull();
		expect(authenticate(db, 'nobody@example.com', input.password)).toBeNull();
	});
	it('finds users by email and id', () => {
		const db = testDb();
		const user = registerUser(db, input);
		expect(findUserByEmail(db, ' alice@example.com ')).toEqual(user);
		expect(findUserById(db, user.id)).toEqual(user);
		expect(findUserById(db, 999)).toBeNull();
	});
});

describe('sessions', () => {
	it('round-trips a session token to its user', () => {
		const db = testDb();
		const user = registerUser(db, input);
		const token = createSession(db, user.id);
		expect(validateSession(db, token)).toEqual(user);
	});
	it('stores only a hash of the token', () => {
		const db = testDb();
		const user = registerUser(db, input);
		const token = createSession(db, user.id);
		const ids = db.prepare('SELECT id FROM sessions').all() as { id: string }[];
		expect(ids.map((r) => r.id)).not.toContain(token);
	});
	it('rejects and removes expired sessions', () => {
		const db = testDb();
		const user = registerUser(db, input);
		const token = createSession(db, user.id, 0);
		expect(validateSession(db, token, SESSION_TTL_MS + 1)).toBeNull();
		expect(db.prepare('SELECT COUNT(*) AS n FROM sessions').get()).toEqual({ n: 0 });
	});
	it('invalidates deleted sessions and unknown tokens', () => {
		const db = testDb();
		const user = registerUser(db, input);
		const token = createSession(db, user.id);
		deleteSession(db, token);
		expect(validateSession(db, token)).toBeNull();
		expect(validateSession(db, 'not-a-token')).toBeNull();
	});
});
