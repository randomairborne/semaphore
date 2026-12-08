import { notExpired, transaction, type DB } from './db';
import { expiryFor } from '../disappearing';
import { findPublicUserByHandle, findPublicUserById, normalizeHandle } from './auth';
import { recordMentions } from './mentions';
import { ChatError, type PublicUser } from './types';
import { isInlineAudio, isInlineImage, isViewablePdf, type StoredUpload } from './uploads';
import { MAX_FILES_PER_MESSAGE } from '../files';

export const MAX_MESSAGE_LENGTH = 4000;
/** Files one message can carry. */
export const MAX_ATTACHMENTS_PER_MESSAGE = MAX_FILES_PER_MESSAGE;

export interface Group {
	id: number;
	name: string;
	ownerId: number;
}
export interface Channel {
	id: number;
	groupId: number;
	name: string;
	/** Whether members may attach files here (set by the group creator). */
	uploadsEnabled: boolean;
	/** Seconds after which new messages here disappear (set by the group creator); null = kept. */
	disappearAfter: number | null;
}
export interface Attachment {
	id: number;
	name: string;
	size: number;
	/** True for recognised image types, which are shown inline rather than as a download link. */
	isImage: boolean;
	/** True for recognised audio (MP3), which gets a player rather than just a download link. */
	isAudio: boolean;
	/** True for PDFs, which open in the in-app PDF viewer rather than straight to a download. */
	isPdf: boolean;
}
export interface Message {
	id: number;
	body: string;
	createdAt: number;
	author: { id: number; displayName: string; avatar: string | null };
	attachments: Attachment[];
	/** When it disappears (ms), or null if it's kept. */
	expiresAt: number | null;
}
export interface Member extends PublicUser {
	role: 'owner' | 'member';
}
export type InviteStatus = 'pending' | 'accepted' | 'declined';
export interface DirectMessage {
	id: number;
	senderId: number;
	body: string;
	createdAt: number;
	invite: { id: number; groupId: number; groupName: string; status: InviteStatus } | null;
	attachments: Attachment[];
	/** When it disappears (ms), or null if it's kept. */
	expiresAt: number | null;
}
export interface Conversation {
	user: PublicUser;
	lastMessageAt: number;
	/**
	 * The most recent message, for a one-line preview. For an invite, `preview` is already
	 * worded from the reader's side ("You invited them…" / "Invited you…") and `invite` is true,
	 * so it needs no "You:" prefix.
	 */
	lastMessage: { fromMe: boolean; invite: boolean; preview: string };
}

/** An invite's one-line preview, from the reader's side. */
export function invitePreview(fromMe: boolean, groupName: string): string {
	return fromMe ? `You invited them to join ${groupName}` : `Invited you to join ${groupName}`;
}

export const CONVERSATION_PREVIEW_LENGTH = 100;

/** One line of text for a message: its body (shortened), or what it carried if it has no text. */
export function previewText(body: string, fileCount: number): string {
	const oneLine = body.replace(/\s+/g, ' ').trim();
	if (!oneLine) return fileCount === 1 ? 'Sent a file' : fileCount > 1 ? `Sent ${fileCount} files` : '';
	return oneLine.length > CONVERSATION_PREVIEW_LENGTH
		? `${oneLine.slice(0, CONVERSATION_PREVIEW_LENGTH - 1)}…`
		: oneLine;
}

// ---- validation -----------------------------------------------------------

export function validateGroupName(name: string): string {
	const trimmed = name.trim();
	if (trimmed.length < 1 || trimmed.length > 50) {
		throw new ChatError(400, 'Group name must be 1–50 characters.');
	}
	return trimmed;
}

/** Channels are slugs: "Off Topic" -> "off-topic". */
export function normalizeChannelName(name: string): string {
	const slug = name
		.trim()
		.toLowerCase()
		.replace(/\s+/g, '-')
		.replace(/[^a-z0-9_-]/g, '');
	if (slug.length < 1 || slug.length > 32) {
		throw new ChatError(400, 'Channel name must be 1–32 letters, numbers, - or _.');
	}
	return slug;
}

