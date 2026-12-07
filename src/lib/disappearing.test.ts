import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	DISAPPEAR_AFTER_OPTIONS,
	MAX_TIMER_MS,
	wakeAtNextExpiry,
	disappearLabel,
	expiryFor,
	formatDuration,
	isExpired,
	nextExpiry,
	parseDisappearAfter
} from './disappearing';

describe('disappearing-message settings', () => {
	it('offers increasing choices, from minutes to weeks', () => {
		const seconds = DISAPPEAR_AFTER_OPTIONS.map((o) => o.seconds);
		expect(seconds).toEqual([...seconds].sort((a, b) => a - b));
		expect(seconds[0]).toBe(300);
		expect(DISAPPEAR_AFTER_OPTIONS.at(-1)).toEqual({ seconds: 28 * 86400, label: '4 weeks' });
	});

	it('labels each setting, and Off', () => {
		expect(disappearLabel(null)).toBe('Off');
		expect(disappearLabel(86400)).toBe('1 day');
		expect(disappearLabel(3600)).toBe('1 hour');
		expect(disappearLabel(90)).toBe('2 minutes'); // not offered, but still readable
	});

	it('reads a form value: off, or one of the choices only', () => {
		expect(parseDisappearAfter('off')).toBeNull();
		expect(parseDisappearAfter('')).toBeNull();
		expect(parseDisappearAfter(null)).toBeNull();
		expect(parseDisappearAfter(undefined)).toBeNull();
		expect(parseDisappearAfter(' 3600 ')).toBe(3600);
		for (const bad of ['1', '-300', '300.5', '1e3', 'soon', '999999999']) expect(parseDisappearAfter(bad)).toBeUndefined();
	});
});

describe('expiry', () => {
	it('is fixed at send time, or null when kept', () => {
		expect(expiryFor(1000, 300)).toBe(301_000);
		expect(expiryFor(1000, null)).toBeNull();
	});

	it('a message has disappeared at and after its expiry, and a kept one never does', () => {
		expect(isExpired({ expiresAt: 100 }, 99)).toBe(false);
		expect(isExpired({ expiresAt: 100 }, 100)).toBe(true);
		expect(isExpired({ expiresAt: null }, Number.MAX_SAFE_INTEGER)).toBe(false);
	});

	it('finds the next message to disappear, ignoring kept and already-gone ones', () => {
		const list = [{ expiresAt: null }, { expiresAt: 50 }, { expiresAt: 300 }, { expiresAt: 200 }];
		expect(nextExpiry(list, 100)).toBe(200);
		expect(nextExpiry(list, 0)).toBe(50);
		expect(nextExpiry(list, 300)).toBeNull();
		expect(nextExpiry([], 0)).toBeNull();
	});
});

describe('wakeAtNextExpiry (the browser clock behind hiding expired messages)', () => {
	beforeEach(() => {
		vi.useFakeTimers();
		vi.setSystemTime(1_000_000);
	});
	afterEach(() => vi.useRealTimers());

	it('wakes exactly when the next message is due, with the time', () => {
		const wake = vi.fn();
		wakeAtNextExpiry([{ expiresAt: null }, { expiresAt: 1_010_000 }, { expiresAt: 1_005_000 }], 1_000_000, wake);
		vi.advanceTimersByTime(4_999);
		expect(wake).not.toHaveBeenCalled();
		vi.advanceTimersByTime(1);
		expect(wake).toHaveBeenCalledExactlyOnceWith(1_005_000);
	});

	it('sets no timer when nothing will disappear', () => {
		wakeAtNextExpiry([{ expiresAt: null }, { expiresAt: 5 }], 1_000_000, vi.fn());
		expect(vi.getTimerCount()).toBe(0);
	});

	it('can be cancelled', () => {
		const wake = vi.fn();
		const cancel = wakeAtNextExpiry([{ expiresAt: 1_001_000 }], 1_000_000, wake);
		cancel();
		vi.advanceTimersByTime(10_000);
		expect(wake).not.toHaveBeenCalled();
	});

	it('wakes at least every ~24.8 days for far-off expiries (the browser timer limit)', () => {
		const wake = vi.fn();
		wakeAtNextExpiry([{ expiresAt: 1_000_000 + 60 * 86_400_000 }], 1_000_000, wake);
		vi.advanceTimersByTime(MAX_TIMER_MS);
		expect(wake).toHaveBeenCalledWith(1_000_000 + MAX_TIMER_MS);
	});
});

describe('formatDuration', () => {
	it.each([
		[1, '1 second'],
		[45_000, '45 seconds'],
		[60_000, '1 minute'],
		[61_000, '2 minutes'],
		[3_600_000, '1 hour'],
		[5 * 3_600_000, '5 hours'],
		[86_400_000, '1 day'],
		[3 * 86_400_000, '3 days'],
		[-5, '1 second']
	])('%d ms is "%s"', (ms, text) => {
		expect(formatDuration(ms)).toBe(text);
	});
});
