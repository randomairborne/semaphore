/**
 * A user's own account as a whole: deleting it, and exporting everything Semaphore holds about it.
 *
 * Deleting keeps the user row, scrubbed, because their messages stay (shown as "Deleted user");
 * see docs/DESIGN.md §6.13. Groups they created carry on without an owner.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { notExpired, transaction, type DB } from './db';
import { ChatError } from './types';
import { DELETED_DISPLAY_NAME, deletedHandle } from '../handle';

/** True if the account has been deleted. */
export function isDeleted(db: DB, userId: number): boolean {
	const row = db.prepare('SELECT deleted_at FROM users WHERE id = ?').get(userId) as { deleted_at: number | null } | undefined;
	return !!row && row.deleted_at !== null;
}

/**
 * Delete an account. Their messages and files stay (as "Deleted user"); everything that
 * identifies them goes: email, handle, name, password, picture, sessions, memberships, pending
 * invites to them, their invite links, and mentions of them. Groups they created keep going with
 * no owner; a group left with no members at all is deleted.
 *
 * Returns the stored file names the caller should remove from the uploads folder: their profile
 * picture, and the files of any group deleted for being empty.
 */
export function deleteAccount(db: DB, userId: number, now = Date.now()): string[] {
	const user = db.prepare('SELECT avatar_name, deleted_at FROM users WHERE id = ?').get(userId) as
		| { avatar_name: string | null; deleted_at: number | null }
		| undefined;
	if (!user || user.deleted_at !== null) throw new ChatError(404, 'Account not found.');

	return transaction(db, () => {
		const removed: string[] = user.avatar_name ? [user.avatar_name] : [];
		const groupIds = (db.prepare('SELECT group_id FROM group_members WHERE user_id = ?').all(userId) as { group_id: number }[]).map(
			(r) => r.group_id
		);

		db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
		db.prepare('DELETE FROM group_members WHERE user_id = ?').run(userId);
		db.prepare('DELETE FROM mentions WHERE user_id = ?').run(userId);
		db.prepare("UPDATE invites SET status = 'declined' WHERE invitee_id = ? AND status = 'pending'").run(userId);
		db.prepare('UPDATE invite_links SET revoked_at = ? WHERE created_by = ? AND revoked_at IS NULL').run(now, userId);

		// A group nobody is left in can never be reached again: remove it (and its files).
		const groupFiles = db.prepare(
			`SELECT a.stored_name FROM attachments a
			 JOIN messages m ON m.id = a.message_id JOIN channels c ON c.id = m.channel_id
			 WHERE c.group_id = ?`
		);
		for (const groupId of groupIds) {
			const left = db.prepare('SELECT 1 FROM group_members WHERE group_id = ? LIMIT 1').get(groupId);
			if (left) continue;
			removed.push(...(groupFiles.all(groupId) as { stored_name: string }[]).map((r) => r.stored_name));
			db.prepare('DELETE FROM groups WHERE id = ?').run(groupId);
		}

		db.prepare(
			`UPDATE users SET email = ?, handle = ?, display_name = ?, password_hash = '!',
			        avatar_name = NULL, avatar_type = NULL, deleted_at = ?
			 WHERE id = ?`
		).run(`deleted-${userId}@deleted.invalid`, deletedHandle(userId), DELETED_DISPLAY_NAME, now, userId);
		return removed;
	});
}

// ---- export -------------------------------------------------------------------------

const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());

interface PersonRow {
	id: number;
	handle: string;
	display_name: string;
}
const person = (r: PersonRow) => ({ id: r.id, handle: r.handle, displayName: r.display_name });

/**
 * Everything Semaphore holds about the user, as a plain object to save as JSON. Other people
 * appear only as id, handle and display name (never their email). Password hashes and session
 * tokens are never included. Attached files are listed with a link rather than embedded; the
 * profile picture is embedded (it's small).
 */