/** Trimmed message text. It may be empty only when the message carries files (`allowEmpty`). */
export function validateMessageBody(body: string, allowEmpty = false): string {
	const trimmed = body.trim();
	if (!trimmed && !allowEmpty) throw new ChatError(400, 'Message cannot be empty.');
	if (trimmed.length > MAX_MESSAGE_LENGTH) {
		throw new ChatError(400, `Message must be at most ${MAX_MESSAGE_LENGTH} characters.`);
	}
	return trimmed;
}

// ---- groups ---------------------------------------------------------------

export function isMember(db: DB, groupId: number, userId: number): boolean {
	return !!db
		.prepare('SELECT 1 FROM group_members WHERE group_id = ? AND user_id = ?')
		.get(groupId, userId);
}

/** Creates a group owned by `ownerId` with a default #general channel. */
export function createGroup(db: DB, ownerId: number, name: string): Group {
	const groupName = validateGroupName(name);
	return transaction(db, () => {
		const groupId = Number(
			db.prepare('INSERT INTO groups (name, owner_id) VALUES (?, ?)').run(groupName, ownerId)
				.lastInsertRowid
		);
		db.prepare('INSERT INTO group_members (group_id, user_id, role) VALUES (?, ?, ?)').run(
			groupId,
			ownerId,
			'owner'
		);
		db.prepare('INSERT INTO channels (group_id, name) VALUES (?, ?)').run(groupId, 'general');
		return { id: groupId, name: groupName, ownerId };
	});
}

/**
 * The user's groups in their own tab order. Groups they haven't arranged (e.g. ones joined
 * since) come after the arranged ones, alphabetically.
 */
export function listGroupsForUser(db: DB, userId: number): Group[] {
	return db
		.prepare(
			`SELECT g.id, g.name, g.owner_id AS ownerId FROM groups g
			 JOIN group_members m ON m.group_id = g.id
			 WHERE m.user_id = ?
			 ORDER BY m.position IS NULL, m.position, g.name COLLATE NOCASE`
		)
		.all(userId) as unknown as Group[];
}

/**
 * The channel ids of every group the user belongs to, keyed by group id, in sidebar order (by
 * name, as `listChannels`). The browser uses these for group tabs: to check that the channel it
 * remembers still exists, and otherwise to open the first one.
 */
export function channelIdsByGroup(db: DB, userId: number): Record<number, number[]> {
	const rows = db
		.prepare(
			`SELECT c.group_id, c.id FROM channels c
			 JOIN group_members m ON m.group_id = c.group_id AND m.user_id = ?
			 ORDER BY c.group_id, c.name`
		)
		.all(userId) as { group_id: number; id: number }[];
	const byGroup: Record<number, number[]> = {};
	for (const { group_id, id } of rows) (byGroup[group_id] ??= []).push(id);
	return byGroup;
}

/**
 * Save the order of the user's group tabs. `groupIds` must list exactly the groups they
 * belong to, each once; this only ever changes their own order, never anyone else's.
 */
export function reorderGroups(db: DB, userId: number, groupIds: number[]): Group[] {
	const current = listGroupsForUser(db, userId).map((g) => g.id);
	const valid =
		groupIds.length === current.length &&
		new Set(groupIds).size === groupIds.length &&
		groupIds.every((id) => current.includes(id));
	if (!valid) throw new ChatError(400, 'That order does not match your groups. Reload and try again.');
	transaction(db, () => {
		const update = db.prepare('UPDATE group_members SET position = ? WHERE group_id = ? AND user_id = ?');
		groupIds.forEach((groupId, position) => update.run(position, groupId, userId));
	});
	return listGroupsForUser(db, userId);
}

/** Returns the group if `userId` is a member. Non-members get a 404 so group existence isn't leaked. */
export function getGroupForMember(db: DB, groupId: number, userId: number): Group {
	const group = db
		.prepare(
			`SELECT g.id, g.name, g.owner_id AS ownerId FROM groups g
			 JOIN group_members m ON m.group_id = g.id
			 WHERE g.id = ? AND m.user_id = ?`
		)
		.get(groupId, userId) as Group | undefined;
	if (!group) throw new ChatError(404, 'Group not found.');
	return { ...group };
}

