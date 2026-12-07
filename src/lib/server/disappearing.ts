/**
 * Disappearing messages: a channel or a DM conversation can have its messages deleted a set
 * time after they're sent. See docs/DESIGN.md §6.16.
 *
 * - The setting applies to messages sent after it changes: each message's expiry is fixed when
 *   it's sent (`expires_at`), so changing the setting never makes old messages vanish early, or
 *   brings back ones already gone.
 * - Reads skip expired messages (`notExpired` in db.ts), and the sweeper here deletes them, with
 *   their files, every few seconds. The browser also hides each one the moment it expires.
 */
import { requireOwner, getChannelForMember, type Channel } from './chat';
import { findPublicUserById } from './auth';
import { transaction, type DB } from './db';
import { removeStoredFiles } from './uploads';
import { ChatError, type PublicUser } from './types';

/** Owner-only: how long new messages in the channel last (null = kept). */
export function setChannelDisappearAfter(
	db: DB,
	userId: number,
	groupId: number,
	channelId: number,
	seconds: number | null
): Channel {
	requireOwner(db, groupId, userId);
	getChannelForMember(db, groupId, channelId, userId);
	db.prepare('UPDATE channels SET disappear_after = ? WHERE id = ?').run(seconds, channelId);
	return getChannelForMember(db, groupId, channelId, userId);
}

/**
 * Either person in a conversation sets how long its new messages last (null = kept). The other
 * person needn't agree, as in most chat apps; they're told live and see it in the header. A
 * conversation with a deleted account can't be changed (nothing new can be sent in it anyway).
 * Returns the person who changed it, for telling the other one.
 */
export function setDmDisappearAfter(db: DB, selfId: number, otherId: number, seconds: number | null): PublicUser {
	if (selfId === otherId) throw new ChatError(400, "You can't message yourself.");
	const other = findPublicUserById(db, otherId);
	if (!other) throw new ChatError(404, 'User not found.');
	if (db.prepare('SELECT 1 FROM users WHERE id = ? AND deleted_at IS NOT NULL').get(otherId)) {
		throw new ChatError(410, 'This account has been deleted, so it can’t receive messages.');
	}
	db.prepare(
		`INSERT INTO dm_settings (user_low, user_high, disappear_after) VALUES (?, ?, ?)
		 ON CONFLICT (user_low, user_high) DO UPDATE SET disappear_after = excluded.disappear_after`
	).run(Math.min(selfId, otherId), Math.max(selfId, otherId), seconds);
	return findPublicUserById(db, selfId)!;
}

/**
 * Delete every channel and direct message that has expired by `now`, with their attachments,
 * mentions and pins (by cascade). Returns the stored names of their files, for removal from
 * disk, and how many messages went.
 */
export function deleteExpiredMessages(db: DB, now = Date.now()): { files: string[]; deleted: number } {
	return transaction(db, () => {
		const files = (
			db
				.prepare(
					`SELECT a.stored_name FROM attachments a
					 LEFT JOIN messages m ON m.id = a.message_id
					 LEFT JOIN direct_messages dm ON dm.id = a.direct_message_id
					 WHERE m.expires_at <= ? OR dm.expires_at <= ?`
				)
				.all(now, now) as { stored_name: string }[]
		).map((r) => r.stored_name);
		const channel = db.prepare('DELETE FROM messages WHERE expires_at <= ?').run(now).changes;
		const direct = db.prepare('DELETE FROM direct_messages WHERE expires_at <= ?').run(now).changes;
		return { files, deleted: Number(channel) + Number(direct) };
	});
}

/** How often the sweeper runs. Reads already hide expired messages; this frees the space. */
export const SWEEP_INTERVAL_MS = 30_000;

/**
 * Start deleting expired messages and their files, now and every `intervalMs`. Errors are logged,
 * not thrown, so one bad sweep doesn't stop the next. Returns a function that stops it.
 */
export function startExpirySweeper(
	getDb: () => DB,
	uploadsDir: string,
	intervalMs = SWEEP_INTERVAL_MS,
	log: Pick<Console, 'info' | 'error'> = console
): { stop: () => void; sweep: () => void } {
	function sweep() {
		try {
			const { files, deleted } = deleteExpiredMessages(getDb());
			removeStoredFiles(uploadsDir, files);
			if (deleted) log.info(`[disappearing] deleted ${deleted} expired message(s)`);
		} catch (err) {
			log.error('[disappearing] sweep failed:', err);
		}
	}
	const timer = setInterval(sweep, intervalMs);
	timer.unref?.();
	sweep();
	return { stop: () => clearInterval(timer), sweep };
}
