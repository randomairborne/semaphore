import { describe, expect, it } from 'vitest';
import { dropIndex, moveAnnouncement, moveItem } from './reorder';

const abcd = ['a', 'b', 'c', 'd'];

describe('moveItem', () => {
	it.each([
		[0, 2, ['b', 'c', 'a', 'd']],
		[3, 0, ['d', 'a', 'b', 'c']],
		[1, 2, ['a', 'c', 'b', 'd']],
		[2, 1, ['a', 'c', 'b', 'd']],
		[1, 1, abcd]
	])('moves index %i to %i', (from, to, expected) => {
		expect(moveItem(abcd, from, to)).toEqual(expected);
	});
	it('ignores moves off either end', () => {
		expect(moveItem(abcd, 0, -1)).toEqual(abcd);
		expect(moveItem(abcd, 3, 4)).toEqual(abcd);
		expect(moveItem(abcd, 7, 0)).toEqual(abcd);
	});
	it('does not modify the original', () => {
		const list = [...abcd];
		moveItem(list, 0, 3);
		expect(list).toEqual(abcd);
	});
});

describe('dropIndex', () => {
	// Dragging "a" (index 0) in a, b, c, d:
	it.each([
		['before b', 1, 'before', 0], // already there: no change
		['after b', 1, 'after', 1], // one place right, not two
		['after d', 3, 'after', 3], // to the end
		['before a (itself)', 0, 'before', 0]
	] as const)('dropping a %s lands at %i', (_, target, side, expected) => {
		expect(dropIndex(0, target, side)).toBe(expected);
		expect(moveItem(abcd, 0, dropIndex(0, target, side))).toHaveLength(4);
	});
	it('moves leftwards without adjustment', () => {
		// Dragging "d" (index 3) before "b" lands at index 1.
		expect(moveItem(abcd, 3, dropIndex(3, 1, 'before'))).toEqual(['a', 'd', 'b', 'c']);
		// ...and after "a" lands at the same place.
		expect(moveItem(abcd, 3, dropIndex(3, 0, 'after'))).toEqual(['a', 'd', 'b', 'c']);
	});
	it('gives the result people expect for every drop target', () => {
		expect(moveItem(abcd, 0, dropIndex(0, 2, 'after'))).toEqual(['b', 'c', 'a', 'd']);
		expect(moveItem(abcd, 0, dropIndex(0, 2, 'before'))).toEqual(['b', 'a', 'c', 'd']);
	});
});

describe('moveAnnouncement', () => {
	it('uses 1-based positions', () => {
		expect(moveAnnouncement('Bananas', 0, 3)).toBe('Bananas moved to position 1 of 3.');
	});
});