export function listMembers(db: DB, groupId: number, userId: number): Member[] {
	getGroupForMember(db, groupId, userId);
	return db
		.prepare(
			`SELECT u.id, u.handle, u.display_name AS displayName, u.avatar_name AS avatar, m.role FROM group_members m
			 JOIN users u ON u.id = m.user_id
			 WHERE m.group_id = ? ORDER BY m.role = 'owner' DESC, u.display_name COLLATE NOCASE`
		)
		.all(groupId) as unknown as Member[];
}

/**
 * Owner-only: remove someone from the group. Invite links they created for it are revoked
 * so they can't use their own link to come straight back. (This is not a ban: a link from
 * someone else, or a new invite, can still let them rejoin.)
 */
export function removeMember(db: DB, ownerId: number, groupId: number, memberId: number, now = Date.now()): void {
	requireOwner(db, groupId, ownerId);
	if (memberId === ownerId) throw new ChatError(400, "You can't remove yourself from your own group.");
	if (!isMember(db, groupId, memberId)) throw new ChatError(404, "That person isn't in this group.");
	transaction(db, () => {
		db.prepare('DELETE FROM group_members WHERE group_id = ? AND user_id = ?').run(groupId, memberId);
		db.prepare(
			'UPDATE invite_links SET revoked_at = ? WHERE group_id = ? AND created_by = ? AND revoked_at IS NULL'
		).run(now, groupId, memberId);
	});
}

/**
 * Leave a group. The creator can't (they'd leave it ownerless on purpose; they can delete it
 * instead). Like being removed, the invite links you made for it are revoked. If nobody is left
 * (possible in a group whose creator deleted their account), the group goes too; returns the
 * stored names of its files then, for removal from disk.
 */
export function leaveGroup(db: DB, userId: number, groupId: number, now = Date.now()): string[] {
	const group = getGroupForMember(db, groupId, userId);
	if (group.ownerId === userId) {
		throw new ChatError(403, "You created this group, so you can't leave it. You can delete it from its page instead.");
	}
	return transaction(db, () => {
		db.prepare('DELETE FROM group_members WHERE group_id = ? AND user_id = ?').run(groupId, userId);
		db.prepare(
			'UPDATE invite_links SET revoked_at = ? WHERE group_id = ? AND created_by = ? AND revoked_at IS NULL'
		).run(now, groupId, userId);
		if (db.prepare('SELECT 1 FROM group_members WHERE group_id = ? LIMIT 1').get(groupId)) return [];
		const files = storedNames(db, 'c.group_id', groupId);
		db.prepare('DELETE FROM groups WHERE id = ?').run(groupId);
		return files;
	});
}

// ---- channels & messages --------------------------------------------------

const CHANNEL_COLUMNS = 'id, group_id, name, uploads_enabled, disappear_after';
type ChannelRow = { id: number; group_id: number; name: string; uploads_enabled: number; disappear_after: number | null };
const toChannel = (r: ChannelRow): Channel => ({
	id: r.id,
	groupId: r.group_id,
	name: r.name,
	uploadsEnabled: r.uploads_enabled === 1,
	disappearAfter: r.disappear_after
});

export function listChannels(db: DB, groupId: number, userId: number): Channel[] {
	getGroupForMember(db, groupId, userId);
	const rows = db
		.prepare(`SELECT ${CHANNEL_COLUMNS} FROM channels WHERE group_id = ? ORDER BY name`)
		.all(groupId) as unknown as ChannelRow[];
	return rows.map(toChannel);
}

/** Throws 403 unless `userId` created (owns) the group. Non-members still get 404. */
export function requireOwner(db: DB, groupId: number, userId: number): Group {
	const group = getGroupForMember(db, groupId, userId);
	if (group.ownerId !== userId) {
		throw new ChatError(403, 'Only the group creator can do that.');
	}
	return group;
}

