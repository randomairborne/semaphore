import { describe, expect, it } from 'vitest';
import {
	CONVERSATION_PREVIEW_LENGTH,
	MAX_MESSAGE_LENGTH,
	channelIdsByGroup,
	previewText,
	countPendingInvites,
	createChannel,
	createGroup,
	deleteChannel,
	deleteGroup,
	findDmRecipient,
	getChannelForMember,
	getChannelMessage,
	getDirectMessage,
	getGroupForMember,
	inviteToGroup,
	isMember,
	leaveGroup,
	listChannels,
	listConversations,
	listDirectMessages,
	listGroupsForUser,
	listMembers,
	listMessages,
	memberIds,
	normalizeChannelName,
	postMessage,
	removeMember,
	requireOwner,
	respondToInvite,
	sendDirectMessage,
	validateGroupName,
	validateMessageBody
} from './chat';
import { ChatError } from './types';
import { makeUser, testDb } from './test-utils';

const status = (n: number) => expect.objectContaining({ status: n });

function setup() {
	const db = testDb();
	const alice = makeUser(db, 'alice');
	const bob = makeUser(db, 'bob');
	const carol = makeUser(db, 'carol');
	const group = createGroup(db, alice.id, 'Book Club');
	const [general] = listChannels(db, group.id, alice.id);
	return { db, alice, bob, carol, group, general };
}

describe('validation', () => {
	it('trims group names and enforces length', () => {
		expect(validateGroupName('  Team  ')).toBe('Team');
		expect(() => validateGroupName('')).toThrow(ChatError);
		expect(() => validateGroupName('x'.repeat(51))).toThrow(ChatError);
	});
	it('slugifies channel names', () => {
		expect(normalizeChannelName('  Off Topic! ')).toBe('off-topic');
		expect(normalizeChannelName('dev_ops-2')).toBe('dev_ops-2');
		expect(() => normalizeChannelName('!!!')).toThrow(ChatError);
		expect(() => normalizeChannelName('a'.repeat(33))).toThrow(ChatError);
	});
	it('trims message bodies and enforces limits', () => {
		expect(validateMessageBody('  hi  ')).toBe('hi');
		expect(() => validateMessageBody('   ')).toThrow(ChatError);
		expect(() => validateMessageBody('x'.repeat(MAX_MESSAGE_LENGTH + 1))).toThrow(ChatError);
	});
});

describe('groups', () => {
	it('makes the creator the owner and adds a #general channel', () => {
		const { db, alice, group, general } = setup();
		expect(group).toMatchObject({ name: 'Book Club', ownerId: alice.id });
		expect(general.name).toBe('general');
		expect(listMembers(db, group.id, alice.id)).toEqual([
			expect.objectContaining({ id: alice.id, role: 'owner' })
		]);
	});
	it('lists only the groups a user belongs to, sorted by name', () => {
		const { db, alice, bob, group } = setup();
		const other = createGroup(db, bob.id, 'Archery');
		expect(listGroupsForUser(db, alice.id).map((g) => g.id)).toEqual([group.id]);
		expect(listGroupsForUser(db, bob.id).map((g) => g.id)).toEqual([other.id]);
		createGroup(db, alice.id, 'aardvarks');
		expect(listGroupsForUser(db, alice.id).map((g) => g.name)).toEqual(['aardvarks', 'Book Club']);
	});
	it('hides groups from non-members with 404', () => {
		const { db, bob, group } = setup();
		expect(() => getGroupForMember(db, group.id, bob.id)).toThrow(status(404));
		expect(() => listChannels(db, group.id, bob.id)).toThrow(status(404));
		expect(() => listMembers(db, group.id, bob.id)).toThrow(status(404));
	});
	it('rejects invalid names without creating anything', () => {
		const { db, bob } = setup();
		expect(() => createGroup(db, bob.id, '  ')).toThrow(status(400));
		expect(listGroupsForUser(db, bob.id)).toEqual([]);
	});
});

/** setup() plus bob as a regular (non-owner) member. */
function setupWithMember() {
	const ctx = setup();
	const { inviteId } = inviteToGroup(ctx.db, ctx.alice.id, ctx.group.id, 'bob');
	respondToInvite(ctx.db, ctx.bob.id, inviteId, true);
	return ctx;
}

