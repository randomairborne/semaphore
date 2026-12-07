import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { storageKey } from './last-channel';
import { lastChannels, loadLastChannels, recordVisit } from './last-channel.svelte';

/** A minimal localStorage. */
function memoryStorage(initial: Record<string, string> = {}) {
	const items = new Map(Object.entries(initial));
	return {
		items,
		getItem: (k: string) => items.get(k) ?? null,
		setItem: vi.fn((k: string, v: string) => void items.set(k, v)),
		removeItem: (k: string) => void items.delete(k)
	};
}

beforeEach(() => {
	lastChannels.userId = null;
	lastChannels.map = {};
});
afterEach(() => vi.unstubAllGlobals());

describe('last channel per group (browser state)', () => {
	it('loads what this user saved before', () => {
		vi.stubGlobal('localStorage', memoryStorage({ [storageKey(1)]: '{"3":12}', [storageKey(2)]: '{"3":99}' }));
		loadLastChannels(1);
		expect(lastChannels).toEqual({ userId: 1, map: { 3: 12 } });
	});

	it('remembers channel visits and saves them for next time', () => {
		const storage = memoryStorage();
		vi.stubGlobal('localStorage', storage);
		loadLastChannels(1);
		recordVisit('/groups/3/channels/12', false);
		recordVisit('/groups/7/channels/4', false);
		expect(lastChannels.map).toEqual({ 3: 12, 7: 4 });
		expect(JSON.parse(storage.items.get(storageKey(1))!)).toEqual({ 3: 12, 7: 4 });
	});

	it("doesn't write to storage when nothing changed", () => {
		const storage = memoryStorage();
		vi.stubGlobal('localStorage', storage);
		loadLastChannels(1);
		recordVisit('/groups/3/channels/12', false);
		recordVisit('/groups/3/channels/12', false);
		recordVisit('/settings', false);
		expect(storage.setItem).toHaveBeenCalledOnce();
	});

	it('does nothing before a user is known (logged out)', () => {
		const storage = memoryStorage();
		vi.stubGlobal('localStorage', storage);
		recordVisit('/groups/3/channels/12', false);
		expect(lastChannels.map).toEqual({});
		expect(storage.setItem).not.toHaveBeenCalled();
	});

	it('still works for the tab when storage is blocked', () => {
		vi.stubGlobal('localStorage', {
			getItem: () => {
				throw new Error('SecurityError');
			},
			setItem: () => {
				throw new Error('QuotaExceededError');
			}
		});
		loadLastChannels(1);
		expect(lastChannels.map).toEqual({});
		recordVisit('/groups/3/channels/12', false);
		expect(lastChannels.map).toEqual({ 3: 12 });
	});
});
