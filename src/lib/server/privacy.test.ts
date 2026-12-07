import { describe, expect, it } from 'vitest';
import {
	createChannel,
	createGroup,
	inviteToGroup,
	listChannels,
	listConversations,
	listDirectMessages,
	listGroupsForUser,
	listMembers,
	listMessages,
	postMessage,
	respondToInvite,
	sendDirectMessage
} from './chat';
import { findPublicUserByHandle, findPublicUserById } from './auth';
import { makeUser, testDb } from './test-utils';

/**
 * Emails must never reach anyone but their owner. Exercise every read that can describe
 * another user and assert no email (or the `email` key at all) appears anywhere in the output.
 */
describe('email privacy', () => {
	it('no function that describes other users returns an email', () => {
		const db = testDb();
		const alice = makeUser(db, 'pa_alice');
		const bob = makeUser(db, 'pa_bob');
		const group = createGroup(db, alice.id, 'Private');
		const ch = createChannel(db, alice.id, group.id, 'chat');
		respondToInvite(db, bob.id, inviteToGroup(db, alice.id, group.id, 'pa_bob').inviteId, true);
		postMessage(db, alice.id, group.id, ch.id, 'hi');
		postMessage(db, bob.id, group.id, ch.id, 'hello');
		sendDirectMessage(db, alice.id, bob.id, 'psst');

		const outputs = {
			invite: inviteToGroup(db, bob.id, createGroup(db, bob.id, 'B').id, 'pa_alice'),
			members: listMembers(db, group.id, bob.id),
			channels: listChannels(db, group.id, bob.id),
			groups: listGroupsForUser(db, bob.id),
			messages: listMessages(db, group.id, ch.id, bob.id),
			conversations: listConversations(db, bob.id),
			dms: listDirectMessages(db, bob.id, alice.id),
			byHandle: findPublicUserByHandle(db, 'pa_alice'),
			byId: findPublicUserById(db, alice.id)
		};

		const json = JSON.stringify(outputs);
		expect(json).not.toMatch(/@example\.com/);
		expect(json).not.toMatch(/"email"/);
	});
});
