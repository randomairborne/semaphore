import { describe, expect, it } from 'vitest';
import {
	SESSION_TTL_MS,
	authenticate,
	createSession,
	deleteSession,
	findPublicUserByHandle,
	findPublicUserById,
	hashPassword,
	normalizeHandle,
	registerUser,
	updateProfile,
	validateDisplayName,
	validateEmail,
	validateHandle,
	validatePassword,
	validateSession,
	verifyPassword
} from './auth';
import { ChatError } from './types';
import { testDb } from './test-utils';

const input = {
	email: 'Alice@Example.com',
	handle: 'Alice_1',
	password: 'hunter2hunter2',
	displayName: 'Alice'
};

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
	it('normalizes handles: strips a leading @, trims, lowercases', () => {
		expect(normalizeHandle('  @Bob_99 ')).toBe('bob_99');
		expect(validateHandle('@Bob_99')).toBe('bob_99');
	});
	it.each(['', 'ab', 'a'.repeat(21), 'has space', 'dash-ed', 'émile', 'a@b.co'])(
		'rejects invalid handle %j',
		(handle) => {
			expect(() => validateHandle(handle)).toThrow(ChatError);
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
	it('registers with a normalized email and handle and logs in case-insensitively', () => {
		const db = testDb();
		const user = registerUser(db, input);
		expect(user).toMatchObject({ email: 'alice@example.com', handle: 'alice_1', displayName: 'Alice' });
		expect(authenticate(db, 'ALICE@example.com', input.password)).toEqual(user);
	});
	it('rejects a duplicate email with 409', () => {
		const db = testDb();
		registerUser(db, input);
		expect(() =>
			registerUser(db, { ...input, email: 'alice@EXAMPLE.com', handle: 'other' })
		).toThrow(expect.objectContaining({ status: 409 }));
	});
	it('rejects a duplicate handle (case-insensitive) with 409', () => {
		const db = testDb();
		registerUser(db, input);
		expect(() =>
			registerUser(db, { ...input, email: 'other@example.com', handle: '@ALICE_1' })
		).toThrow(expect.objectContaining({ status: 409, message: '@alice_1 is taken.' }));
	});
	it('returns null for a wrong password or unknown email', () => {
		const db = testDb();
		registerUser(db, input);
		expect(authenticate(db, input.email, 'wrong-password')).toBeNull();
		expect(authenticate(db, 'nobody@example.com', input.password)).toBeNull();
	});
});

describe('public user lookups', () => {
	it('find users by handle or id without exposing their email', () => {
		const db = testDb();
		const user = registerUser(db, input);
		const expected = { id: user.id, handle: 'alice_1', displayName: 'Alice' };
		expect(findPublicUserByHandle(db, ' @ALICE_1 ')).toEqual(expected);
		expect(findPublicUserById(db, user.id)).toEqual(expected);
		expect(findPublicUserByHandle(db, 'nobody')).toBeNull();
		expect(findPublicUserById(db, 999)).toBeNull();
	});
	it('cannot look users up by email', () => {
		const db = testDb();
		registerUser(db, input);
		expect(findPublicUserByHandle(db, 'alice@example.com')).toBeNull();
	});
});

describe('updateProfile', () => {
	it('changes handle and display name', () => {
		const db = testDb();
		const user = registerUser(db, input);
		const updated = updateProfile(db, user.id, { handle: '@NewName', displayName: ' Al ' });
		expect(updated).toEqual({ ...user, handle: 'newname', displayName: 'Al' });
		expect(findPublicUserByHandle(db, 'alice_1')).toBeNull();
		expect(findPublicUserByHandle(db, 'newname')?.id).toBe(user.id);
	});
	it('allows keeping your own handle, including changing its case', () => {
		const db = testDb();
		const user = registerUser(db, input);
		expect(updateProfile(db, user.id, { handle: 'ALICE_1', displayName: 'A' }).handle).toBe('alice_1');
	});
	it("rejects someone else's handle and invalid input", () => {
		const db = testDb();
		const user = registerUser(db, input);
		registerUser(db, { ...input, email: 'bob@example.com', handle: 'bob' });
		expect(() => updateProfile(db, user.id, { handle: 'Bob', displayName: 'A' })).toThrow(
			expect.objectContaining({ status: 409 })
		);
		expect(() => updateProfile(db, user.id, { handle: 'x', displayName: 'A' })).toThrow(
			expect.objectContaining({ status: 400 })
		);
		expect(findPublicUserById(db, user.id)?.handle).toBe('alice_1');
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