describe('requireOwner', () => {
	it('returns the group for its owner', () => {
		const { db, alice, group } = setup();
		expect(requireOwner(db, group.id, alice.id).id).toBe(group.id);
	});
	it('403s for members and 404s for non-members', () => {
		const { db, bob, carol, group } = setupWithMember();
		expect(() => requireOwner(db, group.id, bob.id)).toThrow(status(403));
		expect(() => requireOwner(db, group.id, carol.id)).toThrow(status(404));
	});
});

describe('channels', () => {
	it('lets the owner create uniquely-named channels', () => {
		const { db, alice, group } = setup();
		const ch = createChannel(db, alice.id, group.id, 'Random Stuff');
		expect(ch.name).toBe('random-stuff');
		expect(listChannels(db, group.id, alice.id).map((c) => c.name)).toEqual(['general', 'random-stuff']);
		expect(() => createChannel(db, alice.id, group.id, 'random stuff')).toThrow(status(409));
	});
	it('forbids regular members (403) and non-members (404) from creating channels', () => {
		const { db, bob, carol, group } = setupWithMember();
		expect(() => createChannel(db, bob.id, group.id, 'sneaky')).toThrow(status(403));
		expect(() => createChannel(db, carol.id, group.id, 'sneaky')).toThrow(status(404));
	});
	it('allows the same channel name in different groups', () => {
		const { db, alice, bob } = setup();
		const g2 = createGroup(db, bob.id, 'Other');
		expect(() => createChannel(db, bob.id, g2.id, 'general')).toThrow(status(409));
		expect(createChannel(db, alice.id, createGroup(db, alice.id, 'Third').id, 'random').name).toBe('random');
	});
	it('404s when the channel belongs to a different group', () => {
		const { db, alice, general } = setup();
		const g2 = createGroup(db, alice.id, 'Other');
		expect(() => getChannelForMember(db, g2.id, general.id, alice.id)).toThrow(status(404));
	});
});

describe('deleteChannel', () => {
	it('lets the owner delete a channel along with its messages', () => {
		const { db, alice, group } = setup();
		const ch = createChannel(db, alice.id, group.id, 'temp');
		postMessage(db, alice.id, group.id, ch.id, 'bye');
		deleteChannel(db, alice.id, group.id, ch.id);
		expect(listChannels(db, group.id, alice.id).map((c) => c.name)).toEqual(['general']);
		expect(db.prepare('SELECT COUNT(*) AS n FROM messages').get()).toEqual({ n: 0 });
	});
	it('refuses to delete the last channel', () => {
		const { db, alice, group, general } = setup();
		expect(() => deleteChannel(db, alice.id, group.id, general.id)).toThrow(status(400));
	});
	it('forbids members (403) and non-members (404)', () => {
		const { db, alice, bob, carol, group } = setupWithMember();
		const ch = createChannel(db, alice.id, group.id, 'temp');
		expect(() => deleteChannel(db, bob.id, group.id, ch.id)).toThrow(status(403));
		expect(() => deleteChannel(db, carol.id, group.id, ch.id)).toThrow(status(404));
		expect(listChannels(db, group.id, alice.id)).toHaveLength(2);
	});
	it('404s for a channel from another group', () => {
		const { db, alice, group } = setup();
		const g2 = createGroup(db, alice.id, 'Other');
		createChannel(db, alice.id, group.id, 'extra');
		const [otherGeneral] = listChannels(db, g2.id, alice.id);
		expect(() => deleteChannel(db, alice.id, group.id, otherGeneral.id)).toThrow(status(404));
	});
});

