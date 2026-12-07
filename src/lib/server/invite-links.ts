import { randomBytes } from 'node:crypto';
import { transaction, type DB } from './db';
import { getGroupForMember, isMember } from './chat';
import { ChatError, type PublicUser } from './types';

export const INVITE_LINK_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const TOKEN_RE = /^[A-Za-z0-9_-]{16,64}$/;

/** True if `value` looks like an invite token; used before putting it into a URL. */
export function isInviteToken(value: string | null | undefined): value is string {
	return typeof value === 'string' && TOKEN_RE.test(value);
}

export interface InviteLink {
	id: number;
	token: string;
	createdAt: number;
	expiresAt: number;
	uses: number;
	creator: PublicUser;
	/** Whether the viewing user may revoke it (its creator or the group owner). */
	canRevoke: boolean;
}

/** What someone holding the link may see before joining. No emails. */
export interface InviteLinkPreview {
	groupId: number;
	groupName: string;
	inviter: PublicUser;
}

interface LinkRow {
	id: number;
	group_id: number;
	group_name: string;
	owner_id: number;
	created_by: number;
	expires_at: number;
	revoked_at: number | null;
}

/** Looks up a usable (unrevoked, unexpired) link, or null. */
function findActiveLink(db: DB, token: string, now: number): LinkRow | null {
	if (!isInviteToken(token)) return null;
	const row = db
		.prepare(
			`SELECT l.id, l.group_id, g.name AS group_name, g.owner_id, l.created_by, l.expires_at, l.revoked_at
			 FROM invite_links l JOIN groups g ON g.id = l.group_id WHERE l.token = ?`
		)
		.get(token) as LinkRow | undefined;
	if (!row || row.revoked_at !== null || row.expires_at <= now) return null;
	return { ...row };
}

/** Any member can create a link; it lasts INVITE_LINK_TTL_MS and can be used any number of times. */
export function createInviteLink(
	db: DB,
	userId: number,
	groupId: number,
	now = Date.now()
): { id: number; token: string; expiresAt: number } {
	getGroupForMember(db, groupId, userId);
	const token = randomBytes(16).toString('base64url');
	const expiresAt = now + INVITE_LINK_TTL_MS;
	const id = Number(
		db
			.prepare('INSERT INTO invite_links (token, group_id, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?)')
			.run(token, groupId, userId, now, expiresAt).lastInsertRowid
	);
	return { id, token, expiresAt };
}

/** Active links for a group, newest first. Members only. */
export function listInviteLinks(db: DB, userId: number, groupId: number, now = Date.now()): InviteLink[] {
	const group = getGroupForMember(db, groupId, userId);
	const rows = db
		.prepare(
			`SELECT l.id, l.token, l.created_at, l.expires_at, l.uses, u.id AS user_id, u.handle, u.display_name
			 FROM invite_links l JOIN users u ON u.id = l.created_by
			 WHERE l.group_id = ? AND l.revoked_at IS NULL AND l.expires_at > ?
			 ORDER BY l.id DESC`
		)
		.all(groupId, now) as unknown as {
		id: number;
		token: string;
		created_at: number;
		expires_at: number;
		uses: number;
		user_id: number;
		handle: string;
		display_name: string;
	}[];
	return rows.map((r) => ({
		id: r.id,
		token: r.token,
		createdAt: r.created_at,
		expiresAt: r.expires_at,
		uses: r.uses,
		creator: { id: r.user_id, handle: r.handle, displayName: r.display_name },
		canRevoke: r.user_id === userId || group.ownerId === userId
	}));
}

/** The link's creator or the group owner can revoke it. */
export function revokeInviteLink(db: DB, userId: number, groupId: number, linkId: number, now = Date.now()): void {
	const group = getGroupForMember(db, groupId, userId);
	const link = db
		.prepare('SELECT created_by FROM invite_links WHERE id = ? AND group_id = ? AND revoked_at IS NULL')
		.get(linkId, groupId) as { created_by: number } | undefined;
	if (!link) throw new ChatError(404, 'Invite link not found.');
	if (link.created_by !== userId && group.ownerId !== userId) {
		throw new ChatError(403, 'Only the link creator or the group creator can revoke it.');
	}
	db.prepare('UPDATE invite_links SET revoked_at = ? WHERE id = ?').run(now, linkId);
}

/** What the invite page shows; null if the link is unknown, expired or revoked. */
export function previewInviteLink(db: DB, token: string, now = Date.now()): InviteLinkPreview | null {
	const link = findActiveLink(db, token, now);
	if (!link) return null;
	const inviter = db
		.prepare('SELECT id, handle, display_name AS displayName FROM users WHERE id = ?')
		.get(link.created_by) as unknown as PublicUser;
	return { groupId: link.group_id, groupName: link.group_name, inviter: { ...inviter } };
}

/**
 * Join the link's group. Idempotent: existing members are simply returned the group id.
 * Any pending DM invites to the same group are marked accepted. Returns the group id.
 */
export function redeemInviteLink(db: DB, userId: number, token: string, now = Date.now()): number {
	const link = findActiveLink(db, token, now);
	if (!link) throw new ChatError(404, 'This invite link is invalid or has expired.');
	if (isMember(db, link.group_id, userId)) return link.group_id;
	transaction(db, () => {
		db.prepare("INSERT INTO group_members (group_id, user_id, role) VALUES (?, ?, 'member')").run(
			link.group_id,
			userId
		);
		db.prepare('UPDATE invite_links SET uses = uses + 1 WHERE id = ?').run(link.id);
		db.prepare(
			"UPDATE invites SET status = 'accepted' WHERE group_id = ? AND invitee_id = ? AND status = 'pending'"
		).run(link.group_id, userId);
	});
	return link.group_id;
}
