import { describe, expect, it } from 'vitest';
import {
	MAX_MESSAGE_LENGTH,
	countPendingInvites,
	createChannel,
	createGroup,
	getChannelForMember,
	getGroupForMember,
	inviteToGroup,
	isMember,
	listChannels,
	listConversations,
	listDirectMessages,
	listGroupsForUser,
	listMembers,
	listMessages,
	normalizeChannelName,
	postMessage,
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

describe('channels', () => {
	it('lets members create uniquely-named channels', () => {
		const { db, alice, group } = setup();
		const ch = createChannel(db, alice.id, group.id, 'Random Stuff');
		expect(ch.name).toBe('random-stuff');
		expect(listChannels(db, group.id, alice.id).map((c) => c.name)).toEqual(['general', 'random-stuff']);
		expect(() => createChannel(db, alice.id, group.id, 'random stuff')).toThrow(status(409));
	});
	it('forbids non-members from creating channels', () => {
		const { db, bob, group } = setup();
		expect(() => createChannel(db, bob.id, group.id, 'sneaky')).toThrow(status(404));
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

describe('messages', () => {
	it('posts and lists messages chronologically with authors', () => {
		const { db, alice, group, general } = setup();
		postMessage(db, alice.id, group.id, general.id, 'first');
		postMessage(db, alice.id, group.id, general.id, ' second ');
		const msgs = listMessages(db, group.id, general.id, alice.id);
		expect(msgs.map((m) => m.body)).toEqual(['first', 'second']);
		expect(msgs[0].author).toEqual({ id: alice.id, displayName: 'alice' });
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
	it('rejects messaging yourself or unknown users', () => {
		const { db, alice } = setup();
		expect(() => sendDirectMessage(db, alice.id, alice.id, 'hi')).toThrow(status(400));
		expect(() => sendDirectMessage(db, alice.id, 999, 'hi')).toThrow(status(404));
		expect(() => listDirectMessages(db, alice.id, 999)).toThrow(status(404));
	});
});

describe('invites', () => {
	it('delivers an invite as a DM from inviter to invitee', () => {
		const { db, alice, bob, group } = setup();
		const { inviteId, invitee } = inviteToGroup(db, alice.id, group.id, 'BOB@example.com');
		expect(invitee.id).toBe(bob.id);
		const [dm] = listDirectMessages(db, bob.id, alice.id).messages;
		expect(dm.senderId).toBe(alice.id);
		expect(dm.invite).toEqual({ id: inviteId, groupId: group.id, groupName: 'Book Club', status: 'pending' });
		expect(countPendingInvites(db, bob.id)).toBe(1);
	});
	it('adds the invitee as a member on accept', () => {
		const { db, alice, bob, group, general } = setup();
		const { inviteId } = inviteToGroup(db, alice.id, group.id, 'bob@example.com');
		expect(respondToInvite(db, bob.id, inviteId, true)).toBe(group.id);
		expect(isMember(db, group.id, bob.id)).toBe(true);
		expect(listMembers(db, group.id, bob.id).find((m) => m.id === bob.id)?.role).toBe('member');
		expect(() => postMessage(db, bob.id, group.id, general.id, 'hi all')).not.toThrow();
		expect(listDirectMessages(db, bob.id, alice.id).messages[0].invite?.status).toBe('accepted');
		expect(countPendingInvites(db, bob.id)).toBe(0);
	});
	it('does not add the invitee on decline, and allows re-inviting later', () => {
		const { db, alice, bob, group } = setup();
		const { inviteId } = inviteToGroup(db, alice.id, group.id, 'bob@example.com');
		respondToInvite(db, bob.id, inviteId, false);
		expect(isMember(db, group.id, bob.id)).toBe(false);
		expect(() => inviteToGroup(db, alice.id, group.id, 'bob@example.com')).not.toThrow();
	});
	it('lets any member (not just the owner) invite', () => {
		const { db, alice, bob, carol, group } = setup();
		respondToInvite(db, bob.id, inviteToGroup(db, alice.id, group.id, 'bob@example.com').inviteId, true);
		expect(() => inviteToGroup(db, bob.id, group.id, 'carol@example.com')).not.toThrow();
		expect(listDirectMessages(db, carol.id, bob.id).messages[0].invite?.groupId).toBe(group.id);
	});
	it('rejects invites from non-members', () => {
		const { db, bob, group } = setup();
		expect(() => inviteToGroup(db, bob.id, group.id, 'carol@example.com')).toThrow(status(404));
	});
	it('rejects unknown emails, self-invites, existing members and duplicate pending invites', () => {
		const { db, alice, bob, group } = setup();
		expect(() => inviteToGroup(db, alice.id, group.id, 'ghost@example.com')).toThrow(status(404));
		expect(() => inviteToGroup(db, alice.id, group.id, 'alice@example.com')).toThrow(status(400));
		const { inviteId } = inviteToGroup(db, alice.id, group.id, 'bob@example.com');
		expect(() => inviteToGroup(db, alice.id, group.id, 'bob@example.com')).toThrow(status(409));
		respondToInvite(db, bob.id, inviteId, true);
		expect(() => inviteToGroup(db, alice.id, group.id, 'bob@example.com')).toThrow(status(409));
	});
	it('only lets the invitee respond, and only once', () => {
		const { db, alice, bob, carol, group } = setup();
		const { inviteId } = inviteToGroup(db, alice.id, group.id, 'bob@example.com');
		expect(() => respondToInvite(db, carol.id, inviteId, true)).toThrow(status(404));
		expect(() => respondToInvite(db, alice.id, inviteId, true)).toThrow(status(404));
		respondToInvite(db, bob.id, inviteId, true);
		expect(() => respondToInvite(db, bob.id, inviteId, false)).toThrow(status(409));
		expect(() => respondToInvite(db, bob.id, 999, true)).toThrow(status(404));
	});
});