describe('deleteGroup', () => {
	it('removes the group, its channels, messages, memberships and invites', () => {
		const { db, alice, bob, carol, group, general } = setupWithMember();
		postMessage(db, bob.id, group.id, general.id, 'hello');
		inviteToGroup(db, alice.id, group.id, 'carol');

		deleteGroup(db, alice.id, group.id);

		expect(listGroupsForUser(db, alice.id)).toEqual([]);
		expect(listGroupsForUser(db, bob.id)).toEqual([]);
		for (const table of ['groups', 'group_members', 'channels', 'messages', 'invites']) {
			expect(db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()).toEqual({ n: 0 });
		}
		expect(countPendingInvites(db, carol.id)).toBe(0);
	});
	it('keeps invite DMs as plain messages', () => {
		const { db, alice, carol, group } = setup();
		inviteToGroup(db, alice.id, group.id, 'carol');
		deleteGroup(db, alice.id, group.id);
		const [dm] = listDirectMessages(db, carol.id, alice.id).messages;
		expect(dm.invite).toBeNull();
		expect(dm.body).toBe('Invited you to join Book Club');
	});
	it('forbids members (403) and non-members (404)', () => {
		const { db, alice, bob, carol, group } = setupWithMember();
		expect(() => deleteGroup(db, bob.id, group.id)).toThrow(status(403));
		expect(() => deleteGroup(db, carol.id, group.id)).toThrow(status(404));
		expect(listGroupsForUser(db, alice.id)).toHaveLength(1);
	});
});

describe('messages', () => {
	it('posts and lists messages chronologically with authors', () => {
		const { db, alice, group, general } = setup();
		postMessage(db, alice.id, group.id, general.id, 'first');
		postMessage(db, alice.id, group.id, general.id, ' second ');
		const msgs = listMessages(db, group.id, general.id, alice.id);
		expect(msgs.map((m) => m.body)).toEqual(['first', 'second']);
		expect(msgs[0].author).toEqual({ id: alice.id, displayName: 'alice', avatar: null });
	});
	it('returns only the most recent `limit` messages', () => {
		const { db, alice, group, general } = setup();
		for (let i = 1; i <= 5; i++) postMessage(db, alice.id, group.id, general.id, `m${i}`);
		expect(listMessages(db, group.id, general.id, alice.id, 2).map((m) => m.body)).toEqual(['m4', 'm5']);
	});
	it('forbids non-members from reading or posting', () => {
		const { db, bob, group, general } = setup();
		expect(() => postMessage(db, bob.id, group.id, general.id, 'hi')).toThrow(status(404));
		expect(() => listMessages(db, group.id, general.id, bob.id)).toThrow(status(404));
	});
	it('rejects empty messages', () => {
		const { db, alice, group, general } = setup();
		expect(() => postMessage(db, alice.id, group.id, general.id, '  ')).toThrow(status(400));
	});
});

