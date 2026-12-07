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
import { MENTION_PREVIEW_LENGTH, latestMentionId, listMentionsSince } from './mentions';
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
		const [m] = listMentionsSince(db, bob.id, 0);
		expect(m).toMatchObject({
			messageId,
			groupId: group.id,
			groupName: 'Book Club',
			channelId: ch.id,
			channelName: 'books',
			author: { id: alice.id, handle: 'mn_alice', displayName: 'mn_alice' },
			preview: 'hey @MN_Bob, thoughts?'
		});
		expect(JSON.stringify(m)).not.toMatch(/@example\.com|"email"/);
	});
	it('ignores self-mentions, non-members and unknown handles', () => {
		const { db, alice, carol, group, ch } = setup();
		postMessage(db, alice.id, group.id, ch.id, '@mn_alice @mn_carol @nobody_here');
		expect(listMentionsSince(db, alice.id, 0)).toEqual([]);
		expect(listMentionsSince(db, carol.id, 0)).toEqual([]);
	});
	it('records one mention per message even if repeated', () => {
		const { db, alice, bob, group, ch } = setup();
		postMessage(db, alice.id, group.id, ch.id, '@mn_bob @mn_bob @MN_BOB');
		expect(listMentionsSince(db, bob.id, 0)).toHaveLength(1);
	});
	it('pages forward from a cursor, oldest first', () => {
		const { db, alice, bob, group, ch } = setup();
		for (const n of [1, 2, 3]) postMessage(db, alice.id, group.id, ch.id, `@mn_bob ${n}`);
		const all = listMentionsSince(db, bob.id, 0);
		expect(all.map((m) => m.preview)).toEqual(['@mn_bob 1', '@mn_bob 2', '@mn_bob 3']);
		expect(listMentionsSince(db, bob.id, all[0].id).map((m) => m.preview)).toEqual(['@mn_bob 2', '@mn_bob 3']);
		expect(listMentionsSince(db, bob.id, 0, 2)).toHaveLength(2);
		expect(latestMentionId(db, bob.id)).toBe(all[2].id);
		expect(listMentionsSince(db, bob.id, latestMentionId(db, bob.id))).toEqual([]);
	});
	it('starts at cursor 0 for someone never mentioned', () => {
		const { db, carol } = setup();
		expect(latestMentionId(db, carol.id)).toBe(0);
	});
	it('truncates long messages in the preview', () => {
		const { db, alice, bob, group, ch } = setup();
		postMessage(db, alice.id, group.id, ch.id, `@mn_bob ${'x'.repeat(500)}`);
		const [m] = listMentionsSince(db, bob.id, 0);
		expect(m.preview).toHaveLength(MENTION_PREVIEW_LENGTH);
		expect(m.preview.endsWith('…')).toBe(true);
	});
	it('stops surfacing mentions after the user is removed from the group', () => {
		const { db, alice, bob, group, ch } = setup();
		postMessage(db, alice.id, group.id, ch.id, '@mn_bob before');
		removeMember(db, alice.id, group.id, bob.id);
		expect(listMentionsSince(db, bob.id, 0)).toEqual([]);
	});
	it('disappear with their channel', () => {
		const { db, alice, bob, group, ch } = setup();
		postMessage(db, alice.id, group.id, ch.id, '@mn_bob');
		deleteChannel(db, alice.id, group.id, ch.id);
		expect(listMentionsSince(db, bob.id, 0)).toEqual([]);
		expect(db.prepare('SELECT COUNT(*) AS n FROM mentions').get()).toEqual({ n: 0 });
	});
});
