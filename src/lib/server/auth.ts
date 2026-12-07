import { argon2, createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import type { DB } from './db';
import { ChatError, type Account, type PublicUser } from './types';

export const SESSION_COOKIE = 'session';
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const HANDLE_RE = /^[a-z0-9_]{3,20}$/;

// ---- validation -----------------------------------------------------------

export function normalizeEmail(email: string): string {
	return email.trim().toLowerCase();
}

export function validateEmail(email: string): string {
	const normalized = normalizeEmail(email);
	if (!EMAIL_RE.test(normalized) || normalized.length > 254) {
		throw new ChatError(400, 'Enter a valid email address.');
	}
	return normalized;
}

/** Handles are stored lowercase without the leading "@" users often type. */
export function normalizeHandle(handle: string): string {
	return handle.trim().replace(/^@/, '').toLowerCase();
}

export function validateHandle(handle: string): string {
	const normalized = normalizeHandle(handle);
	if (!HANDLE_RE.test(normalized)) {
		throw new ChatError(400, 'Handles are 3–20 characters: letters, numbers and _.');
	}
	return normalized;
}

export function validatePassword(password: string): void {
	if (password.length < 8) throw new ChatError(400, 'Password must be at least 8 characters.');
	if (password.length > 256) throw new ChatError(400, 'Password is too long.');
}

export function validateDisplayName(name: string): string {
	const trimmed = name.trim();
	if (trimmed.length < 1 || trimmed.length > 40) {
		throw new ChatError(400, 'Display name must be 1–40 characters.');
	}
	return trimmed;
}

// ---- passwords ------------------------------------------------------------
//
// New hashes use Argon2id (Node's built-in crypto.argon2) with OWASP's recommended
// parameters, in the standard PHC string format so the parameters travel with the hash.
// Hashes from before the switch (scrypt, "saltHex:hashHex") still verify, and are upgraded
// to Argon2id the next time that user logs in (see `authenticate`).
//
// Hashing is async: it runs on libuv's thread pool, so a burst of logins (or a flood of bad
// ones) queues there instead of freezing the event loop for every other request.

/** OWASP Password Storage Cheat Sheet: Argon2id, m=19 MiB, t=2, p=1. */
export const ARGON2_PARAMS = { memory: 19456, passes: 2, parallelism: 1, tagLength: 32, saltLength: 16 };

interface Argon2Cost {
	memory: number;
	passes: number;
	parallelism: number;
	tagLength: number;
}

const toB64 = (buf: Buffer) => buf.toString('base64').replace(/=+$/, '');
const fromB64 = (s: string) => Buffer.from(s, 'base64');

function argon2id(password: string, salt: Buffer, cost: Argon2Cost): Promise<Buffer> {
	return new Promise((resolve, reject) =>
		argon2('argon2id', { message: password, nonce: salt, ...cost }, (err, hash) =>
			err ? reject(err) : resolve(hash)
		)
	);
}

function scryptAsync(password: string, salt: Buffer, length: number): Promise<Buffer> {
	return new Promise((resolve, reject) =>
		scrypt(password, salt, length, (err, hash) => (err ? reject(err) : resolve(hash)))
	);
}

export async function hashPassword(password: string): Promise<string> {
	const { memory, passes, parallelism, tagLength, saltLength } = ARGON2_PARAMS;
	const salt = randomBytes(saltLength);
	const hash = await argon2id(password, salt, { memory, passes, parallelism, tagLength });
	return `$argon2id$v=19$m=${memory},t=${passes},p=${parallelism}$${toB64(salt)}$${toB64(hash)}`;
}

const PHC_RE = /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$([A-Za-z0-9+/]+)\$([A-Za-z0-9+/]+)$/;
const LEGACY_SCRYPT_RE = /^[0-9a-f]+:[0-9a-f]+$/;

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
	const phc = PHC_RE.exec(stored);
	if (phc) {
		const [, m, t, p, salt, hash] = phc;
		const expected = fromB64(hash);
		const actual = await argon2id(password, fromB64(salt), {
			memory: Number(m),
			passes: Number(t),
			parallelism: Number(p),
			tagLength: expected.length
		});
		return timingSafeEqual(actual, expected);
	}
	if (LEGACY_SCRYPT_RE.test(stored)) {
		const [saltHex, hashHex] = stored.split(':');
		const expected = Buffer.from(hashHex, 'hex');
		const actual = await scryptAsync(password, Buffer.from(saltHex, 'hex'), expected.length);
		return timingSafeEqual(actual, expected);
	}
	return false;
}

/**
 * A real hash to verify against when the email doesn't exist, so an unknown email takes as
 * long as a wrong password. Computed once, on first use.
 */
let dummyHash: Promise<string> | undefined;
const getDummyHash = () => (dummyHash ??= hashPassword('not-a-real-password'));

/** True if a stored hash isn't Argon2id with the current parameters, so it should be replaced. */
export function needsRehash(stored: string): boolean {
	const phc = PHC_RE.exec(stored);
	if (!phc) return true;
	const [, m, t, p, salt, hash] = phc;
	return (
		Number(m) !== ARGON2_PARAMS.memory ||
		Number(t) !== ARGON2_PARAMS.passes ||
		Number(p) !== ARGON2_PARAMS.parallelism ||
		fromB64(salt).length !== ARGON2_PARAMS.saltLength ||
		fromB64(hash).length !== ARGON2_PARAMS.tagLength
	);
}

