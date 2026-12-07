import { describe, expect, it, vi } from 'vitest';
import { menuPosition, personMenu } from './context-menu';

describe('menuPosition', () => {
	const size = { width: 200, height: 100 };
	const viewport = { width: 1000, height: 800 };
	it('opens at the pointer when there is room', () => {
		expect(menuPosition(300, 200, size, viewport)).toEqual({ left: 300, top: 200 });
	});
	it('flips to the left near the right edge, and upward near the bottom', () => {
		expect(menuPosition(950, 200, size, viewport)).toEqual({ left: 750, top: 200 });
		expect(menuPosition(300, 780, size, viewport)).toEqual({ left: 300, top: 680 });
	});
	it('always stays on screen, even on a tiny one', () => {
		const tiny = { width: 180, height: 90 };
		const { left, top } = menuPosition(170, 85, size, tiny);
		expect(left).toBe(8);
		expect(top).toBe(8);
	});
});

describe('personMenu', () => {
	const bob = { id: 2, displayName: 'Bob', handle: 'bob' };
	it('offers a message, and a page where you share a group', () => {
		const page = vi.fn();
		const items = personMenu(bob, 1, { canPage: true, page });
		expect(items.map((i) => i.label)).toEqual(['Message Bob', 'Page Bob']);
		expect(items[0].href).toBe('/dm/2');
		items[1].onselect?.();
		expect(page).toHaveBeenCalledWith(bob);
	});
	it('offers only a message where paging is not possible (e.g. DMs)', () => {
		expect(personMenu(bob, 1, { canPage: false, page: vi.fn() }).map((i) => i.label)).toEqual(['Message Bob']);
	});
	it('has nothing for yourself or a deleted account (the browser menu shows instead)', () => {
		expect(personMenu(bob, 2, { canPage: true, page: vi.fn() })).toEqual([]);
		expect(personMenu({ id: 5, displayName: 'Deleted user', handle: '~deleted-5' }, 1, { canPage: true, page: vi.fn() })).toEqual([]);
	});
});
