/**
 * Profile pictures. The image is stored in the uploads folder like an attachment (random name,
 * type sniffed from its bytes), and the user row points at it. Each new picture gets a new
 * name, so it can be cached forever: changing it changes the URL.
 */
import type { DB } from './db';
import { ChatError } from './types';
import { isInlineImage, type StoredUpload } from './uploads';
import { MAX_AVATAR_BYTES } from '../avatars';

export { MAX_AVATAR_BYTES };

const STORED_NAME_RE = /^[0-9a-f]{32}$/;

/**
 * Make `file` the user's profile picture. Only images the browser can show inline are accepted.
 * Returns the previous picture's stored name (for the caller to delete), or null.
 */
export function setAvatar(db: DB, userId: number, file: StoredUpload): string | null {
	if (!isInlineImage(file.mimeType)) {
		throw new ChatError(400, 'Profile pictures must be a PNG, JPEG, GIF, WebP or AVIF image.');
	}
	if (file.size > MAX_AVATAR_BYTES) throw new ChatError(413, 'That picture is too large.');
	const previous = currentAvatar(db, userId);
	db.prepare('UPDATE users SET avatar_name = ?, avatar_type = ? WHERE id = ?').run(file.storedName, file.mimeType, userId);
	return previous;
}

/** Go back to initials. Returns the removed picture's stored name (to delete), or null. */
export function removeAvatar(db: DB, userId: number): string | null {
	const previous = currentAvatar(db, userId);
	db.prepare('UPDATE users SET avatar_name = NULL, avatar_type = NULL WHERE id = ?').run(userId);
	return previous;
}

function currentAvatar(db: DB, userId: number): string | null {
	const row = db.prepare('SELECT avatar_name FROM users WHERE id = ?').get(userId) as
		| { avatar_name: string | null }
		| undefined;
	if (!row) throw new ChatError(404, 'Account not found.');
	return row.avatar_name;
}

/**
 * A profile picture to serve, by stored name. Any logged-in user may see anyone's picture (like
 * their name and handle); names that aren't someone's current picture are a 404.
 */
export function getAvatar(db: DB, storedName: string): { storedName: string; mimeType: string } {
	if (!STORED_NAME_RE.test(storedName)) throw new ChatError(404, 'Picture not found.');
	const row = db.prepare('SELECT avatar_type FROM users WHERE avatar_name = ?').get(storedName) as
		| { avatar_type: string }
		| undefined;
	if (!row) throw new ChatError(404, 'Picture not found.');
	return { storedName, mimeType: row.avatar_type };
}

/** Response headers for a profile picture: the image itself, cached for good (its name never changes). */
export function avatarHeaders(mimeType: string, size: number): Record<string, string> {
	return {
		'content-type': mimeType,
		'content-length': String(size),
		'x-content-type-options': 'nosniff',
		'content-security-policy': "default-src 'none'; sandbox",
		'cache-control': 'private, max-age=31536000, immutable'
	};
}