/** Owner-only: add a channel to the group. */
export function createChannel(db: DB, userId: number, groupId: number, name: string): Channel {
	requireOwner(db, groupId, userId);
	const channelName = normalizeChannelName(name);
	if (db.prepare('SELECT 1 FROM channels WHERE group_id = ? AND name = ?').get(groupId, channelName)) {
		throw new ChatError(409, `#${channelName} already exists.`);
	}
	const id = Number(
		db.prepare('INSERT INTO channels (group_id, name) VALUES (?, ?)').run(groupId, channelName)
			.lastInsertRowid
	);
	return { id, groupId, name: channelName, uploadsEnabled: true, disappearAfter: null };
}

/** Owner-only: allow or forbid file uploads in a channel. Files already posted stay. */
export function setChannelUploads(
	db: DB,
	userId: number,
	groupId: number,
	channelId: number,
	enabled: boolean
): Channel {
	requireOwner(db, groupId, userId);
	getChannelForMember(db, groupId, channelId, userId);
	db.prepare('UPDATE channels SET uploads_enabled = ? WHERE id = ?').run(enabled ? 1 : 0, channelId);
	return getChannelForMember(db, groupId, channelId, userId);
}

/** Stored file names of every attachment matching `where` (for removing files from disk). */
function storedNames(db: DB, where: string, id: number): string[] {
	const rows = db
		.prepare(
			`SELECT a.stored_name FROM attachments a
			 JOIN messages m ON m.id = a.message_id JOIN channels c ON c.id = m.channel_id
			 WHERE ${where} = ?`
		)
		.all(id) as { stored_name: string }[];
	return rows.map((r) => r.stored_name);
}

/**
 * Owner-only: delete a channel and its messages. A group always keeps at least one channel.
 * Returns the stored names of the files that were attached in it, for removal from disk.
 */
export function deleteChannel(db: DB, userId: number, groupId: number, channelId: number): string[] {
	requireOwner(db, groupId, userId);
	getChannelForMember(db, groupId, channelId, userId);
	const { n } = db.prepare('SELECT COUNT(*) AS n FROM channels WHERE group_id = ?').get(groupId) as {
		n: number;
	};
	if (n <= 1) throw new ChatError(400, 'A group needs at least one channel.');
	return transaction(db, () => {
		const files = storedNames(db, 'c.id', channelId);
		db.prepare('DELETE FROM channels WHERE id = ?').run(channelId);
		return files;
	});
}

/**
 * Owner-only: delete the group. Foreign-key cascades remove its members, channels,
 * messages, attachments and invites; invite DMs stay in the conversation as plain text.
 * Returns the stored names of the files that were attached in it, for removal from disk.
 */
export function deleteGroup(db: DB, userId: number, groupId: number): string[] {
	requireOwner(db, groupId, userId);
	return transaction(db, () => {
		const files = storedNames(db, 'c.group_id', groupId);
		db.prepare('DELETE FROM groups WHERE id = ?').run(groupId);
		return files;
	});
}

/** Returns the channel if it exists in `groupId` and `userId` is a member of that group. */
export function getChannelForMember(
	db: DB,
	groupId: number,
	channelId: number,
	userId: number
): Channel {
	getGroupForMember(db, groupId, userId);
	const row = db
		.prepare(`SELECT ${CHANNEL_COLUMNS} FROM channels WHERE id = ? AND group_id = ?`)
		.get(channelId, groupId) as ChannelRow | undefined;
	if (!row) throw new ChatError(404, 'Channel not found.');
	return toChannel(row);
}

interface MessageRow {
	id: number;
	body: string;
	created_at: number;
	user_id: number;
	display_name: string;
	avatar_name: string | null;
	expires_at: number | null;
}

/** Most recent `limit` messages in chronological order. */
export function listMessages(
	db: DB,
	groupId: number,
	channelId: number,
	userId: number,
	limit = 100
): Message[] {
	getChannelForMember(db, groupId, channelId, userId);
	const rows = db
		.prepare(
			`SELECT * FROM (
				SELECT msg.id, msg.body, msg.created_at, msg.expires_at, u.id AS user_id, u.display_name, u.avatar_name
				FROM messages msg JOIN users u ON u.id = msg.user_id
				WHERE msg.channel_id = ? AND ${notExpired('msg')} ORDER BY msg.id DESC LIMIT ?
			) ORDER BY id ASC`
		)
		.all(channelId, limit) as unknown as MessageRow[];
	return toMessages(db, rows);
}

