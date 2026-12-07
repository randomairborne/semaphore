/**
 * Pinning: each channel has at most one pinned message, shown to everyone in the channel with a
 * yellow highlight. Only the group creator may set or clear it. The pin is stored on the channel,
 * so deleting the channel (or its group), or deleting the pinned message, removes it by cascade.
 */
import { notExpired, transaction, type DB } from './db';
import { getChannelForMember, getChannelMessage, requireOwner, type Message } from './chat';
import { ChatError } from './types';

/** A channel's pinned message: the message itself, plus who pinned it and when. */
export interface ChannelPin {
	messageId: number;
	pinnedBy: { id: number; displayName: string; avatar: string | null };
	pinnedAt: number;
	message: Message;
}

interface PinRow {
	message_id: number;
	pinned_by: number;
	pinned_at: number;
	display_name: string;
	avatar_name: string | null;
}

/**
 * The channel's pinned message, or null. No permission check: callers have already confirmed the
 * user may see the channel. The message is shaped like the ones in the list, so it renders the
 * same, plus who pinned it and when.
 */
export function getChannelPin(db: DB, channelId: number): ChannelPin | null {
	const row = db
		.prepare(
			`SELECT p.message_id, p.pinned_by, p.pinned_at, u.display_name, u.avatar_name
			 FROM channel_pins p JOIN users u ON u.id = p.pinned_by JOIN messages m ON m.id = p.message_id
			 WHERE p.channel_id = ? AND ${notExpired('m')}`
		)
		.get(channelId) as PinRow | undefined;
	if (!row) return null;
	const { message } = getChannelMessage(db, row.message_id);
	return {
		messageId: row.message_id,
		pinnedBy: { id: row.pinned_by, displayName: row.display_name, avatar: row.avatar_name },
		pinnedAt: row.pinned_at,
		message
	};
}

/**
 * Pin `messageId` to the channel, replacing any pin already there. Only the group creator, and the
 * message must be in this channel (so a message from somewhere else can't be pinned here). Returns
 * the pin just set.
 */
export function pinMessage(
	db: DB,
	userId: number,
	groupId: number,
	channelId: number,
	messageId: number
): ChannelPin {
	requireOwner(db, groupId, userId);
	getChannelForMember(db, groupId, channelId, userId);
	if (!Number.isInteger(messageId) || messageId <= 0) {
		throw new ChatError(400, 'That message can’t be pinned.');
	}
	// A message that isn’t in this channel (or doesn’t exist) can’t be pinned to it.
	if (getChannelMessage(db, messageId).channelId !== channelId) {
		throw new ChatError(404, 'Message not found.');
	}
	transaction(db, () => {
		db.prepare('INSERT OR REPLACE INTO channel_pins (channel_id, message_id, pinned_by) VALUES (?, ?, ?)').run(
			channelId,
			messageId,
			userId
		);
	});
	return getChannelPin(db, channelId)!;
}

/**
 * Clear the channel's pin. Only the group creator. A no-op when nothing is pinned.
 */
export function unpinMessage(db: DB, userId: number, groupId: number, channelId: number): void {
	requireOwner(db, groupId, userId);
	getChannelForMember(db, groupId, channelId, userId);
	db.prepare('DELETE FROM channel_pins WHERE channel_id = ?').run(channelId);
}
