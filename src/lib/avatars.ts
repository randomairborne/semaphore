/**
 * Profile pictures, shared by browser and server: limits, URLs, and the initials-and-colour
 * stand-in for people without a picture.
 */

/** Largest profile picture accepted (the browser shrinks pictures well below this first). */
export const MAX_AVATAR_BYTES = 2 * 1024 * 1024;

/** Pictures are cropped square and shrunk to this many pixels a side before upload. */
export const AVATAR_PIXELS = 256;

export const avatarUrl = (storedName: string) => `/avatars/${storedName}`;

/** Up to two initials from a display name: "Ada Lovelace" → "AL", "ada" → "A", "" → "?". */
export function initials(displayName: string): string {
	const words = displayName.trim().split(/\s+/).filter(Boolean);
	if (words.length === 0) return '?';
	const letters = words.length === 1 ? [words[0]] : [words[0], words[words.length - 1]];
	return letters.map((w) => [...w][0].toLocaleUpperCase()).join('');
}

/** Background colours for initials: all dark enough for white text (WCAG AA at this size). */
export const AVATAR_COLORS = ['#4f6bed', '#b4426b', '#2f7d5b', '#8a4fbf', '#b35c1e', '#26788f', '#6b6f1f', '#a33a3a'];

/** A stable colour per user, so the same person always looks the same. */
export function avatarColor(userId: number): string {
	return AVATAR_COLORS[Math.abs(Math.imul(userId, 2654435761)) % AVATAR_COLORS.length];
}

/**
 * The square to crop from a picture of the given size: the largest centred square. Used before
 * shrinking it to AVATAR_PIXELS in the browser.
 */
export function centerSquare(width: number, height: number): { x: number; y: number; size: number } {
	const size = Math.min(width, height);
	return { x: Math.floor((width - size) / 2), y: Math.floor((height - size) / 2), size };
}
