import { describe, expect, it } from 'vitest';
import {
	createChannel,
	createGroup,
	deleteChannel,
	inviteToGroup,
	postMessage,
	removeMember,
	respondToInvite
} from './chat';
import { MENTION_PREVIEW_LENGTH, mentionNoticesForMessage } from './mentions';
import { makeUser, testDb } from './test-utils';

function setup() {
	const db = testDb();
	const alice = makeUser(db, 'mn_alice');
	const bob = makeUser(db, 'mn_bob');
	const carol = makeUser(db, 'mn_carol'); // not in the group
	const group = createGroup(db, alice.id, 'Book Club');
	respondToInvite(db, bob.id, inviteToGroup(db, alice.id, group.id, 'mn_bob').inviteId, true);
	const ch = createChannel(db, alice.id, group.id, 'books');
	return { db, alice, bob, carol, group, ch };
}

describe('mentions', () => {
	it('notifies a mentioned group member with context', () => {
		const { db, alice, bob, group, ch } = setup();
		const messageId = postMessage(db, alice.id, group.id, ch.id, 'hey @MN_Bob, thoughts?');
		const notices = mentionNoticesForMessage(db, messageId);
		expect(notices).toHaveLength(1);
		expect(notices[0].userId).toBe(bob.id);
		expect(notices[0].notice).toMatchObject({
			messageId,
			groupId: group.id,
			groupName: 'Book Club',
			channelId: ch.id,
			channelName: 'books',
			author: { id: alice.id, handle: 'mn_alice', displayName: 'mn_alice' },
			preview: 'hey @MN_Bob, thoughts?'
		});
		expect(JSON.stringify(notices)).not.toMatch(/@example\.com|"email"/);
	});
	it('ignores self-mentions, non-members and unknown handles', () => {
		const { db, alice, group, ch } = setup();
		const messageId = postMessage(db, alice.id, group.id, ch.id, '@mn_alice @mn_carol @nobody_here');
		expect(mentionNoticesForMessage(db, messageId)).toEqual([]);
	});
	it('records one mention per message even if repeated', () => {
		const { db, alice, group, ch } = setup();
		const messageId = postMessage(db, alice.id, group.id, ch.id, '@mn_bob @mn_bob @MN_BOB');
		expect(mentionNoticesForMessage(db, messageId)).toHaveLength(1);
	});
	it('notifies everyone mentioned, each with their own notice id', () => {
		const { db, alice, bob, group, ch } = setup();
		const dave = makeUser(db, 'mn_dave');
		respondToInvite(db, dave.id, inviteToGroup(db, alice.id, group.id, 'mn_dave').inviteId, true);
		const messageId = postMessage(db, alice.id, group.id, ch.id, '@mn_bob and @mn_dave');
		const notices = mentionNoticesForMessage(db, messageId);
		expect(notices.map((n) => n.userId).sort()).toEqual([bob.id, dave.id].sort());
		expect(new Set(notices.map((n) => n.notice.id)).size).toBe(2);
	});
	it('only returns the given message’s mentions', () => {
		const { db, alice, group, ch } = setup();
		const first = postMessage(db, alice.id, group.id, ch.id, '@mn_bob 1');
		const second = postMessage(db, alice.id, group.id, ch.id, '@mn_bob 2');
		expect(mentionNoticesForMessage(db, first).map((n) => n.notice.preview)).toEqual(['@mn_bob 1']);
		expect(mentionNoticesForMessage(db, second).map((n) => n.notice.preview)).toEqual(['@mn_bob 2']);
	});
	it('truncates long messages in the preview', () => {
		const { db, alice, group, ch } = setup();
		const messageId = postMessage(db, alice.id, group.id, ch.id, `@mn_bob ${'x'.repeat(500)}`);
		const [{ notice }] = mentionNoticesForMessage(db, messageId);
		expect(notice.preview).toHaveLength(MENTION_PREVIEW_LENGTH);
		expect(notice.preview.endsWith('…')).toBe(true);
	});
	it('leaves out people no longer in the group', () => {
		const { db, alice, bob, group, ch } = setup();
		const messageId = postMessage(db, alice.id, group.id, ch.id, '@mn_bob before');
		removeMember(db, alice.id, group.id, bob.id);
		expect(mentionNoticesForMessage(db, messageId)).toEqual([]);
	});
	it('disappear with their channel', () => {
		const { db, alice, group, ch } = setup();
		const messageId = postMessage(db, alice.id, group.id, ch.id, '@mn_bob');
		deleteChannel(db, alice.id, group.id, ch.id);
		expect(mentionNoticesForMessage(db, messageId)).toEqual([]);
		expect(db.prepare('SELECT COUNT(*) AS n FROM mentions').get()).toEqual({ n: 0 });
	});
});
