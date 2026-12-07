import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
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

export function hashPassword(password: string): string {
	const salt = randomBytes(16);
	const hash = scryptSync(password, salt, 64);
	return `${salt.toString('hex')}:${hash.toString('hex')}`;
}

export function verifyPassword(password: string, stored: string): boolean {
	const [saltHex, hashHex] = stored.split(':');
	if (!saltHex || !hashHex) return false;
	const expected = Buffer.from(hashHex, 'hex');
	const actual = scryptSync(password, Buffer.from(saltHex, 'hex'), expected.length);
	return timingSafeEqual(actual, expected);
}

// ---- accounts -------------------------------------------------------------

interface AccountRow {
	id: number;
	email: string;
	handle: string;
	display_name: string;
}

const toAccount = (row: AccountRow): Account => ({
	id: row.id,
	email: row.email,
	handle: row.handle,
	displayName: row.display_name
});

function isHandleTaken(db: DB, handle: string, exceptUserId = 0): boolean {
	return !!db.prepare('SELECT 1 FROM users WHERE handle = ? AND id != ?').get(handle, exceptUserId);
}

export function registerUser(
	db: DB,
	input: { email: string; handle: string; password: string; displayName: string }
): Account {
	const email = validateEmail(input.email);
	const handle = validateHandle(input.handle);
	validatePassword(input.password);
	const displayName = validateDisplayName(input.displayName);

	if (isHandleTaken(db, handle)) throw new ChatError(409, `@${handle} is taken.`);
	if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) {
		throw new ChatError(409, 'An account with that email already exists.');
	}
	const { lastInsertRowid } = db
		.prepare('INSERT INTO users (email, handle, display_name, password_hash) VALUES (?, ?, ?, ?)')
		.run(email, handle, displayName, hashPassword(input.password));
	return { id: Number(lastInsertRowid), email, handle, displayName };
}

/** Returns the account if the credentials match, otherwise null. */
export function authenticate(db: DB, email: string, password: string): Account | null {
	const row = db
		.prepare('SELECT id, email, handle, display_name, password_hash FROM users WHERE email = ?')
		.get(normalizeEmail(email)) as (AccountRow & { password_hash: string }) | undefined;
	if (!row || !verifyPassword(password, row.password_hash)) return null;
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
		.prepare('SELECT id, email, handle, display_name FROM users WHERE id = ?')
		.get(userId) as AccountRow | undefined;
	if (!row) throw new ChatError(404, 'Account not found.');
	return toAccount(row);
}

// ---- looking up other users (never returns email) --------------------------

const PUBLIC_COLUMNS = 'id, handle, display_name AS displayName';

export function findPublicUserByHandle(db: DB, handle: string): PublicUser | null {
	const row = db
		.prepare(`SELECT ${PUBLIC_COLUMNS} FROM users WHERE handle = ?`)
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
			`SELECT u.id, u.email, u.handle, u.display_name, s.expires_at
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
