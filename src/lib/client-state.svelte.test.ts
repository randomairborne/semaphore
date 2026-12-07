/** The small rune-based state modules used by the browser: popups, drawers, notification permission. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { closeDrawer, drawer, toggleDrawer } from './drawer.svelte';
import { closeImage, openImage, viewer } from './image-viewer.svelte';
import { closeContextMenu, contextMenu, openContextMenu, withContextMenu } from './context-menu.svelte';
import { dismissAllPages, dismissPage, pages, receivePage, sendPage } from './paging.svelte';
import {
	notificationPermission,
	requestNotificationPermission,
	syncNotificationPermission
} from './notification-permission.svelte';
import { TOAST_DURATION_MS } from './toasts';
import { dismissToast, showError, toasts } from './toasts.svelte';

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe('toasts', () => {
	it('shows an error popup that goes away by itself', () => {
		vi.useFakeTimers();
		toasts.list = [];
		showError('Upload failed');
		expect(toasts.list).toMatchObject([{ message: 'Upload failed', kind: 'error' }]);
		vi.advanceTimersByTime(TOAST_DURATION_MS - 1);
		expect(toasts.list).toHaveLength(1);
		vi.advanceTimersByTime(1);
		expect(toasts.list).toEqual([]);
	});

	it('can be dismissed early, and each popup has its own id', () => {
		vi.useFakeTimers();
		toasts.list = [];
		showError('one');
		showError('two');
		const [first, second] = toasts.list;
		expect(first.id).not.toBe(second.id);
		dismissToast(first.id);
		expect(toasts.list.map((t) => t.message)).toEqual(['two']);
		vi.runAllTimers(); // the first one's timer firing later is harmless
		expect(toasts.list).toEqual([]);
	});
});

describe('drawer state', () => {
	it('opens, switches and closes, with at most one drawer open', () => {
		closeDrawer();
		toggleDrawer('channels');
		expect(drawer.open).toBe('channels');
		toggleDrawer('conversations');
		expect(drawer.open).toBe('conversations');
		toggleDrawer('conversations');
		expect(drawer.open).toBeNull();
		toggleDrawer('channels');
		closeDrawer();
		expect(drawer.open).toBeNull();
	});
});

describe('paging state', () => {
	const from = (id: number) => ({ id, handle: `u${id}`, displayName: `User ${id}`, avatar: null });

	it('collects pages until they are dismissed', () => {
		dismissAllPages();
		receivePage({ from: from(1), at: 1 });
		receivePage({ from: from(2), at: 2 });
		expect(pages.list.map((p) => p.from.id)).toEqual([2, 1]);
		dismissPage(2);
		expect(pages.list.map((p) => p.from.id)).toEqual([1]);
		dismissAllPages();
		expect(pages.list).toEqual([]);
	});

	it('sendPage posts the user id and reports how it went in a popup', async () => {
		toasts.list = [];
		const calls: [string, RequestInit][] = [];
		const ok = (async (url: string, init: RequestInit) => {
			calls.push([url, init]);
			return new Response(JSON.stringify({ delivered: 1 }), { status: 200 });
		}) as unknown as typeof fetch;
		await sendPage({ id: 7, displayName: 'Bob' }, ok);
		expect(calls[0][0]).toBe('/api/page');
		expect(JSON.parse(String(calls[0][1].body))).toEqual({ userId: 7 });
		expect(toasts.list).toMatchObject([{ kind: 'info', message: expect.stringContaining('Paged Bob') }]);

		const limited = (async () =>
			new Response(JSON.stringify({ error: 'Try again in 5s.' }), { status: 429 })) as unknown as typeof fetch;
		await sendPage({ id: 7, displayName: 'Bob' }, limited);
		expect(toasts.list.at(-1)).toMatchObject({ kind: 'error', message: 'Try again in 5s.' });

		const offline = (async () => {
			throw new TypeError('Failed to fetch');
		}) as unknown as typeof fetch;
		await sendPage({ id: 7, displayName: 'Bob' }, offline);
		expect(toasts.list.at(-1)).toMatchObject({ kind: 'error', message: "Couldn't page Bob. Please try again." });
	});
});

describe('context menu state', () => {
	const click = (x = 120, y = 80, target: unknown = null) => {
		const event = { clientX: x, clientY: y, currentTarget: target, preventDefault: vi.fn() };
		return event as unknown as MouseEvent & { preventDefault: ReturnType<typeof vi.fn> };
	};

	it('opens at the pointer, replacing the browser menu', () => {
		closeContextMenu();
		const e = click();
		openContextMenu(e, 'Bob', [{ label: 'Message Bob', href: '/dm/2' }]);
		expect(e.preventDefault).toHaveBeenCalled();
		expect(contextMenu.open).toMatchObject({ x: 120, y: 80, label: 'Bob', items: [{ label: 'Message Bob' }] });
		closeContextMenu();
		expect(contextMenu.open).toBeNull();
	});

	it('leaves the browser menu alone when there is nothing to offer', () => {
		closeContextMenu();
		const e = click();
		openContextMenu(e, 'You', []);
		expect(e.preventDefault).not.toHaveBeenCalled();
		expect(contextMenu.open).toBeNull();
	});

	it('withContextMenu adds the right-click handler, and removes it again', () => {
		const listeners = new Map<string, EventListener>();
		const element = {
			addEventListener: (type: string, fn: EventListener) => listeners.set(type, fn),
			removeEventListener: (type: string) => listeners.delete(type)
		} as unknown as HTMLElement;
		const detach = withContextMenu('Crew', () => [{ label: 'Open Crew', href: '/groups/1' }])(element) as () => void;
		listeners.get('contextmenu')!(click(10, 20) as unknown as Event);
		expect(contextMenu.open).toMatchObject({ label: 'Crew', x: 10, y: 20 });
		detach();
		expect(listeners.size).toBe(0);
		closeContextMenu();
	});
});

describe('image viewer state', () => {
	it('shows one image at a time, and closes', () => {
		closeImage();
		expect(viewer.image).toBeNull();
		openImage({ src: '/files/1', name: 'a.png', size: 10 });
		openImage({ src: '/files/2', name: 'b.png', size: 20 });
		expect(viewer.image).toEqual({ src: '/files/2', name: 'b.png', size: 20 });
		closeImage();
		expect(viewer.image).toBeNull();
	});
});

describe('notification permission', () => {
	it("is 'unsupported' where the browser has no Notification API", async () => {
		vi.stubGlobal('Notification', undefined);
		syncNotificationPermission();
		expect(notificationPermission.value).toBe('unsupported');
		await requestNotificationPermission(); // a no-op, not an error
		expect(notificationPermission.value).toBe('unsupported');
	});

	it("reflects the browser's current permission", () => {
		vi.stubGlobal('Notification', { permission: 'denied' });
		syncNotificationPermission();
		expect(notificationPermission.value).toBe('denied');
	});

	it('updates to what the person chose when asked', async () => {
		const requestPermission = vi.fn(async () => 'granted' as const);
		vi.stubGlobal('Notification', { permission: 'default', requestPermission });
		syncNotificationPermission();
		expect(notificationPermission.value).toBe('default');
		await requestNotificationPermission();
		expect(requestPermission).toHaveBeenCalledOnce();
		expect(notificationPermission.value).toBe('granted');
	});
});
