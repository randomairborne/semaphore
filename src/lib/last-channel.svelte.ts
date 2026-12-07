import { afterVisit, parseRemembered, storageKey, type RememberedChannels } from './last-channel';

/**
 * The channel last open in each group, for the logged-in user, kept in localStorage so it
 * survives reloads. Only ever filled in the browser; the server renders plain group links.
 */
export const lastChannels = $state<{ userId: number | null; map: RememberedChannels }>({ userId: null, map: {} });

function read(key: string): string | null {
	try {
		return localStorage.getItem(key);
	} catch {
		return null; // storage blocked (private mode, site settings): just don't remember
	}
}

/** Load the remembered channels for this user (on login, or when the page first loads). */
export function loadLastChannels(userId: number): void {
	lastChannels.userId = userId;
	lastChannels.map = parseRemembered(read(storageKey(userId)));
}

/** Note the page just shown; saves only when something changed. */
export function recordVisit(pathname: string, failed: boolean): void {
	if (lastChannels.userId === null) return;
	const next = afterVisit(lastChannels.map, pathname, failed);
	if (next === lastChannels.map) return;
	lastChannels.map = next;
	try {
		localStorage.setItem(storageKey(lastChannels.userId), JSON.stringify(next));
	} catch {
		// Storage full or blocked: still remembered for this tab.
	}
}
