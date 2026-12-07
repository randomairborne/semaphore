import { describe, expect, it } from 'vitest';
import { NEAR_BOTTOM_PX, isNearBottom } from './stick-to-bottom';

describe('isNearBottom', () => {
	const list = (scrollTop: number) => ({ scrollHeight: 1000, clientHeight: 400, scrollTop });
	it('is true at the bottom and within the threshold of it', () => {
		expect(isNearBottom(list(600))).toBe(true);
		expect(isNearBottom(list(600 - NEAR_BOTTOM_PX))).toBe(true);
	});
	it('is false once scrolled further up', () => {
		expect(isNearBottom(list(600 - NEAR_BOTTOM_PX - 1))).toBe(false);
		expect(isNearBottom(list(0))).toBe(false);
	});
	it('is true for a list too short to scroll', () => {
		expect(isNearBottom({ scrollHeight: 200, clientHeight: 400, scrollTop: 0 })).toBe(true);
	});
});
