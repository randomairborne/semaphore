import { describe, expect, it } from 'vitest';
import { opensInViewer } from './image-viewer';

const click = (over: Partial<Parameters<typeof opensInViewer>[0]> = {}) => ({
	button: 0,
	ctrlKey: false,
	metaKey: false,
	shiftKey: false,
	altKey: false,
	...over
});

describe('opensInViewer', () => {
	it('opens the viewer on a plain left click', () => {
		expect(opensInViewer(click())).toBe(true);
	});
	it.each([
		['Ctrl-click (new tab)', { ctrlKey: true }],
		['⌘-click (new tab)', { metaKey: true }],
		['Shift-click (new window)', { shiftKey: true }],
		['Alt-click (download)', { altKey: true }],
		['middle click', { button: 1 }],
		['a click something else already handled', { defaultPrevented: true }]
	])('leaves %s to the browser', (_, over) => {
		expect(opensInViewer(click(over))).toBe(false);
	});
});