describe('direct messages', () => {
	it('shows a conversation to both participants only', () => {
		const { db, alice, bob, carol } = setup();
		sendDirectMessage(db, alice.id, bob.id, 'hey bob');
		sendDirectMessage(db, bob.id, alice.id, 'hey alice');
		sendDirectMessage(db, carol.id, alice.id, 'unrelated');

		const fromAlice = listDirectMessages(db, alice.id, bob.id);
		expect(fromAlice.other.id).toBe(bob.id);
		expect(fromAlice.messages.map((m) => [m.senderId, m.body])).toEqual([
			[alice.id, 'hey bob'],
			[bob.id, 'hey alice']
		]);
		expect(listDirectMessages(db, bob.id, alice.id).messages).toHaveLength(2);
		expect(listDirectMessages(db, bob.id, carol.id).messages).toEqual([]);
	});
	it('lists conversations most-recent first', () => {
		const { db, alice, bob, carol } = setup();
		sendDirectMessage(db, alice.id, bob.id, '1');
		sendDirectMessage(db, carol.id, alice.id, '2');
		expect(listConversations(db, alice.id).map((c) => c.user.id)).toEqual([carol.id, bob.id]);
		sendDirectMessage(db, alice.id, bob.id, '3');
		expect(listConversations(db, alice.id).map((c) => c.user.id)).toEqual([bob.id, carol.id]);
		expect(listConversations(db, bob.id).map((c) => c.user.id)).toEqual([alice.id]);
	});
	it('previews each conversation’s latest message, and who sent it', () => {
		const { db, alice, bob, carol } = setup();
		sendDirectMessage(db, alice.id, bob.id, 'old');
		sendDirectMessage(db, bob.id, alice.id, 'see you\nthen');
		sendDirectMessage(db, alice.id, carol.id, 'hi carol');
		const [carolConvo, bobConvo] = listConversations(db, alice.id);
		expect(bobConvo.lastMessage).toEqual({ fromMe: false, invite: false, preview: 'see you then' });
		expect(carolConvo.lastMessage).toEqual({ fromMe: true, invite: false, preview: 'hi carol' });
		expect(listConversations(db, bob.id)[0].lastMessage).toEqual({ fromMe: true, invite: false, preview: 'see you then' });
		expect(JSON.stringify(listConversations(db, alice.id))).not.toMatch(/@example\.com|"email"/);
	});
	it('words an invite from the reader’s side: the invitee is invited, the inviter invited them', () => {
		const { db, alice, bob, group } = setup();
		inviteToGroup(db, alice.id, group.id, 'bob');
		expect(listConversations(db, bob.id)[0].lastMessage).toEqual({
			fromMe: false,
			invite: true,
			preview: 'Invited you to join Book Club'
		});
		expect(listConversations(db, alice.id)[0].lastMessage).toEqual({
			fromMe: true,
			invite: true,
			preview: 'You invited them to join Book Club'
		});
	});
	it('previews a message that is only files', () => {
		const { db, alice, carol } = setup();
		const file = (n: number) => ({ storedName: `${'a'.repeat(31)}${n}`, originalName: `f${n}.txt`, mimeType: 'text/plain', size: 1 });
		sendDirectMessage(db, carol.id, alice.id, '', [file(1), file(2)]);
		expect(listConversations(db, alice.id)[0].lastMessage).toEqual({ fromMe: false, invite: false, preview: 'Sent 2 files' });
	});
	it('rejects messaging yourself or unknown users', () => {
		const { db, alice } = setup();
		expect(() => sendDirectMessage(db, alice.id, alice.id, 'hi')).toThrow(status(400));
		expect(() => sendDirectMessage(db, alice.id, 999, 'hi')).toThrow(status(404));
		expect(() => listDirectMessages(db, alice.id, 999)).toThrow(status(404));
	});
});

describe('leaveGroup', () => {
	it('lets a member leave, revoking the invite links they made for it', () => {
		const { db, alice, bob, group } = setup();
		respondToInvite(db, bob.id, inviteToGroup(db, alice.id, group.id, 'bob').inviteId, true);
		db.prepare("INSERT INTO invite_links (token, group_id, created_by) VALUES ('bobs-link-token-1234', ?, ?)").run(group.id, bob.id);
		expect(leaveGroup(db, bob.id, group.id, 99)).toEqual([]);
		expect(isMember(db, group.id, bob.id)).toBe(false);
		expect(db.prepare('SELECT revoked_at FROM invite_links WHERE created_by = ?').get(bob.id)).toEqual({ revoked_at: 99 });
		expect(memberIds(db, group.id)).toEqual([alice.id]);
	});
	it("won't let the creator leave (they can delete it instead)", () => {
		const { db, alice, group } = setup();
		expect(() => leaveGroup(db, alice.id, group.id)).toThrow(status(403));
		expect(isMember(db, group.id, alice.id)).toBe(true);
	});
	it('404s for a group you are not in', () => {
		const { db, bob, group } = setup();
		expect(() => leaveGroup(db, bob.id, group.id)).toThrow(status(404));
	});
	it('deletes a group with no creator once its last member leaves, returning its files', () => {
		const { db, alice, bob, group, general } = setup();
		respondToInvite(db, bob.id, inviteToGroup(db, alice.id, group.id, 'bob').inviteId, true);
		postMessage(db, bob.id, group.id, general.id, '', [{ storedName: 'c'.repeat(32), originalName: 'x.txt', mimeType: 'text/plain', size: 1 }]);
		// As when the creator deletes their account: the group carries on without them.
		db.prepare('DELETE FROM group_members WHERE user_id = ?').run(alice.id);
		expect(leaveGroup(db, bob.id, group.id)).toEqual(['c'.repeat(32)]);
		expect(db.prepare('SELECT COUNT(*) AS n FROM groups WHERE id = ?').get(group.id)).toEqual({ n: 0 });
	});
});

