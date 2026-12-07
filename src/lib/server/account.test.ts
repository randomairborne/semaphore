import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { deleteAccount, exportAccount, isDeleted } from './account';
import { TEST_PASSWORD, makeUser, testDb } from './test-utils';
import { authenticate, createSession, findPublicUserByHandle, registerUser, validateSession } from './auth';
import { setAvatar } from './avatars';
import {
	createGroup,
	findDmRecipient,
	getGroupForMember,
	inviteToGroup,
	listChannels,
	listDirectMessages,
	listMembers,
	listMessages,
	memberIds,
	postMessage,
	requireOwner,
	respondToInvite,
	sendDirectMessage
} from './chat';
import { createInviteLink, listInviteLinks } from './invite-links';
import { mentionNoticesForMessage } from './mentions';
import { DELETED_DISPLAY_NAME, deletedHandle, isDeletedHandle } from '../handle';

const file = (n: number, over: object = {}) => ({
	storedName: n.toString(16).padStart(32, '0'),
	originalName: `f${n}.png`,
	mimeType: 'image/png',
	size: 10,
	...over
});

/** ada owns "Crew" (with bob in it) and "Solo" (just her); carol is in neither. */
function setup() {
	const db = testDb();
	const ada = makeUser(db, 'ada');
	const bob = makeUser(db, 'bob');
	const carol = makeUser(db, 'carol');
	const crew = createGroup(db, ada.id, 'Crew');
	respondToInvite(db, bob.id, inviteToGroup(db, ada.id, crew.id, 'bob').inviteId, true);
	const solo = createGroup(db, ada.id, 'Solo');
	const [crewGeneral] = listChannels(db, crew.id, ada.id);
	const [soloGeneral] = listChannels(db, solo.id, ada.id);
	return { db, ada, bob, carol, crew, solo, crewGeneral, soloGeneral };
}

describe('deleteAccount', () => {
	it('scrubs everything that identifies them, and logs them out everywhere', async () => {
		const { db, ada } = setup();
		const token = createSession(db, ada.id);
		setAvatar(db, ada.id, file(1));
		expect(deleteAccount(db, ada.id, 1234)).toContain(file(1).storedName); // the picture, to delete
		const row = db.prepare('SELECT email, handle, display_name, password_hash, avatar_name, deleted_at FROM users WHERE id = ?').get(ada.id);
		expect(row).toEqual({
			email: `deleted-${ada.id}@deleted.invalid`,
			handle: deletedHandle(ada.id),
			display_name: DELETED_DISPLAY_NAME,
			password_hash: '!',
			avatar_name: null,
			deleted_at: 1234
		});
		expect(isDeleted(db, ada.id)).toBe(true);
		expect(validateSession(db, token)).toBeNull();
		expect(await authenticate(db, 'ada@example.com', TEST_PASSWORD)).toBeNull();
	});

	it('frees their email and handle for a new account', async () => {
		const { db, ada } = setup();
		deleteAccount(db, ada.id);
		const again = await registerUser(db, { email: 'ada@example.com', handle: 'ada', displayName: 'Ada again', password: 'long-enough' });
		expect(again.id).not.toBe(ada.id);
	});

	it('keeps their messages, shown as "Deleted user"', () => {
		const { db, ada, bob, crew, crewGeneral } = setup();
		postMessage(db, ada.id, crew.id, crewGeneral.id, 'still here');
		deleteAccount(db, ada.id);
		const [msg] = listMessages(db, crew.id, crewGeneral.id, bob.id);
		expect(msg).toMatchObject({ body: 'still here', author: { id: ada.id, displayName: DELETED_DISPLAY_NAME, avatar: null } });
	});

	it('keeps their DM threads readable by the other person, who can no longer write to them', () => {
		const { db, ada, bob } = setup();
		sendDirectMessage(db, ada.id, bob.id, 'bye for now');
		deleteAccount(db, ada.id);
		const thread = listDirectMessages(db, bob.id, ada.id);
		expect(thread.other).toMatchObject({ displayName: DELETED_DISPLAY_NAME });
		expect(isDeletedHandle(thread.other.handle)).toBe(true);
		expect(thread.messages.map((m) => m.body)).toContain('bye for now');
		expect(() => sendDirectMessage(db, bob.id, ada.id, 'hello?')).toThrow(expect.objectContaining({ status: 410 }));
	});

	it("can't be found, messaged or invited by any handle", () => {
		const { db, ada, bob } = setup();
		deleteAccount(db, ada.id);
		expect(findPublicUserByHandle(db, 'ada')).toBeNull();
		expect(findPublicUserByHandle(db, deletedHandle(ada.id))).toBeNull();
		expect(() => findDmRecipient(db, bob.id, deletedHandle(ada.id))).toThrow(expect.objectContaining({ status: 404 }));
		const bobs = createGroup(db, bob.id, 'Bobs');
		expect(() => inviteToGroup(db, bob.id, bobs.id, deletedHandle(ada.id))).toThrow(expect.objectContaining({ status: 404 }));
	});

	it('leaves every group; groups they created carry on with no owner', () => {
		const { db, ada, bob, crew } = setup();
		deleteAccount(db, ada.id);
		expect(memberIds(db, crew.id)).toEqual([bob.id]);
		expect(listMembers(db, crew.id, bob.id).map((m) => m.role)).toEqual(['member']);
		expect(getGroupForMember(db, crew.id, bob.id).name).toBe('Crew'); // still there for bob
		expect(() => requireOwner(db, crew.id, bob.id)).toThrow(expect.objectContaining({ status: 403 }));
	});

	it('deletes a group nobody is left in, returning its files to remove', () => {
		const { db, ada, solo, soloGeneral } = setup();
		postMessage(db, ada.id, solo.id, soloGeneral.id, '', [file(5)]);
		const removed = deleteAccount(db, ada.id);
		expect(removed).toContain(file(5).storedName);
		expect(db.prepare('SELECT COUNT(*) AS n FROM groups WHERE id = ?').get(solo.id)).toEqual({ n: 0 });
	});

	it('declines pending invites to them, revokes their invite links, and drops mentions of them', () => {
		const { db, ada, bob, carol, crew, crewGeneral } = setup();
		const carolsGroup = createGroup(db, carol.id, 'Carol Co');
		inviteToGroup(db, carol.id, carolsGroup.id, 'bob');
		createInviteLink(db, bob.id, crew.id);
		const mentionsAda = postMessage(db, bob.id, crew.id, crewGeneral.id, 'hey @ada');
		deleteAccount(db, bob.id);
		expect(db.prepare("SELECT status FROM invites WHERE invitee_id = ? AND group_id = ?").get(bob.id, carolsGroup.id)).toEqual({ status: 'declined' });
		expect(listInviteLinks(db, ada.id, crew.id)).toEqual([]);
		expect(mentionNoticesForMessage(db, mentionsAda).map((n) => n.userId)).toEqual([ada.id]); // ada's mention is kept
		deleteAccount(db, ada.id);
		expect(mentionNoticesForMessage(db, mentionsAda)).toEqual([]);
	});

	it('refuses to delete an account twice, or one that never existed', () => {
		const { db, ada } = setup();
		deleteAccount(db, ada.id);
		expect(() => deleteAccount(db, ada.id)).toThrow(expect.objectContaining({ status: 404 }));
		expect(() => deleteAccount(db, 9999)).toThrow(expect.objectContaining({ status: 404 }));
	});
});

