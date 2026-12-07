/**
 * Remembering the last channel you had open in each group, so its tab takes you back there.
 * Pure helpers; the browser state lives in last-channel.svelte.ts.
 */

/** Group id → the channel id last open in it. */
export type RememberedChannels = Record<string, number>;

/** localStorage key, per user, so two accounts in one browser don't share it. */
export const storageKey = (userId: number) => `semaphore:last-channels:${userId}`;

const isId = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n > 0;

/** Parse what was stored; anything unusable (missing, corrupt, wrong shape) is dropped. */
export function parseRemembered(stored: string | null): RememberedChannels {
	if (!stored) return {};
	let value: unknown;
	try {
		value = JSON.parse(stored);
	} catch {
		return {};
	}
	if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
	const result: RememberedChannels = {};
	for (const [groupId, channelId] of Object.entries(value)) {
		if (/^[1-9]\d*$/.test(groupId) && isId(channelId)) result[groupId] = channelId;
	}
	return result;
}

/** The group and channel of a channel page's path, or null for any other page. */
export function channelInPath(pathname: string): { groupId: number; channelId: number } | null {
	const match = /^\/groups\/([1-9]\d*)\/channels\/([1-9]\d*)\/?$/.exec(pathname);
	return match ? { groupId: Number(match[1]), channelId: Number(match[2]) } : null;
}

/**
 * Where a group's tab should go: the channel last open there if it still exists, otherwise the
 * group's first channel (in sidebar order). Only if its channels aren't known, the group page.
 */
export function groupLink(
	groupId: number,
	remembered: RememberedChannels,
	channelIds: Record<string, number[]> | undefined
): string {
	const channels = channelIds?.[groupId] ?? [];
	const last = remembered[groupId];
	const channelId = last && channels.includes(last) ? last : channels[0];
	return channelId ? `/groups/${groupId}/channels/${channelId}` : `/groups/${groupId}`;
}

/**
 * The remembered channels after a page has been shown: a channel page that loaded is remembered;
 * one that failed (deleted, or you were removed) is forgotten if it was the one remembered.
 * Returns the same object when nothing changes.
 */
export function afterVisit(remembered: RememberedChannels, pathname: string, failed: boolean): RememberedChannels {
	const visit = channelInPath(pathname);
	if (!visit) return remembered;
	const current = remembered[visit.groupId];
	if (failed) {
		if (current !== visit.channelId) return remembered;
		const { [visit.groupId]: _forgotten, ...rest } = remembered;
		return rest;
	}
	return current === visit.channelId ? remembered : { ...remembered, [visit.groupId]: visit.channelId };
}