describe('channelIdsByGroup', () => {
	it("lists the channels of each of the user's groups (and only those) in sidebar order", () => {
		const { db, alice, bob, group, general } = setup();
		const zebra = createChannel(db, alice.id, group.id, 'zebra');
		const announcements = createChannel(db, alice.id, group.id, 'announcements');
		const bobs = createGroup(db, bob.id, 'Bob only');
		const [bobsGeneral] = listChannels(db, bobs.id, bob.id);
		const expected = [announcements.id, general.id, zebra.id];
		expect(channelIdsByGroup(db, alice.id)).toEqual({ [group.id]: expected });
		expect(listChannels(db, group.id, alice.id).map((c) => c.id)).toEqual(expected);
		expect(channelIdsByGroup(db, bob.id)).toEqual({ [bobs.id]: [bobsGeneral.id] });
	});
	it('drops a group once the user is removed from it', () => {
		const { db, alice, bob, group } = setup();
		respondToInvite(db, bob.id, inviteToGroup(db, alice.id, group.id, 'bob').inviteId, true);
		expect(Object.keys(channelIdsByGroup(db, bob.id))).toEqual([String(group.id)]);
		removeMember(db, alice.id, group.id, bob.id);
		expect(channelIdsByGroup(db, bob.id)).toEqual({});
	});
});

describe('previewText', () => {
	it('flattens whitespace onto one line', () => {
		expect(previewText('  hello\n\n  there\t you ', 0)).toBe('hello there you');
	});
	it('shortens long text with an ellipsis', () => {
		const preview = previewText('x'.repeat(500), 0);
		expect(preview).toHaveLength(CONVERSATION_PREVIEW_LENGTH);
		expect(preview.endsWith('…')).toBe(true);
		expect(previewText('x'.repeat(CONVERSATION_PREVIEW_LENGTH), 0)).toBe('x'.repeat(CONVERSATION_PREVIEW_LENGTH));
	});
	it('describes a message that is only files', () => {
		expect(previewText('', 1)).toBe('Sent a file');
		expect(previewText('  ', 3)).toBe('Sent 3 files');
		expect(previewText('caption', 3)).toBe('caption');
		expect(previewText('', 0)).toBe('');
	});
});

describe('single messages, for live updates', () => {
	it('getChannelMessage returns the message as listed, plus where it was posted', () => {
		const { db, alice, group, general } = setup();
		const id = postMessage(db, alice.id, group.id, general.id, 'hello');
		const got = getChannelMessage(db, id);
		expect(got).toEqual({
			groupId: group.id,
			channelId: general.id,
			message: listMessages(db, group.id, general.id, alice.id)[0]
		});
		expect(JSON.stringify(got)).not.toMatch(/@example\.com|"email"/);
		expect(() => getChannelMessage(db, 9999)).toThrow(status(404));
	});
	it('getDirectMessage returns the message as listed, plus both participants', () => {
		const { db, alice, bob } = setup();
		const id = sendDirectMessage(db, alice.id, bob.id, 'psst');
		const got = getDirectMessage(db, id);
		expect(got).toEqual({
			senderId: alice.id,
			recipientId: bob.id,
			message: listDirectMessages(db, bob.id, alice.id).messages[0]
		});
		expect(() => getDirectMessage(db, 9999)).toThrow(status(404));
	});
	it('getDirectMessage includes the invite on an invite DM', () => {
		const { db, alice, bob, group } = setup();
		const { inviteId, directMessageId } = inviteToGroup(db, alice.id, group.id, 'bob');
		expect(getDirectMessage(db, directMessageId).message.invite).toEqual({
			id: inviteId,
			groupId: group.id,
			groupName: 'Book Club',
			status: 'pending'
		});
		expect(getDirectMessage(db, directMessageId).recipientId).toBe(bob.id);
	});
	it('memberIds lists everyone currently in the group', () => {
		const { db, alice, bob, carol, group } = setup();
		respondToInvite(db, bob.id, inviteToGroup(db, alice.id, group.id, 'bob').inviteId, true);
		expect(memberIds(db, group.id).sort()).toEqual([alice.id, bob.id].sort());
		expect(memberIds(db, group.id)).not.toContain(carol.id);
		removeMember(db, alice.id, group.id, bob.id);
		expect(memberIds(db, group.id)).toEqual([alice.id]);
	});
});