function toMessages(db: DB, rows: MessageRow[]): Message[] {
	const attachments = attachmentsFor(
		db,
		'message_id',
		rows.map((r) => r.id)
	);
	return rows.map((r) => ({
		id: r.id,
		body: r.body,
		createdAt: r.created_at,
		author: { id: r.user_id, displayName: r.display_name, avatar: r.avatar_name },
		attachments: attachments.get(r.id) ?? [],
		expiresAt: r.expires_at
	}));
}

/**
 * One channel message and where it was posted, for pushing it to the group's members as it
 * arrives. No permission check: callers pass the id of a message they have just posted.
 */
export function getChannelMessage(
	db: DB,
	messageId: number
): { groupId: number; channelId: number; message: Message } {
	const row = db
		.prepare(
			`SELECT msg.id, msg.body, msg.created_at, msg.expires_at, u.id AS user_id, u.display_name, u.avatar_name,
			        c.id AS channel_id, c.group_id
			 FROM messages msg JOIN users u ON u.id = msg.user_id JOIN channels c ON c.id = msg.channel_id
			 WHERE msg.id = ?`
		)
		.get(messageId) as (MessageRow & { channel_id: number; group_id: number }) | undefined;
	if (!row) throw new ChatError(404, 'Message not found.');
	return { groupId: row.group_id, channelId: row.channel_id, message: toMessages(db, [row])[0] };
}

/** Ids of everyone in the group (no permission check: for deciding who receives a push). */
export function memberIds(db: DB, groupId: number): number[] {
	const rows = db.prepare('SELECT user_id FROM group_members WHERE group_id = ?').all(groupId) as {
		user_id: number;
	}[];
	return rows.map((r) => r.user_id);
}

/** Attachments of the given channel or direct messages, grouped by message id, in upload order. */
function attachmentsFor(
	db: DB,
	column: 'message_id' | 'direct_message_id',
	ids: number[]
): Map<number, Attachment[]> {
	const byMessage = new Map<number, Attachment[]>();
	if (ids.length === 0) return byMessage;
	const rows = db
		.prepare(
			`SELECT id, ${column} AS owner_id, original_name, mime_type, size FROM attachments
			 WHERE ${column} IN (SELECT value FROM json_each(?)) ORDER BY id`
		)
		.all(JSON.stringify(ids)) as {
		id: number;
		owner_id: number;
		original_name: string;
		mime_type: string;
		size: number;
	}[];
	for (const r of rows) {
		const list = byMessage.get(r.owner_id) ?? [];
		list.push({
			id: r.id,
			name: r.original_name,
			size: r.size,
			isImage: isInlineImage(r.mime_type),
			isAudio: isInlineAudio(r.mime_type),
			isPdf: isViewablePdf(r.mime_type)
		});
		byMessage.set(r.owner_id, list);
	}
	return byMessage;
}

function checkFileCount(files: StoredUpload[]): void {
	if (files.length > MAX_ATTACHMENTS_PER_MESSAGE) {
		throw new ChatError(400, `A message can have at most ${MAX_ATTACHMENTS_PER_MESSAGE} files.`);
	}
}

/** Record saved uploads as attachments of a channel message or a direct message. */
function insertAttachments(
	db: DB,
	column: 'message_id' | 'direct_message_id',
	ownerId: number,
	files: StoredUpload[]
): void {
	const attach = db.prepare(
		`INSERT INTO attachments (${column}, stored_name, original_name, mime_type, size) VALUES (?, ?, ?, ?, ?)`
	);
	for (const f of files) attach.run(ownerId, f.storedName, f.originalName, f.mimeType, f.size);
}

/**
 * Post a message, optionally with files already stored by `receiveUpload`. Text may be
 * empty when files are attached. Files are refused (403) if the channel has uploads off.
 */
