import { describe, expect, it } from 'vitest';
import { formatTime, formatTimeUntil } from './format';

describe('formatTime', () => {
	const now = new Date(2026, 11, 7, 15, 0).getTime();
	it('shows only the time for today', () => {
		const out = formatTime(new Date(2026, 11, 7, 9, 5).getTime(), now);
		expect(out).toMatch(/9:05/);
		expect(out).not.toMatch(/Dec/);
	});
	it('includes the date for other days', () => {
		expect(formatTime(new Date(2026, 10, 1, 9, 5).getTime(), now)).toMatch(/Nov/);
	});
});

describe('formatTimeUntil', () => {
	const now = 1_000_000_000;
	const H = 60 * 60 * 1000;
	it.each([
		[7 * 24 * H, 'in 7 days'],
		[7 * 24 * H - 1000, 'in 7 days'],
		[36 * H, 'in 2 days'],
		[24 * H, 'in 1 day'],
		[25 * H, 'in 1 day'],
		[3 * H, 'in 3 hours'],
		[H, 'in 1 hour'],
		[12 * 60 * 1000, 'in 12 minutes'],
		[30 * 1000, 'in under a minute'],
		[0, 'expired'],
		[-5, 'expired']
	])('%i ms ahead -> %s', (delta, expected) => {
		expect(formatTimeUntil(now + delta, now)).toBe(expected);
	});
});
