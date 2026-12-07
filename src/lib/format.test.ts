import { describe, expect, it } from 'vitest';
import { formatTime } from './format';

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
