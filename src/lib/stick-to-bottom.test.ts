import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NEAR_BOTTOM_PX, isNearBottom, stickToBottom } from './stick-to-bottom';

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

/**
 * A scrolling list without a browser: scrollTop/scrollHeight like an element's, events by name,
 * and a MutationObserver we trigger by hand (as the browser would when messages are added).
 */
class FakeList {
	scrollHeight = 1000;
	clientHeight = 400;
	scrollTop = 0;
	listeners = new Map<string, Set<() => void>>();
	addEventListener(type: string, fn: () => void) {
		if (!this.listeners.has(type)) this.listeners.set(type, new Set());
		this.listeners.get(type)!.add(fn);
	}
	removeEventListener(type: string, fn: () => void) {
		this.listeners.get(type)?.delete(fn);
	}
	dispatch(type: string) {
		for (const fn of this.listeners.get(type) ?? []) fn();
	}
	/** The reader scrolls to `top`. */
	scrollTo(top: number) {
		this.scrollTop = top;
		this.dispatch('scroll');
	}
	/** New content arrives, making the list taller. */
	grow(by: number) {
		this.scrollHeight += by;
		observers.forEach((o) => o.callback());
	}
}

let observers: { callback: () => void; disconnected: boolean }[] = [];
beforeEach(() => {
	observers = [];
	vi.stubGlobal(
		'MutationObserver',
		class {
			record: { callback: () => void; disconnected: boolean };
			constructor(callback: () => void) {
				this.record = { callback, disconnected: false };
				observers.push(this.record);
			}
			observe() {}
			disconnect() {
				this.record.disconnected = true;
				observers = observers.filter((o) => o !== this.record);
			}
		}
	);
});
afterEach(() => vi.unstubAllGlobals());

const attach = (list: FakeList) => stickToBottom('conversation-1')(list as unknown as HTMLElement) as () => void;

describe('stickToBottom', () => {
	it('starts at the newest message', () => {
		const list = new FakeList();
		attach(list);
		expect(list.scrollTop).toBe(list.scrollHeight);
	});

	it('follows new messages while the reader is at the bottom', () => {
		const list = new FakeList();
		attach(list);
		list.scrollTo(600); // at the bottom
		list.grow(150);
		expect(list.scrollTop).toBe(list.scrollHeight);
	});

	it('stays put when the reader has scrolled up to read older messages', () => {
		const list = new FakeList();
		attach(list);
		list.scrollTo(100);
		list.grow(150);
		expect(list.scrollTop).toBe(100);
	});

	it('resumes following once they scroll back down', () => {
		const list = new FakeList();
		attach(list);
		list.scrollTo(100);
		list.scrollTo(list.scrollHeight - list.clientHeight);
		list.grow(150);
		expect(list.scrollTop).toBe(list.scrollHeight);
	});

	it('keeps up as images finish loading and make the list taller', () => {
		const list = new FakeList();
		attach(list);
		list.scrollHeight += 300; // an image loaded; no DOM mutation for this
		list.dispatch('load');
		expect(list.scrollTop).toBe(list.scrollHeight);
	});

	it('cleans up its listeners and observer when removed', () => {
		const list = new FakeList();
		const detach = attach(list);
		detach();
		expect([...list.listeners.values()].every((set) => set.size === 0)).toBe(true);
		expect(observers).toEqual([]);
	});
});