export function postMessage(
	db: DB,
	userId: number,
	groupId: number,
	channelId: number,
	body: string,
	files: StoredUpload[] = []
): number {
	const channel = getChannelForMember(db, groupId, channelId, userId);
	if (files.length > 0 && !channel.uploadsEnabled) {
		throw new ChatError(403, `File uploads are turned off in #${channel.name}.`);
	}
	checkFileCount(files);
	const text = validateMessageBody(body, files.length > 0);
	const now = Date.now();
	return transaction(db, () => {
		const messageId = Number(
			db.prepare('INSERT INTO messages (channel_id, user_id, body, created_at, expires_at) VALUES (?, ?, ?, ?, ?)').run(
				channelId,
				userId,
				text,
				now,
				expiryFor(now, channel.disappearAfter)
			).lastInsertRowid
		);
		insertAttachments(db, 'message_id', messageId, files);
		recordMentions(db, messageId, groupId, userId, text);
		return messageId;
	});
}

/**
 * An attachment's file details, for serving it. Channel files go only to members of the
 * group they were posted in; DM files only to the two people in that conversation.
 * Everyone else gets the same 404 as for a file that doesn't exist.
 */
export function getAttachmentForUser(
	db: DB,
	attachmentId: number,
	userId: number
): { storedName: string; originalName: string; mimeType: string; size: number } {
	const row = db
		.prepare(
			`SELECT a.stored_name, a.original_name, a.mime_type, a.size
			 FROM attachments a
			 LEFT JOIN messages m ON m.id = a.message_id
			 LEFT JOIN channels c ON c.id = m.channel_id
			 LEFT JOIN direct_messages dm ON dm.id = a.direct_message_id
			 WHERE a.id = ?
			   AND (m.id IS NULL OR ${notExpired('m')}) AND (dm.id IS NULL OR ${notExpired('dm')})
			   AND (
			     EXISTS (SELECT 1 FROM group_members gm WHERE gm.group_id = c.group_id AND gm.user_id = ?)
			     OR ? IN (dm.sender_id, dm.recipient_id)
			   )`
		)
		.get(attachmentId, userId, userId) as
		| { stored_name: string; original_name: string; mime_type: string; size: number }
		| undefined;
	if (!row) throw new ChatError(404, 'File not found.');
	return { storedName: row.stored_name, originalName: row.original_name, mimeType: row.mime_type, size: row.size };
}

// ---- direct messages ------------------------------------------------------

/** Resolve the @handle someone typed to start a DM with. */
export function findDmRecipient(db: DB, selfId: number, handle: string): PublicUser {
	const normalized = normalizeHandle(handle);
	if (!normalized) throw new ChatError(400, 'Enter a handle, like @ada_l.');
	const user = findPublicUserByHandle(db, normalized);
	if (!user) throw new ChatError(404, `No user called @${normalized}.`);
	if (user.id === selfId) throw new ChatError(400, "You can't message yourself.");
	return user;
}

function requireOtherUser(db: DB, selfId: number, otherId: number): PublicUser {
	if (selfId === otherId) throw new ChatError(400, "You can't message yourself.");
	const other = findPublicUserById(db, otherId);
	if (!other) throw new ChatError(404, 'User not found.');
	return other;
}

/**
 * Seconds after which new messages between these two disappear (either may set it; see
 * server/disappearing.ts), or null if they're kept. The pair is stored lowest id first.
 */
export function dmDisappearAfter(db: DB, a: number, b: number): number | null {
	const row = db
		.prepare('SELECT disappear_after FROM dm_settings WHERE user_low = ? AND user_high = ?')
		.get(Math.min(a, b), Math.max(a, b)) as { disappear_after: number | null } | undefined;
	return row?.disappear_after ?? null;
}

