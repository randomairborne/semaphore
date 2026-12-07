import { randomBytes } from 'node:crypto';
import { transaction, type DB } from './db';
import { getGroupForMember, isMember } from './chat';
import { ChatError, type PublicUser } from './types';
import { DEFAULT_EXPIRY_MS, EXPIRY_CHOICES, MAX_USES_CHOICES } from '../invite-options';

export const INVITE_LINK_TTL_MS = DEFAULT_EXPIRY_MS;

export interface InviteLinkOptions {
	/** Lifetime in ms from creation; null = never expires. Defaults to 7 days. */
	expiresInMs?: number | null;
	/** How many people may join with it; null = unlimited (the default). */
	maxUses?: number | null;
}

/**
 * Parse the create-link form. Only the offered choices are accepted, so the server never
 * trusts arbitrary durations or counts from the client. '' means never / no limit.
 */
export function parseInviteLinkOptions(expires: string, maxUses: string): Required<InviteLinkOptions> {
	const expiry = EXPIRY_CHOICES.find((c) => (c.ms === null ? '' : String(c.ms)) === expires);
	if (!expiry) throw new ChatError(400, 'Choose a valid expiry time.');
	const uses = MAX_USES_CHOICES.find((c) => (c.uses === null ? '' : String(c.uses)) === maxUses);
	if (!uses) throw new ChatError(400, 'Choose a valid number of uses.');
	return { expiresInMs: expiry.ms, maxUses: uses.uses };
}
const TOKEN_RE = /^[A-Za-z0-9_-]{16,64}$/;

/** True if `value` looks like an invite token; used before putting it into a URL. */
export function isInviteToken(value: string | null | undefined): value is string {
	return typeof value === 'string' && TOKEN_RE.test(value);
}

/**
 * The invite token in what someone pasted: a whole link (`https://chat.example.com/invite/<token>`,
 * with or without the scheme) or just the token. Throws a ChatError explaining what's wrong
 * otherwise, including when the link is for a different server than this one (`origin`).
 */
export function inviteTokenFromPaste(pasted: string, origin: string): string {
	const text = pasted.trim();
	if (isInviteToken(text)) return text;
	let url: URL | null = null;
	try {
		url = new URL(text);
	} catch {
		// No scheme ("chat.example.com/invite/…"): read it as a link on this server's scheme.
		try {
			url = new URL(`//${text}`, origin);
		} catch {
			url = null;
		}
	}
	const match = url && /^\/invite\/([^/]+)\/?$/.exec(url.pathname);
	if (!url || !match || !isInviteToken(match[1])) {
		throw new ChatError(400, "That doesn't look like an invite link. It should end in /invite/ and a code.");
	}
	if (url.host !== new URL(origin).host) {
		throw new ChatError(400, `That link is for a different Semaphore server (${url.host}). Open it there instead.`);
	}
	return match[1];
}

export interface InviteLink {
	id: number;
	token: string;
	createdAt: number;
	/** null = never expires */
	expiresAt: number | null;
	uses: number;
	/** null = unlimited */
	maxUses: number | null;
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
}

/** SQL condition for a link that can still be used at time `?`. */
const USABLE = `l.revoked_at IS NULL AND (l.expires_at IS NULL OR l.expires_at > ?)
	AND (l.max_uses IS NULL OR l.uses < l.max_uses)`;

/** Looks up a usable (unrevoked, unexpired) link, or null. */
function findActiveLink(db: DB, token: string, now: number): LinkRow | null {
	if (!isInviteToken(token)) return null;
	const row = db
		.prepare(
			`SELECT l.id, l.group_id, g.name AS group_name, g.owner_id, l.created_by
			 FROM invite_links l JOIN groups g ON g.id = l.group_id WHERE l.token = ? AND ${USABLE}`
		)
		.get(token, now) as LinkRow | undefined;
	return row ? { ...row } : null;
}

