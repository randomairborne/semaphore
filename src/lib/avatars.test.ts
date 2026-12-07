import { describe, expect, it } from 'vitest';
import { AVATAR_COLORS, avatarColor, avatarUrl, centerSquare, initials } from './avatars';

describe('initials', () => {
	it.each([
		['Ada Lovelace', 'AL'],
		['ada', 'A'],
		['  grace   brewster  hopper ', 'GH'],
		['élodie durand', 'ÉD'],
		['😀 Smile', '😀S'],
		['', '?'],
		['   ', '?']
	])('%j → %j', (name, expected) => {
		expect(initials(name)).toBe(expected);
	});
});

describe('avatarColor', () => {
	it('is stable for a user, and always from the palette', () => {
		for (let id = 1; id < 200; id++) {
			expect(avatarColor(id)).toBe(avatarColor(id));
			expect(AVATAR_COLORS).toContain(avatarColor(id));
		}
	});
	it('spreads people across the colours', () => {
		const used = new Set(Array.from({ length: 40 }, (_, i) => avatarColor(i + 1)));
		expect(used.size).toBeGreaterThan(AVATAR_COLORS.length / 2);
	});

	/** WCAG relative luminance of a #rrggbb colour. */
	const luminance = (hex: string) => {
		const [r, g, b] = [1, 3, 5].map((i) => {
			const c = parseInt(hex.slice(i, i + 2), 16) / 255;
			return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
		});
		return 0.2126 * r + 0.7152 * g + 0.0722 * b;
	};
	it.each(AVATAR_COLORS)('%s keeps white initials readable (contrast ≥ 4.5:1)', (color) => {
		expect(1.05 / (luminance(color) + 0.05)).toBeGreaterThanOrEqual(4.5);
	});
});

describe('centerSquare', () => {
	it('crops the middle of a landscape picture', () => {
		expect(centerSquare(400, 300)).toEqual({ x: 50, y: 0, size: 300 });
	});
	it('crops the middle of a portrait picture', () => {
		expect(centerSquare(300, 401)).toEqual({ x: 0, y: 50, size: 300 });
	});
	it('keeps a square picture whole', () => {
		expect(centerSquare(256, 256)).toEqual({ x: 0, y: 0, size: 256 });
	});
});

describe('avatarUrl', () => {
	it('serves pictures from /avatars', () => {
		expect(avatarUrl('abc')).toBe('/avatars/abc');
	});
});