describe('exportAccount', () => {
	function withActivity() {
		const s = setup();
		const { db, ada, bob, carol, crew, crewGeneral } = s;
		postMessage(db, ada.id, crew.id, crewGeneral.id, 'hello crew', [file(9, { originalName: 'plan.pdf', mimeType: 'application/octet-stream' })]);
		postMessage(db, bob.id, crew.id, crewGeneral.id, 'hi @ada');
		sendDirectMessage(db, ada.id, bob.id, 'psst');
		sendDirectMessage(db, bob.id, ada.id, 'yes?');
		const carols = createGroup(db, carol.id, 'Carol Co');
		inviteToGroup(db, carol.id, carols.id, 'ada');
		createInviteLink(db, ada.id, crew.id);
		createSession(db, ada.id);
		return s;
	}

	it('includes their account, groups, messages, DMs, invites, links, mentions and sessions', () => {
		const { db, ada, bob } = withActivity();
		const data = exportAccount(db, ada.id, '/nowhere', Date.UTC(2026, 0, 2));
		expect(data).toMatchObject({ format: 'semaphore-account-export', version: 1, exportedAt: '2026-01-02T00:00:00.000Z' });
		expect(data.account).toMatchObject({ id: ada.id, email: 'ada@example.com', handle: 'ada', profilePicture: null });
		expect(data.groups.map((g) => [g.name, g.role])).toEqual([
			['Crew', 'owner'],
			['Solo', 'owner']
		]);
		expect(data.channelMessages).toMatchObject([
			{ group: 'Crew', channel: 'general', body: 'hello crew', attachments: [{ name: 'plan.pdf', url: expect.stringMatching(/^\/files\/\d+$/) }] }
		]);
		const dms = data.directMessages.filter((m) => !m.inviteToGroup).map((m) => [m.direction, m.with.handle, m.body]);
		expect(dms).toEqual([
			['sent', 'bob', 'psst'],
			['received', 'bob', 'yes?']
		]);
		expect(data.invites.sent).toMatchObject([{ group: 'Crew', person: { handle: 'bob' }, status: 'accepted' }]);
		expect(data.invites.received).toMatchObject([{ group: 'Carol Co', person: { handle: 'carol' }, status: 'pending' }]);
		expect(data.inviteLinks).toMatchObject([{ group: 'Crew', revokedAt: null }]);
		expect(data.mentions).toMatchObject([{ group: 'Crew', channel: 'general', by: { id: bob.id, handle: 'bob' } }]);
		expect(data.sessions).toHaveLength(1);
	});

	it("never includes anyone else's email, a password hash or a session token", () => {
		const { db, ada } = withActivity();
		const token = createSession(db, ada.id);
		const json = JSON.stringify(exportAccount(db, ada.id, '/nowhere'));
		expect(json).toContain('ada@example.com'); // their own, yes
		expect(json).not.toMatch(/bob@example\.com|carol@example\.com/);
		expect(json).not.toMatch(/argon2|password/i);
		expect(json).not.toContain(token);
	});

	it('embeds their profile picture', () => {
		const { db, ada } = setup();
		const dir = mkdtempSync(join(tmpdir(), 'export-'));
		try {
			writeFileSync(join(dir, file(3).storedName), Buffer.from([1, 2, 3]));
			setAvatar(db, ada.id, file(3, { mimeType: 'image/webp' }));
			expect(exportAccount(db, ada.id, dir).account.profilePicture).toEqual({ type: 'image/webp', base64: 'AQID' });
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it('is not available for a deleted account', () => {
		const { db, ada } = setup();
		deleteAccount(db, ada.id);
		expect(() => exportAccount(db, ada.id, '/nowhere')).toThrow(expect.objectContaining({ status: 404 }));
	});
});
