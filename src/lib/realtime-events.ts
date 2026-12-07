/**
 * What the server pushes over the /realtime WebSocket, and the pure helpers the browser uses
 * to act on it. Shared by server and browser (type-only imports from server modules).
 */
import type { DirectMessage, Message } from './server/chat';
import type { MentionNotice } from './server/mentions';
import type { ChannelPin } from './server/pins';
import type { PublicUser } from './server/types';

/** Where the socket lives. Must match `REALTIME_PATH` in server/realtime-bridge.ts (tested). */
export const REALTIME_PATH = '/realtime';

/** The server closes with this code when the socket's session has ended; the client then stops. */
export const CLOSE_SESSION_ENDED_CODE = 4401;

export type RealtimeEvent =
	/** A new message in a channel: sent to every member of the group. */
	| { type: 'channel-message'; groupId: number; channelId: number; message: Message }
	/** A new direct message (including an invite): sent to both people in the conversation. */
	| { type: 'direct-message'; senderId: number; recipientId: number; sender: PublicUser; message: DirectMessage }
	/** The receiving user was @mentioned. */
	| { type: 'mention'; notice: MentionNotice }
	/** Someone paged the receiving user: they're needed (shown as a full-screen alert). */
	| { type: 'page'; from: PublicUser; at: number }
	/** A channel's pin changed (set or cleared); null means it was cleared. */
	| { type: 'channel-pin'; groupId: number; channelId: number; pin: ChannelPin | null }
	/** How long new messages in a channel last changed (null = kept): sent to the group. */
	| { type: 'channel-disappear'; groupId: number; channelId: number; disappearAfter: number | null }
	/** How long new messages in a DM conversation last changed: sent to both people. */
	| { type: 'dm-disappear'; userIds: [number, number]; by: PublicUser; disappearAfter: number | null };

const TYPES = new Set<string>([
	'channel-message',
	'direct-message',
	'mention',
	'page',
	'channel-pin',
	'channel-disappear',
	'dm-disappear'
]);

/** Decode one socket frame; anything that isn't a known event is ignored (null). */
export function parseEvent(data: unknown): RealtimeEvent | null {
	if (typeof data !== 'string') return null;
	try {
		const value = JSON.parse(data);
		return value && typeof value === 'object' && TYPES.has(value.type) ? (value as RealtimeEvent) : null;
	} catch {
		return null;
	}
}

/** The socket's URL for the page's location: wss:// on https pages, ws:// otherwise. */
export function realtimeUrl(location: { protocol: string; host: string }): string {
	return `${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}${REALTIME_PATH}`;
}

export const RECONNECT_BASE_MS = 1000;
export const RECONNECT_MAX_MS = 30_000;

/**
 * How long to wait before reconnect attempt number `attempt` (0-based): doubling from 1s up to
 * 30s, with jitter (50–100% of that) so clients don't all return at once after a restart.
 */
export function reconnectDelay(attempt: number, random = Math.random): number {
	const ceiling = Math.min(RECONNECT_MAX_MS, RECONNECT_BASE_MS * 2 ** Math.max(0, attempt));
	return Math.round(ceiling * (0.5 + random() / 2));
}

/** True if the event is a new message in this channel. */
export function isChannelMessageFor(
	event: RealtimeEvent,
	groupId: number,
	channelId: number
): event is Extract<RealtimeEvent, { type: 'channel-message' }> {
	return event.type === 'channel-message' && event.groupId === groupId && event.channelId === channelId;
}

/**
 * True if the event is a new message in the conversation with `otherId`. (The server only
 * sends DMs to their two participants, so the other end is enough to identify it.)
 */
export function isDirectMessageWith(
	event: RealtimeEvent,
	otherId: number
): event is Extract<RealtimeEvent, { type: 'direct-message' }> {
	return event.type === 'direct-message' && (event.senderId === otherId || event.recipientId === otherId);
}

/** True if the event is a pin change for this channel. */
export function isChannelPinFor(
	event: RealtimeEvent,
	groupId: number,
	channelId: number
): event is Extract<RealtimeEvent, { type: 'channel-pin' }> {
	return event.type === 'channel-pin' && event.groupId === groupId && event.channelId === channelId;
}

/** True if the event changes how long messages last in this channel. */
export function isChannelDisappearFor(
	event: RealtimeEvent,
	groupId: number,
	channelId: number
): event is Extract<RealtimeEvent, { type: 'channel-disappear' }> {
	return event.type === 'channel-disappear' && event.groupId === groupId && event.channelId === channelId;
}

/**
 * True if the event changes how long messages last in the conversation with `otherId`. (It's
 * only sent to the two people in it, so the other end is enough to identify it.)
 */
export function isDmDisappearWith(
	event: RealtimeEvent,
	otherId: number
): event is Extract<RealtimeEvent, { type: 'dm-disappear' }> {
	return event.type === 'dm-disappear' && event.userIds.includes(otherId);
}

/**
 * The loaded messages plus ones pushed since, without duplicates, oldest first. A message can
 * arrive both ways (your own post is pushed and also reloaded by the form); the loaded copy wins.
 */
export function mergeById<T extends { id: number }>(loaded: T[], live: T[]): T[] {
	const seen = new Set(loaded.map((m) => m.id));
	const extra = live.filter((m) => !seen.has(m.id) && (seen.add(m.id), true));
	if (extra.length === 0) return loaded;
	return [...loaded, ...extra].sort((a, b) => a.id - b.id);
}