// ---- accounts -------------------------------------------------------------

interface AccountRow {
	id: number;
	email: string;
	handle: string;
	display_name: string;
	avatar_name: string | null;
}

const ACCOUNT_COLUMNS = 'id, email, handle, display_name, avatar_name';

const toAccount = (row: AccountRow): Account => ({
	id: row.id,
	email: row.email,
	handle: row.handle,
	displayName: row.display_name,
	avatar: row.avatar_name
});

function isHandleTaken(db: DB, handle: string, exceptUserId = 0): boolean {
	return !!db.prepare('SELECT 1 FROM users WHERE handle = ? AND id != ?').get(handle, exceptUserId);
}

export async function registerUser(
	db: DB,
	input: { email: string; handle: string; password: string; displayName: string }
): Promise<Account> {
	const email = validateEmail(input.email);
	const handle = validateHandle(input.handle);
	validatePassword(input.password);
	const displayName = validateDisplayName(input.displayName);

	// Hash before checking for duplicates, so the checks and the insert below run with no
	// await in between: two simultaneous signups can't both pass the checks.
	const passwordHash = await hashPassword(input.password);

	if (isHandleTaken(db, handle)) throw new ChatError(409, `@${handle} is taken.`);
	if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) {
		throw new ChatError(409, 'An account with that email already exists.');
	}
	const { lastInsertRowid } = db
		.prepare('INSERT INTO users (email, handle, display_name, password_hash) VALUES (?, ?, ?, ?)')
		.run(email, handle, displayName, passwordHash);
	return { id: Number(lastInsertRowid), email, handle, displayName, avatar: null };
}

/** Returns the account if the credentials match, otherwise null. */
export async function authenticate(db: DB, email: string, password: string): Promise<Account | null> {
	const row = db
		.prepare(`SELECT ${ACCOUNT_COLUMNS}, password_hash FROM users WHERE email = ?`)
		.get(normalizeEmail(email)) as (AccountRow & { password_hash: string }) | undefined;
	if (!row) {
		await verifyPassword(password, await getDummyHash()); // same cost as a wrong password
		return null;
	}
	if (!(await verifyPassword(password, row.password_hash))) return null;
	// The password is known-good here, so this is the one chance to upgrade an old hash.
	if (needsRehash(row.password_hash)) {
		const upgraded = await hashPassword(password);
		db.prepare('UPDATE users SET password_hash = ? WHERE id = ? AND password_hash = ?').run(
			upgraded,
			row.id,
			row.password_hash // don't overwrite a password that changed while we were hashing
		);
	}
	return toAccount(row);
}

/** Change the user's own handle and display name. */
export function updateProfile(
	db: DB,
	userId: number,
	input: { handle: string; displayName: string }
): Account {
	const handle = validateHandle(input.handle);
	const displayName = validateDisplayName(input.displayName);
	if (isHandleTaken(db, handle, userId)) throw new ChatError(409, `@${handle} is taken.`);
	db.prepare('UPDATE users SET handle = ?, display_name = ? WHERE id = ?').run(
		handle,
		displayName,
		userId
	);
	const row = db
		.prepare(`SELECT ${ACCOUNT_COLUMNS} FROM users WHERE id = ?`)
		.get(userId) as AccountRow | undefined;
	if (!row) throw new ChatError(404, 'Account not found.');
	return toAccount(row);
}

// ---- looking up other users (never returns email) --------------------------

const PUBLIC_COLUMNS = 'id, handle, display_name AS displayName, avatar_name AS avatar';

/** By handle; deleted accounts can't be found this way (to message, invite or mention them). */
export function findPublicUserByHandle(db: DB, handle: string): PublicUser | null {
	const row = db
		.prepare(`SELECT ${PUBLIC_COLUMNS} FROM users WHERE handle = ? AND deleted_at IS NULL`)
		.get(normalizeHandle(handle)) as PublicUser | undefined;
	return row ? { ...row } : null;
}

export function findPublicUserById(db: DB, id: number): PublicUser | null {
	const row = db.prepare(`SELECT ${PUBLIC_COLUMNS} FROM users WHERE id = ?`).get(id) as
		| PublicUser
		| undefined;
	return row ? { ...row } : null;
}

// ---- sessions -------------------------------------------------------------

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

/** Creates a session and returns the opaque token to store in the cookie. */
export function createSession(db: DB, userId: number, now = Date.now()): string {
	const token = randomBytes(32).toString('base64url');
	db.prepare('INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)').run(
		hashToken(token),
		userId,
		now + SESSION_TTL_MS
	);
	return token;
}

/** The session owner's own account (the only place an email leaves the database). */
export function validateSession(db: DB, token: string, now = Date.now()): Account | null {
	const id = hashToken(token);
	const row = db
		.prepare(
			`SELECT u.id, u.email, u.handle, u.display_name, u.avatar_name, s.expires_at
			 FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ?`
		)
		.get(id) as (AccountRow & { expires_at: number }) | undefined;
	if (!row) return null;
	if (row.expires_at <= now) {
		db.prepare('DELETE FROM sessions WHERE id = ?').run(id);
		return null;
	}
	return toAccount(row);
}

export function deleteSession(db: DB, token: string): void {
	db.prepare('DELETE FROM sessions WHERE id = ?').run(hashToken(token));
}