export function exportAccount(db: DB, userId: number, uploadsDir: string, now = Date.now()) {
	const user = db
		.prepare('SELECT id, email, handle, display_name, created_at, avatar_name, avatar_type, deleted_at FROM users WHERE id = ?')
		.get(userId) as
		| { id: number; email: string; handle: string; display_name: string; created_at: number; avatar_name: string | null; avatar_type: string | null; deleted_at: number | null }
		| undefined;
	if (!user || user.deleted_at !== null) throw new ChatError(404, 'Account not found.');

	let profilePicture: { type: string; base64: string } | null = null;
	if (user.avatar_name && user.avatar_type) {
		try {
			profilePicture = { type: user.avatar_type, base64: readFileSync(join(uploadsDir, user.avatar_name)).toString('base64') };
		} catch {
			profilePicture = null; // the file has gone missing; the rest of the export still matters
		}
	}

	const attachmentsOf = (column: 'message_id' | 'direct_message_id', id: number) =>
		(
			db.prepare(`SELECT id, original_name, mime_type, size FROM attachments WHERE ${column} = ? ORDER BY id`).all(id) as {
				id: number;
				original_name: string;
				mime_type: string;
				size: number;
			}[]
		).map((a) => ({ name: a.original_name, type: a.mime_type, size: a.size, url: `/files/${a.id}` }));

	const groups = (
		db
			.prepare(
				`SELECT g.id, g.name, m.role, m.joined_at FROM group_members m JOIN groups g ON g.id = m.group_id
				 WHERE m.user_id = ? ORDER BY m.joined_at`
			)
			.all(userId) as { id: number; name: string; role: string; joined_at: number }[]
	).map((g) => ({ id: g.id, name: g.name, role: g.role, joinedAt: iso(g.joined_at) }));

	const channelMessages = (
		db
			.prepare(
				`SELECT m.id, m.body, m.created_at, c.name AS channel, g.name AS grp FROM messages m
				 JOIN channels c ON c.id = m.channel_id JOIN groups g ON g.id = c.group_id
				 WHERE m.user_id = ? AND ${notExpired('m')} ORDER BY m.id`
			)
			.all(userId) as { id: number; body: string; created_at: number; channel: string; grp: string }[]
	).map((m) => ({
		id: m.id,
		group: m.grp,
		channel: m.channel,
		body: m.body,
		sentAt: iso(m.created_at),
		attachments: attachmentsOf('message_id', m.id)
	}));

	const directMessages = (
		db
			.prepare(
				`SELECT dm.id, dm.sender_id, dm.body, dm.created_at, g.name AS invite_group,
				        o.id AS other_id, o.handle AS other_handle, o.display_name AS other_name
				 FROM direct_messages dm
				 JOIN users o ON o.id = CASE WHEN dm.sender_id = ? THEN dm.recipient_id ELSE dm.sender_id END
				 LEFT JOIN invites i ON i.id = dm.invite_id LEFT JOIN groups g ON g.id = i.group_id
				 WHERE (dm.sender_id = ? OR dm.recipient_id = ?) AND ${notExpired('dm')} ORDER BY dm.id`
			)
			.all(userId, userId, userId) as {
			id: number;
			sender_id: number;
			body: string;
			created_at: number;
			invite_group: string | null;
			other_id: number;
			other_handle: string;
			other_name: string;
		}[]
	).map((m) => ({
		id: m.id,
		with: person({ id: m.other_id, handle: m.other_handle, display_name: m.other_name }),
		direction: m.sender_id === userId ? 'sent' : 'received',
		body: m.body,
		sentAt: iso(m.created_at),
		inviteToGroup: m.invite_group,
		attachments: attachmentsOf('direct_message_id', m.id)
	}));

	const invite = (r: { group_name: string | null; status: string; created_at: number } & Record<string, unknown>, who: PersonRow) => ({
		group: r.group_name,
		status: r.status,
		at: iso(r.created_at),
		person: person(who)
	});
	type InviteRow = { group_name: string | null; status: string; created_at: number; pid: number; phandle: string; pname: string };
	const invitesQuery = (mine: 'inviter_id' | 'invitee_id', theirs: 'inviter_id' | 'invitee_id') =>
		(
			db
				.prepare(
					`SELECT g.name AS group_name, i.status, i.created_at, u.id AS pid, u.handle AS phandle, u.display_name AS pname
					 FROM invites i LEFT JOIN groups g ON g.id = i.group_id JOIN users u ON u.id = i.${theirs}
					 WHERE i.${mine} = ? ORDER BY i.id`
				)
				.all(userId) as InviteRow[]
		).map((r) => invite(r, { id: r.pid, handle: r.phandle, display_name: r.pname }));

	const inviteLinks = (
		db
			.prepare(
				`SELECT g.name AS grp, l.created_at, l.expires_at, l.max_uses, l.uses, l.revoked_at
				 FROM invite_links l JOIN groups g ON g.id = l.group_id WHERE l.created_by = ? ORDER BY l.id`
			)
			.all(userId) as { grp: string; created_at: number; expires_at: number | null; max_uses: number | null; uses: number; revoked_at: number | null }[]
	).map((l) => ({
		group: l.grp,
		createdAt: iso(l.created_at),
		expiresAt: iso(l.expires_at),
		maxUses: l.max_uses,
		uses: l.uses,
		revokedAt: iso(l.revoked_at)
	}));

	const mentions = (
		db
			.prepare(
				`SELECT m.id, m.created_at, c.name AS channel, g.name AS grp, u.id AS aid, u.handle AS ahandle, u.display_name AS aname
				 FROM mentions mt JOIN messages m ON m.id = mt.message_id JOIN channels c ON c.id = m.channel_id
				 JOIN groups g ON g.id = c.group_id JOIN users u ON u.id = m.user_id
				 WHERE mt.user_id = ? AND ${notExpired('m')} ORDER BY mt.id`
			)
			.all(userId) as { id: number; created_at: number; channel: string; grp: string; aid: number; ahandle: string; aname: string }[]
	).map((m) => ({
		messageId: m.id,
		group: m.grp,
		channel: m.channel,
		by: person({ id: m.aid, handle: m.ahandle, display_name: m.aname }),
		at: iso(m.created_at)
	}));

	const sessions = (db.prepare('SELECT expires_at FROM sessions WHERE user_id = ? ORDER BY expires_at').all(userId) as { expires_at: number }[]).map(
		(s) => ({ expiresAt: iso(s.expires_at) })
	);

	return {
		format: 'semaphore-account-export',
		version: 1,
		exportedAt: iso(now),
		account: {
			id: user.id,
			email: user.email,
			handle: user.handle,
			displayName: user.display_name,
			createdAt: iso(user.created_at),
			profilePicture
		},
		groups,
		channelMessages,
		directMessages,
		invites: { sent: invitesQuery('inviter_id', 'invitee_id'), received: invitesQuery('invitee_id', 'inviter_id') },
		inviteLinks,
		mentions,
		sessions
	};
}