describe('invites', () => {
	it('delivers an invite as a DM from inviter to invitee', () => {
		const { db, alice, bob, group } = setup();
		const { inviteId, invitee } = inviteToGroup(db, alice.id, group.id, '@Bob');
		expect(invitee.id).toBe(bob.id);
		const [dm] = listDirectMessages(db, bob.id, alice.id).messages;
		expect(dm.senderId).toBe(alice.id);
		expect(dm.invite).toEqual({ id: inviteId, groupId: group.id, groupName: 'Book Club', status: 'pending' });
		expect(countPendingInvites(db, bob.id)).toBe(1);
	});
	it('adds the invitee as a member on accept', () => {
		const { db, alice, bob, group, general } = setup();
		const { inviteId } = inviteToGroup(db, alice.id, group.id, 'bob');
		expect(respondToInvite(db, bob.id, inviteId, true)).toBe(group.id);
		expect(isMember(db, group.id, bob.id)).toBe(true);
		expect(listMembers(db, group.id, bob.id).find((m) => m.id === bob.id)?.role).toBe('member');
		expect(() => postMessage(db, bob.id, group.id, general.id, 'hi all')).not.toThrow();
		expect(listDirectMessages(db, bob.id, alice.id).messages[0].invite?.status).toBe('accepted');
		expect(countPendingInvites(db, bob.id)).toBe(0);
	});
	it('does not add the invitee on decline, and allows re-inviting later', () => {
		const { db, alice, bob, group } = setup();
		const { inviteId } = inviteToGroup(db, alice.id, group.id, 'bob');
		respondToInvite(db, bob.id, inviteId, false);
		expect(isMember(db, group.id, bob.id)).toBe(false);
		expect(() => inviteToGroup(db, alice.id, group.id, 'bob')).not.toThrow();
	});
	it('lets any member (not just the owner) invite', () => {
		const { db, alice, bob, carol, group } = setup();
		respondToInvite(db, bob.id, inviteToGroup(db, alice.id, group.id, 'bob').inviteId, true);
		expect(() => inviteToGroup(db, bob.id, group.id, 'carol')).not.toThrow();
		expect(listDirectMessages(db, carol.id, bob.id).messages[0].invite?.groupId).toBe(group.id);
	});
	it('rejects invites from non-members', () => {
		const { db, bob, group } = setup();
		expect(() => inviteToGroup(db, bob.id, group.id, 'carol')).toThrow(status(404));
	});
	it('rejects unknown emails, self-invites, existing members and duplicate pending invites', () => {
		const { db, alice, bob, group } = setup();
		expect(() => inviteToGroup(db, alice.id, group.id, 'ghost')).toThrow(status(404));
		expect(() => inviteToGroup(db, alice.id, group.id, 'alice')).toThrow(status(400));
		const { inviteId } = inviteToGroup(db, alice.id, group.id, 'bob');
		expect(() => inviteToGroup(db, alice.id, group.id, 'bob')).toThrow(status(409));
		respondToInvite(db, bob.id, inviteId, true);
		expect(() => inviteToGroup(db, alice.id, group.id, 'bob')).toThrow(status(409));
	});
	it('only lets the invitee respond, and only once', () => {
		const { db, alice, bob, carol, group } = setup();
		const { inviteId } = inviteToGroup(db, alice.id, group.id, 'bob');
		expect(() => respondToInvite(db, carol.id, inviteId, true)).toThrow(status(404));
		expect(() => respondToInvite(db, alice.id, inviteId, true)).toThrow(status(404));
		respondToInvite(db, bob.id, inviteId, true);
		expect(() => respondToInvite(db, bob.id, inviteId, false)).toThrow(status(409));
		expect(() => respondToInvite(db, bob.id, 999, true)).toThrow(status(404));
	});
});