/** Send a DM, optionally with files already stored by `receiveUpload`. */
export function sendDirectMessage(
	db: DB,
	senderId: number,
	recipientId: number,
	body: string,
	files: StoredUpload[] = []
): number {
	requireOtherUser(db, senderId, recipientId);
	// Their old conversation stays readable, but a deleted account can't receive anything new.
	if (db.prepare('SELECT 1 FROM users WHERE id = ? AND deleted_at IS NOT NULL').get(recipientId)) {
		throw new ChatError(410, 'This account has been deleted, so it can’t receive messages.');
	}
	checkFileCount(files);
	const text = validateMessageBody(body, files.length > 0);
	const now = Date.now();
	return transaction(db, () => {
		const id = Number(
			db.prepare(
				'INSERT INTO direct_messages (sender_id, recipient_id, body, created_at, expires_at) VALUES (?, ?, ?, ?, ?)'
			).run(senderId, recipientId, text, now, expiryFor(now, dmDisappearAfter(db, senderId, recipientId)))
				.lastInsertRowid
		);
		insertAttachments(db, 'direct_message_id', id, files);
		return id;
	});
}

/** Everyone the user has exchanged DMs with, most recent first, with the latest message. */
export function listConversations(db: DB, userId: number): Conversation[] {
	const rows = db
		.prepare(
			`SELECT u.id, u.handle, u.display_name, u.avatar_name, last.created_at AS last_at, last.sender_id, last.body,
			        (SELECT COUNT(*) FROM attachments a WHERE a.direct_message_id = last.id) AS files,
			        g.name AS invite_group
			 FROM (
				SELECT CASE WHEN sender_id = ? THEN recipient_id ELSE sender_id END AS other_id, MAX(id) AS last_id
				FROM direct_messages d WHERE (sender_id = ? OR recipient_id = ?) AND ${notExpired('d')}
				GROUP BY other_id
			 ) c
			 JOIN direct_messages last ON last.id = c.last_id
			 JOIN users u ON u.id = c.other_id
			 LEFT JOIN invites i ON i.id = last.invite_id
			 LEFT JOIN groups g ON g.id = i.group_id
			 ORDER BY c.last_id DESC`
		)
		.all(userId, userId, userId) as unknown as {
		id: number;
		handle: string;
		display_name: string;
		avatar_name: string | null;
		last_at: number;
		sender_id: number;
		body: string;
		files: number;
		invite_group: string | null;
	}[];
	return rows.map((r) => {
		const fromMe = r.sender_id === userId;
		// An invite's stored text is worded for its recipient; describe it from the reader's side.
		const invite = r.invite_group !== null;
		return {
			user: { id: r.id, handle: r.handle, displayName: r.display_name, avatar: r.avatar_name },
			lastMessageAt: r.last_at,
			lastMessage: {
				fromMe,
				invite,
				preview: invite ? invitePreview(fromMe, r.invite_group!) : previewText(r.body, r.files)
			}
		};
	});
}

export function listDirectMessages(
	db: DB,
	userId: number,
	otherId: number,
	limit = 100
): { other: PublicUser; messages: DirectMessage[]; disappearAfter: number | null } {
	const other = requireOtherUser(db, userId, otherId);
	const rows = db
		.prepare(
			`SELECT * FROM (
				SELECT ${DM_COLUMNS} ${DM_FROM}
				WHERE ((dm.sender_id = ? AND dm.recipient_id = ?) OR (dm.sender_id = ? AND dm.recipient_id = ?))
				  AND ${notExpired('dm')}
				ORDER BY dm.id DESC LIMIT ?
			) ORDER BY id ASC`
		)
		.all(userId, otherId, otherId, userId, limit) as unknown as DirectMessageRow[];
	return { other, messages: toDirectMessages(db, rows), disappearAfter: dmDisappearAfter(db, userId, otherId) };
}

const DM_COLUMNS = `dm.id, dm.sender_id, dm.recipient_id, dm.body, dm.created_at, dm.expires_at,
	i.id AS invite_id, i.group_id, i.status, g.name AS group_name`;
const DM_FROM = `FROM direct_messages dm
	LEFT JOIN invites i ON i.id = dm.invite_id
	LEFT JOIN groups g ON g.id = i.group_id`;

interface DirectMessageRow {
	id: number;
	sender_id: number;
	recipient_id: number;
	body: string;
	created_at: number;
	expires_at: number | null;
	invite_id: number | null;
	group_id: number | null;
	status: InviteStatus | null;
	group_name: string | null;
}

