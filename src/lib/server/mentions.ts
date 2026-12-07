import type { DB } from './db';
import { extractMentions } from '../mentions';
import type { PublicUser } from './types';

export const MENTION_PREVIEW_LENGTH = 140;

/** A notification-ready view of one @mention of the user. */
export interface MentionNotice {
	id: number;
	messageId: number;
	groupId: number;
	groupName: string;
	channelId: number;
	channelName: string;
	author: PublicUser;
	/** Message text, truncated for notifications. */
	preview: string;
	createdAt: number;
}

/**
 * Record mentions in a just-posted channel message. Only handles of *other members of the
 * same group* are recorded, so mentioning outsiders notifies (and reveals) nothing.
 * Call inside the posting transaction.
 */
export function recordMentions(db: DB, messageId: number, groupId: number, authorId: number, body: string): number[] {
	const handles = extractMentions(body);
	if (handles.length === 0) return [];
	const rows = db
		.prepare(
			`SELECT u.id FROM users u JOIN group_members m ON m.user_id = u.id AND m.group_id = ?
			 WHERE u.handle IN (${handles.map(() => '?').join(', ')}) AND u.id != ?`
		)
		.all(groupId, ...handles, authorId) as { id: number }[];
	const insert = db.prepare('INSERT OR IGNORE INTO mentions (message_id, user_id) VALUES (?, ?)');
	for (const { id } of rows) insert.run(messageId, id);
	return rows.map((r) => r.id);
}

/** Highest mention id for the user (0 if none): the starting cursor for a new client. */
export function latestMentionId(db: DB, userId: number): number {
	const row = db.prepare('SELECT MAX(id) AS id FROM mentions WHERE user_id = ?').get(userId) as { id: number | null };
	return row.id ?? 0;
}

/**
 * Mentions of `userId` newer than `afterId`, oldest first. Only mentions in groups the user
 * still belongs to are returned, so someone removed from a group stops hearing from it.
 */
export function listMentionsSince(db: DB, userId: number, afterId: number, limit = 20): MentionNotice[] {
	const rows = db
		.prepare(
			`SELECT mt.id, msg.id AS message_id, msg.body, msg.created_at,
			        c.id AS channel_id, c.name AS channel_name, g.id AS group_id, g.name AS group_name,
			        u.id AS author_id, u.handle AS author_handle, u.display_name AS author_name
			 FROM mentions mt
			 JOIN messages msg ON msg.id = mt.message_id
			 JOIN channels c ON c.id = msg.channel_id
			 JOIN groups g ON g.id = c.group_id
			 JOIN group_members gm ON gm.group_id = g.id AND gm.user_id = mt.user_id
			 JOIN users u ON u.id = msg.user_id
			 WHERE mt.user_id = ? AND mt.id > ?
			 ORDER BY mt.id ASC LIMIT ?`
		)
		.all(userId, afterId, limit) as unknown as {
		id: number;
		message_id: number;
		body: string;
		created_at: number;
		channel_id: number;
		channel_name: string;
		group_id: number;
		group_name: string;
		author_id: number;
		author_handle: string;
		author_name: string;
	}[];
	return rows.map((r) => ({
		id: r.id,
		messageId: r.message_id,
		groupId: r.group_id,
		groupName: r.group_name,
		channelId: r.channel_id,
		channelName: r.channel_name,
		author: { id: r.author_id, handle: r.author_handle, displayName: r.author_name },
		preview: r.body.length > MENTION_PREVIEW_LENGTH ? `${r.body.slice(0, MENTION_PREVIEW_LENGTH - 1)}…` : r.body,
		createdAt: r.created_at
	}));
}
