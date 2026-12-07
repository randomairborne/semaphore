import { argon2Sync, randomBytes, scryptSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
	ARGON2_PARAMS,
	SESSION_TTL_MS,
	authenticate,
	createSession,
	deleteSession,
	findPublicUserByHandle,
	findPublicUserById,
	hashPassword,
	needsRehash,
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

const status = (n: number) => expect.objectContaining({ status: n });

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

const b64 = (buf: Buffer) => buf.toString('base64').replace(/=+$/, '');
const legacyScrypt = (password: string) => {
	const salt = randomBytes(16);
	return `${salt.toString('hex')}:${scryptSync(password, salt, 64).toString('hex')}`;
};

describe('password hashing', () => {
	it('uses Argon2id with OWASP parameters, in PHC format', async () => {
		expect(await hashPassword('correct horse')).toMatch(
			/^\$argon2id\$v=19\$m=19456,t=2,p=1\$[A-Za-z0-9+/]{22}\$[A-Za-z0-9+/]{43}$/
		);
		expect(ARGON2_PARAMS).toMatchObject({ memory: 19456, passes: 2, parallelism: 1 });
	});
	it('verifies the correct password only', async () => {
		const stored = await hashPassword('correct horse');
		expect(await verifyPassword('correct horse', stored)).toBe(true);
		expect(await verifyPassword('wrong horse', stored)).toBe(false);
		expect(await verifyPassword('', stored)).toBe(false);
	});
	it('salts every hash, so equal passwords hash differently', async () => {
		const [a, b] = await Promise.all([hashPassword('same'), hashPassword('same')]);
		expect(a).not.toBe(b);
		expect(a.split('$')[4]).not.toBe(b.split('$')[4]); // the salt segment
	});
	it('verifies using the parameters stored in the hash, not the current defaults', async () => {
		const salt = randomBytes(16);
		const hash = argon2Sync('argon2id', {
			message: 'pw',
			nonce: salt,
			memory: 8192,
			passes: 1,
			parallelism: 1,
			tagLength: 32
		});
		const stored = `$argon2id$v=19$m=8192,t=1,p=1$${b64(salt)}$${b64(hash)}`;
		expect(await verifyPassword('pw', stored)).toBe(true);
		expect(needsRehash(stored)).toBe(true);
	});
	it('still verifies legacy scrypt hashes', async () => {
		const legacy = legacyScrypt('old password');
		expect(await verifyPassword('old password', legacy)).toBe(true);
		expect(await verifyPassword('wrong', legacy)).toBe(false);
	});
	it.each(['garbage', '', '$argon2i$v=19$m=1,t=1,p=1$aaaa$bbbb', 'zz:yy', '$argon2id$v=19$m=x'])(
		'rejects malformed stored hash %j',
		async (bad) => expect(await verifyPassword('x', bad)).toBe(false)
	);
	it('flags anything but current Argon2id for rehashing', async () => {
		expect(needsRehash(await hashPassword('x'))).toBe(false);
		expect(needsRehash(legacyScrypt('x'))).toBe(true);
	});
	it('does not block the event loop while hashing', async () => {
		// With a synchronous hash, this timer could not fire until hashing finished.
		let ticks = 0;
		const timer = setInterval(() => ticks++, 1);
		await Promise.all(Array.from({ length: 8 }, (_, i) => hashPassword(`pw${i}`)));
		clearInterval(timer);
		expect(ticks).toBeGreaterThan(0);
	});
});

describe('upgrading legacy hashes on login', () => {
	it('replaces a scrypt hash with Argon2id after a successful login only', async () => {
		const db = testDb();
		const user = await registerUser(db, input);
		const legacy = legacyScrypt(input.password);
		db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(legacy, user.id);
		const stored = () =>
			(db.prepare('SELECT password_hash AS h FROM users WHERE id = ?').get(user.id) as { h: string }).h;

		expect(await authenticate(db, input.email, 'wrong-password')).toBeNull();
		expect(stored()).toBe(legacy); // a failed login changes nothing

		expect(await authenticate(db, input.email, input.password)).toEqual(user);
		expect(stored()).toMatch(/^\$argon2id\$/);
		expect(await authenticate(db, input.email, input.password)).toEqual(user); // the new hash works
	});
	it('leaves current hashes alone', async () => {
		const db = testDb();
		const user = await registerUser(db, input);
		const before = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(user.id);
		await authenticate(db, input.email, input.password);
		expect(db.prepare('SELECT password_hash FROM users WHERE id = ?').get(user.id)).toEqual(before);
	});
});

describe('registerUser / authenticate', () => {
	it('registers with a normalized email and handle and logs in case-insensitively', async () => {
		const db = testDb();
		const user = await registerUser(db, input);
		expect(user).toMatchObject({ email: 'alice@example.com', handle: 'alice_1', displayName: 'Alice' });
		expect(await authenticate(db, 'ALICE@example.com', input.password)).toEqual(user);
	});
	it('rejects a duplicate email with 409', async () => {
		const db = testDb();
		await registerUser(db, input);
		await expect(
			registerUser(db, { ...input, email: 'alice@EXAMPLE.com', handle: 'other' })
		).rejects.toThrow(status(409));
	});
	it('rejects a duplicate handle (case-insensitive) with 409', async () => {
		const db = testDb();
		await registerUser(db, input);
		await expect(
			registerUser(db, { ...input, email: 'other@example.com', handle: '@ALICE_1' })
		).rejects.toThrow(expect.objectContaining({ status: 409, message: '@alice_1 is taken.' }));
	});
	it('lets only one of two simultaneous signups for the same handle succeed', async () => {
		const db = testDb();
		const results = await Promise.allSettled([
			registerUser(db, { ...input, email: 'one@example.com' }),
			registerUser(db, { ...input, email: 'two@example.com' })
		]);
		expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
		const rejected = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
		expect(rejected.reason).toMatchObject({ status: 409 });
		expect(db.prepare('SELECT COUNT(*) AS n FROM users').get()).toEqual({ n: 1 });
	});
	it('validates input before doing any hashing work', async () => {
		const db = testDb();
		await expect(registerUser(db, { ...input, password: 'short' })).rejects.toThrow(status(400));
		await expect(registerUser(db, { ...input, email: 'nope' })).rejects.toThrow(status(400));
	});
	it('returns null for a wrong password or unknown email', async () => {
		const db = testDb();
		await registerUser(db, input);
		expect(await authenticate(db, input.email, 'wrong-password')).toBeNull();
		expect(await authenticate(db, 'nobody@example.com', input.password)).toBeNull();
	});
	it('spends comparable time on unknown emails and wrong passwords', async () => {
		const db = testDb();
		await registerUser(db, input);
		await authenticate(db, 'warmup@example.com', 'x'); // computes the one-time dummy hash
		const time = async (email: string) => {
			const start = performance.now();
			for (let i = 0; i < 5; i++) await authenticate(db, email, 'wrong-password');
			return performance.now() - start;
		};
		const unknown = await time('nobody@example.com');
		const known = await time(input.email);
		// An unknown email must not return near-instantly; both do a full Argon2id verify.
		expect(unknown).toBeGreaterThan(known * 0.4);
	});
});

describe('public user lookups', () => {
	it('find users by handle or id without exposing their email', async () => {
		const db = testDb();
		const user = await registerUser(db, input);
		const expected = { id: user.id, handle: 'alice_1', displayName: 'Alice', avatar: null };
		expect(findPublicUserByHandle(db, ' @ALICE_1 ')).toEqual(expected);
		expect(findPublicUserById(db, user.id)).toEqual(expected);
		expect(findPublicUserByHandle(db, 'nobody')).toBeNull();
		expect(findPublicUserById(db, 999)).toBeNull();
	});
	it('cannot look users up by email', async () => {
		const db = testDb();
		await registerUser(db, input);
		expect(findPublicUserByHandle(db, 'alice@example.com')).toBeNull();
	});
});

describe('updateProfile', () => {
	it('changes handle and display name', async () => {
		const db = testDb();
		const user = await registerUser(db, input);
		const updated = updateProfile(db, user.id, { handle: '@NewName', displayName: ' Al ' });
		expect(updated).toEqual({ ...user, handle: 'newname', displayName: 'Al' });
		expect(findPublicUserByHandle(db, 'alice_1')).toBeNull();
		expect(findPublicUserByHandle(db, 'newname')?.id).toBe(user.id);
	});
	it('allows keeping your own handle, including changing its case', async () => {
		const db = testDb();
		const user = await registerUser(db, input);
		expect(updateProfile(db, user.id, { handle: 'ALICE_1', displayName: 'A' }).handle).toBe('alice_1');
	});
	it("rejects someone else's handle and invalid input", async () => {
		const db = testDb();
		const user = await registerUser(db, input);
		await registerUser(db, { ...input, email: 'bob@example.com', handle: 'bob' });
		expect(() => updateProfile(db, user.id, { handle: 'Bob', displayName: 'A' })).toThrow(status(409));
		expect(() => updateProfile(db, user.id, { handle: 'x', displayName: 'A' })).toThrow(status(400));
		expect(findPublicUserById(db, user.id)?.handle).toBe('alice_1');
	});
});

describe('sessions', () => {
	it('round-trips a session token to its user', async () => {
		const db = testDb();
		const user = await registerUser(db, input);
		const token = createSession(db, user.id);
		expect(validateSession(db, token)).toEqual(user);
	});
	it('stores only a hash of the token', async () => {
		const db = testDb();
		const user = await registerUser(db, input);
		const token = createSession(db, user.id);
		const ids = db.prepare('SELECT id FROM sessions').all() as { id: string }[];
		expect(ids.map((r) => r.id)).not.toContain(token);
	});
	it('rejects and removes expired sessions', async () => {
		const db = testDb();
		const user = await registerUser(db, input);
		const token = createSession(db, user.id, 0);
		expect(validateSession(db, token, SESSION_TTL_MS + 1)).toBeNull();
		expect(db.prepare('SELECT COUNT(*) AS n FROM sessions').get()).toEqual({ n: 0 });
	});
	it('invalidates deleted sessions and unknown tokens', async () => {
		const db = testDb();
		const user = await registerUser(db, input);
		const token = createSession(db, user.id);
		deleteSession(db, token);
		expect(validateSession(db, token)).toBeNull();
		expect(validateSession(db, 'not-a-token')).toBeNull();
	});
});
