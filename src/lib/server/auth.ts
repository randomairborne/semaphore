import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { DB } from './db';
import { ChatError, type User } from './types';

export const SESSION_COOKIE = 'session';
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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

interface UserRow {
	id: number;
	email: string;
	display_name: string;
	password_hash: string;
}

const toUser = (row: Pick<UserRow, 'id' | 'email' | 'display_name'>): User => ({
	id: row.id,
	email: row.email,
	displayName: row.display_name
});

export function registerUser(
	db: DB,
	input: { email: string; password: string; displayName: string }
): User {
	const email = validateEmail(input.email);
	validatePassword(input.password);
	const displayName = validateDisplayName(input.displayName);

	if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) {
		throw new ChatError(409, 'An account with that email already exists.');
	}
	const { lastInsertRowid } = db
		.prepare('INSERT INTO users (email, display_name, password_hash) VALUES (?, ?, ?)')
		.run(email, displayName, hashPassword(input.password));
	return { id: Number(lastInsertRowid), email, displayName };
}

/** Returns the user if the credentials match, otherwise null. */
export function authenticate(db: DB, email: string, password: string): User | null {
	const row = db
		.prepare('SELECT id, email, display_name, password_hash FROM users WHERE email = ?')
		.get(normalizeEmail(email)) as UserRow | undefined;
	if (!row || !verifyPassword(password, row.password_hash)) return null;
	return toUser(row);
}

export function findUserByEmail(db: DB, email: string): User | null {
	const row = db
		.prepare('SELECT id, email, display_name FROM users WHERE email = ?')
		.get(normalizeEmail(email)) as UserRow | undefined;
	return row ? toUser(row) : null;
}

export function findUserById(db: DB, id: number): User | null {
	const row = db.prepare('SELECT id, email, display_name FROM users WHERE id = ?').get(id) as
		| UserRow
		| undefined;
	return row ? toUser(row) : null;
}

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

export function validateSession(db: DB, token: string, now = Date.now()): User | null {
	const id = hashToken(token);
	const row = db
		.prepare(
			`SELECT u.id, u.email, u.display_name, s.expires_at
			 FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ?`
		)
		.get(id) as (UserRow & { expires_at: number }) | undefined;
	if (!row) return null;
	if (row.expires_at <= now) {
		db.prepare('DELETE FROM sessions WHERE id = ?').run(id);
		return null;
	}
	return toUser(row);
}

export function deleteSession(db: DB, token: string): void {
	db.prepare('DELETE FROM sessions WHERE id = ?').run(hashToken(token));
}
