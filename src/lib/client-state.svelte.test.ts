/** The small rune-based state modules used by the browser: popups, drawers, notification permission. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { closeDrawer, drawer, toggleDrawer } from './drawer.svelte';
import { closeImage, openImage, viewer } from './image-viewer.svelte';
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