describe('removeMember', () => {
	it('lets the owner remove a member, who then loses access', () => {
		const { db, alice, bob, group, general } = setupWithMember();
		postMessage(db, bob.id, group.id, general.id, 'my message stays');
		removeMember(db, alice.id, group.id, bob.id);
		expect(isMember(db, group.id, bob.id)).toBe(false);
		expect(listGroupsForUser(db, bob.id)).toEqual([]);
		expect(() => listMessages(db, group.id, general.id, bob.id)).toThrow(status(404));
		expect(() => postMessage(db, bob.id, group.id, general.id, 'hi')).toThrow(status(404));
		expect(listMessages(db, group.id, general.id, alice.id).map((m) => m.body)).toEqual(['my message stays']);
	});
	it("revokes the removed member's own invite links for that group only", async () => {
		const { createInviteLink, listInviteLinks, redeemInviteLink } = await import('./invite-links');
		const { db, alice, bob, carol, group } = setupWithMember();
		const bobsLink = createInviteLink(db, bob.id, group.id);
		const alicesLink = createInviteLink(db, alice.id, group.id);
		const otherGroup = createGroup(db, bob.id, 'Bobs Own');
		const bobsOtherLink = createInviteLink(db, bob.id, otherGroup.id);

		removeMember(db, alice.id, group.id, bob.id);

		expect(listInviteLinks(db, alice.id, group.id).map((l) => l.id)).toEqual([alicesLink.id]);
		expect(() => redeemInviteLink(db, bob.id, bobsLink.token)).toThrow(status(404));
		expect(() => redeemInviteLink(db, carol.id, bobsLink.token)).toThrow(status(404));
		expect(listInviteLinks(db, bob.id, otherGroup.id).map((l) => l.id)).toEqual([bobsOtherLink.id]);
	});
	it('is not a ban: they can be invited back', () => {
		const { db, alice, bob, group } = setupWithMember();
		removeMember(db, alice.id, group.id, bob.id);
		const { inviteId } = inviteToGroup(db, alice.id, group.id, 'bob');
		respondToInvite(db, bob.id, inviteId, true);
		expect(isMember(db, group.id, bob.id)).toBe(true);
	});
	it('only the owner can remove people (403 for members, 404 for outsiders)', () => {
		const { db, alice, bob, carol, group } = setupWithMember();
		respondToInvite(db, carol.id, inviteToGroup(db, alice.id, group.id, 'carol').inviteId, true);
		expect(() => removeMember(db, bob.id, group.id, carol.id)).toThrow(status(403));
		const dave = makeUser(db, 'dave');
		expect(() => removeMember(db, dave.id, group.id, carol.id)).toThrow(status(404));
		expect(isMember(db, group.id, carol.id)).toBe(true);
	});
	it("can't remove the owner or someone who isn't a member", () => {
		const { db, alice, carol, group } = setupWithMember();
		expect(() => removeMember(db, alice.id, group.id, alice.id)).toThrow(status(400));
		expect(() => removeMember(db, alice.id, group.id, carol.id)).toThrow(status(404));
		expect(() => removeMember(db, alice.id, group.id, 9999)).toThrow(status(404));
	});
});

describe('findDmRecipient', () => {
	it('finds another user by handle, ignoring case and a leading @', () => {
		const { db, alice, bob } = setup();
		expect(findDmRecipient(db, alice.id, ' @BOB ')).toEqual({ id: bob.id, handle: 'bob', displayName: 'bob', avatar: null });
	});
	it('returns no email', () => {
		const { db, alice } = setup();
		expect(JSON.stringify(findDmRecipient(db, alice.id, 'bob'))).not.toMatch(/@example\.com|"email"/);
	});
	it('rejects blanks, unknown handles, emails and yourself', () => {
		const { db, alice } = setup();
		expect(() => findDmRecipient(db, alice.id, '  ')).toThrow(status(400));
		expect(() => findDmRecipient(db, alice.id, '@')).toThrow(status(400));
		expect(() => findDmRecipient(db, alice.id, 'nobody')).toThrow(status(404));
		expect(() => findDmRecipient(db, alice.id, 'bob@example.com')).toThrow(status(404));
		expect(() => findDmRecipient(db, alice.id, '@alice')).toThrow(status(400));
	});
});