/** Any member can create a link. Defaults: expires in 7 days, unlimited uses. */
export function createInviteLink(
	db: DB,
	userId: number,
	groupId: number,
	options: InviteLinkOptions = {},
	now = Date.now()
): { id: number; token: string; expiresAt: number | null; maxUses: number | null } {
	getGroupForMember(db, groupId, userId);
	const expiresInMs = options.expiresInMs === undefined ? INVITE_LINK_TTL_MS : options.expiresInMs;
	const maxUses = options.maxUses ?? null;
	if (expiresInMs !== null && !(Number.isInteger(expiresInMs) && expiresInMs > 0)) {
		throw new ChatError(400, 'Choose a valid expiry time.');
	}
	if (maxUses !== null && !(Number.isInteger(maxUses) && maxUses > 0)) {
		throw new ChatError(400, 'Choose a valid number of uses.');
	}
	const token = randomBytes(16).toString('base64url');
	const expiresAt = expiresInMs === null ? null : now + expiresInMs;
	const id = Number(
		db
			.prepare(
				'INSERT INTO invite_links (token, group_id, created_by, created_at, expires_at, max_uses) VALUES (?, ?, ?, ?, ?, ?)'
			)
			.run(token, groupId, userId, now, expiresAt, maxUses).lastInsertRowid
	);
	return { id, token, expiresAt, maxUses };
}

/** Active links for a group, newest first. Members only. */
export function listInviteLinks(db: DB, userId: number, groupId: number, now = Date.now()): InviteLink[] {
	const group = getGroupForMember(db, groupId, userId);
	const rows = db
		.prepare(
			`SELECT l.id, l.token, l.created_at, l.expires_at, l.uses, l.max_uses,
			        u.id AS user_id, u.handle, u.display_name, u.avatar_name
			 FROM invite_links l JOIN users u ON u.id = l.created_by
			 WHERE l.group_id = ? AND ${USABLE}
			 ORDER BY l.id DESC`
		)
		.all(groupId, now) as unknown as {
		id: number;
		token: string;
		created_at: number;
		expires_at: number | null;
		uses: number;
		max_uses: number | null;
		user_id: number;
		handle: string;
		display_name: string;
		avatar_name: string | null;
	}[];
	return rows.map((r) => ({
		id: r.id,
		token: r.token,
		createdAt: r.created_at,
		expiresAt: r.expires_at,
		uses: r.uses,
		maxUses: r.max_uses,
		creator: { id: r.user_id, handle: r.handle, displayName: r.display_name, avatar: r.avatar_name },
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

/** What the invite page shows; null if the link is unknown, expired, used up or revoked. */
export function previewInviteLink(db: DB, token: string, now = Date.now()): InviteLinkPreview | null {
	const link = findActiveLink(db, token, now);
	if (!link) return null;
	const inviter = db
		.prepare('SELECT id, handle, display_name AS displayName, avatar_name AS avatar FROM users WHERE id = ?')
		.get(link.created_by) as unknown as PublicUser;
	return { groupId: link.group_id, groupName: link.group_name, inviter: { ...inviter } };
}

/**
 * Join the link's group, using up one of its uses. Idempotent: existing members are simply
 * returned the group id (without using up a use).
 * Any pending DM invites to the same group are marked accepted. Returns the group id.
 */
export function redeemInviteLink(db: DB, userId: number, token: string, now = Date.now()): number {
	const link = findActiveLink(db, token, now);
	if (!link) throw new ChatError(404, 'This invite link is invalid or has expired.');
	if (isMember(db, link.group_id, userId)) return link.group_id;
	transaction(db, () => {
		// Claim a use atomically so a limited link can't be over-redeemed.
		const claimed = db
			.prepare('UPDATE invite_links SET uses = uses + 1 WHERE id = ? AND (max_uses IS NULL OR uses < max_uses)')
			.run(link.id);
		if (claimed.changes !== 1) throw new ChatError(404, 'This invite link is invalid or has expired.');
		db.prepare("INSERT INTO group_members (group_id, user_id, role) VALUES (?, ?, 'member')").run(
			link.group_id,
			userId
		);
		db.prepare(
			"UPDATE invites SET status = 'accepted' WHERE group_id = ? AND invitee_id = ? AND status = 'pending'"
		).run(link.group_id, userId);
	});
	return link.group_id;
}
