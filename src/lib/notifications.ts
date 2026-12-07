import type { MentionNotice } from './server/mentions';

export type { MentionNotice };

/** Title, body, link and dedupe tag for a mention notification. */
export function mentionNotification(n: MentionNotice) {
	return {
		title: `${n.author.displayName} mentioned you in #${n.channelName}`,
		body: `${n.groupName}: ${n.preview}`,
		url: `/groups/${n.groupId}/channels/${n.channelId}`,
		// Same tag across tabs, so the browser shows one notification, not one per open tab.
		tag: `semaphore-mention-${n.id}`
	};
}

/** Skip the notification if the user is already looking at that channel. */
export function shouldNotify(n: MentionNotice, view: { visible: boolean; pathname: string }): boolean {
	return !(view.visible && view.pathname === mentionNotification(n).url);
}

/**
 * Where the client's mention cursor goes after a poll. A client with no cursor yet starts at
 * `latest` (no backlog of notifications); otherwise it advances past what it was given.
 */
export function nextCursor(cursor: number | null, response: { latest: number; mentions: { id: number }[] }): number {
	if (cursor === null) return response.latest;
	const last = response.mentions.at(-1)?.id ?? cursor;
	return Math.max(cursor, last);
}

/** Storage key for the cursor, per user, so switching accounts in one browser doesn't mix them. */
export const cursorKey = (userId: number) => `semaphore:mention-cursor:${userId}`;

/** Parse a stored cursor; anything unusable means "no cursor yet". */
export function parseCursor(stored: string | null): number | null {
	if (stored === null || stored.trim() === '') return null;
	const n = Number(stored);
	return Number.isInteger(n) && n >= 0 ? n : null;
}