function toDirectMessages(db: DB, rows: DirectMessageRow[]): DirectMessage[] {
	const attachments = attachmentsFor(
		db,
		'direct_message_id',
		rows.map((r) => r.id)
	);
	return rows.map((r) => ({
		id: r.id,
		senderId: r.sender_id,
		body: r.body,
		createdAt: r.created_at,
		invite:
			r.invite_id !== null && r.group_id !== null
				? { id: r.invite_id, groupId: r.group_id, groupName: r.group_name!, status: r.status! }
				: null,
		attachments: attachments.get(r.id) ?? [],
		expiresAt: r.expires_at
	}));
}

/**
 * One direct message and its two participants, for pushing it to them as it arrives. No
 * permission check: callers pass the id of a message they have just sent.
 */
export function getDirectMessage(
	db: DB,
	id: number
): { senderId: number; recipientId: number; message: DirectMessage } {
	const row = db.prepare(`SELECT ${DM_COLUMNS} ${DM_FROM} WHERE dm.id = ?`).get(id) as
		| DirectMessageRow
		| undefined;
	if (!row) throw new ChatError(404, 'Message not found.');
	return { senderId: row.sender_id, recipientId: row.recipient_id, message: toDirectMessages(db, [row])[0] };
}

// ---- invites --------------------------------------------------------------

/**
 * Invite a user (by handle) to a group. Any member may invite. The invite is delivered
 * as a direct message from the inviter that the invitee can accept or decline.
 */
export function inviteToGroup(
	db: DB,
	inviterId: number,
	groupId: number,
	inviteeHandle: string
): { inviteId: number; directMessageId: number; invitee: PublicUser } {
	const group = getGroupForMember(db, groupId, inviterId);
	const invitee = findPublicUserByHandle(db, inviteeHandle);
	if (!invitee) throw new ChatError(404, `No user called @${inviteeHandle.replace(/^@/, '')}.`);
	if (invitee.id === inviterId) throw new ChatError(400, "You're already in this group.");
	if (isMember(db, groupId, invitee.id)) {
		throw new ChatError(409, `${invitee.displayName} is already a member.`);
	}
	const pending = db
		.prepare("SELECT 1 FROM invites WHERE group_id = ? AND invitee_id = ? AND status = 'pending'")
		.get(groupId, invitee.id);
	if (pending) throw new ChatError(409, `${invitee.displayName} already has a pending invite.`);

	return transaction(db, () => {
		const inviteId = Number(
			db.prepare('INSERT INTO invites (group_id, inviter_id, invitee_id) VALUES (?, ?, ?)').run(
				groupId,
				inviterId,
				invitee.id
			).lastInsertRowid
		);
		const directMessageId = Number(
			db
				.prepare('INSERT INTO direct_messages (sender_id, recipient_id, body, invite_id) VALUES (?, ?, ?, ?)')
				.run(inviterId, invitee.id, `Invited you to join ${group.name}`, inviteId).lastInsertRowid
		);
		return { inviteId, directMessageId, invitee };
	});
}

/** Accept or decline a pending invite. Only the invitee may respond. Returns the group id. */
export function respondToInvite(db: DB, userId: number, inviteId: number, accept: boolean): number {
	const invite = db
		.prepare('SELECT group_id, invitee_id, status FROM invites WHERE id = ?')
		.get(inviteId) as { group_id: number; invitee_id: number; status: InviteStatus } | undefined;
	if (!invite || invite.invitee_id !== userId) throw new ChatError(404, 'Invite not found.');
	if (invite.status !== 'pending') throw new ChatError(409, `Invite was already ${invite.status}.`);

	transaction(db, () => {
		db.prepare('UPDATE invites SET status = ? WHERE id = ?').run(
			accept ? 'accepted' : 'declined',
			inviteId
		);
		if (accept) {
			db.prepare(
				"INSERT OR IGNORE INTO group_members (group_id, user_id, role) VALUES (?, ?, 'member')"
			).run(invite.group_id, userId);
		}
	});
	return invite.group_id;
}

export function countPendingInvites(db: DB, userId: number): number {
	const row = db
		.prepare("SELECT COUNT(*) AS n FROM invites WHERE invitee_id = ? AND status = 'pending'")
		.get(userId) as { n: number };
	return row.n;
}
