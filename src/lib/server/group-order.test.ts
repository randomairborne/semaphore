import { describe, expect, it } from 'vitest';
import {
	createGroup,
	deleteGroup,
	inviteToGroup,
	listGroupsForUser,
	removeMember,
	reorderGroups,
	respondToInvite
} from './chat';
import { createInviteLink, redeemInviteLink } from './invite-links';
import { makeUser, testDb } from './test-utils';

const status = (n: number) => expect.objectContaining({ status: n });
const names = (groups: { name: string }[]) => groups.map((g) => g.name);

function setup() {
	const db = testDb();
	const alice = makeUser(db, 'ord_alice');
	const bob = makeUser(db, 'ord_bob');
	const a = createGroup(db, alice.id, 'Apples');
	const b = createGroup(db, alice.id, 'Bananas');
	const c = createGroup(db, alice.id, 'Cherries');
	return { db, alice, bob, a, b, c };
}

describe('group tab order', () => {
	it('starts alphabetical', () => {
		const { db, alice } = setup();
		expect(names(listGroupsForUser(db, alice.id))).toEqual(['Apples', 'Bananas', 'Cherries']);
	});

	it('saves and returns the new order', () => {
		const { db, alice, a, b, c } = setup();
		expect(names(reorderGroups(db, alice.id, [c.id, a.id, b.id]))).toEqual(['Cherries', 'Apples', 'Bananas']);
		expect(names(listGroupsForUser(db, alice.id))).toEqual(['Cherries', 'Apples', 'Bananas']);
	});

	it("is per person: reordering doesn't change anyone else's tabs", () => {
		const { db, alice, bob, a, b } = setup();
		for (const g of [a, b]) {
			respondToInvite(db, bob.id, inviteToGroup(db, alice.id, g.id, 'ord_bob').inviteId, true);
		}
		reorderGroups(db, bob.id, [b.id, a.id]);
		expect(names(listGroupsForUser(db, bob.id))).toEqual(['Bananas', 'Apples']);
		expect(names(listGroupsForUser(db, alice.id))).toEqual(['Apples', 'Bananas', 'Cherries']);
	});

	it('puts groups joined later after the arranged ones, alphabetically', () => {
		const { db, alice, bob, a, b, c } = setup();
		reorderGroups(db, alice.id, [c.id, a.id, b.id]);
		createGroup(db, alice.id, 'Zucchini');
		createGroup(db, alice.id, 'Avocados');
		const other = createGroup(db, bob.id, 'Dates');
		redeemInviteLink(db, alice.id, createInviteLink(db, bob.id, other.id).token);
		expect(names(listGroupsForUser(db, alice.id))).toEqual([
			'Cherries',
			'Apples',
			'Bananas',
			'Avocados',
			'Dates',
			'Zucchini'
		]);
	});

	it('keeps the rest in order when a group is deleted or left', () => {
		const { db, alice, bob, a, b, c } = setup();
		const d = createGroup(db, bob.id, 'Dates');
		respondToInvite(db, alice.id, inviteToGroup(db, bob.id, d.id, 'ord_alice').inviteId, true);
		reorderGroups(db, alice.id, [d.id, c.id, b.id, a.id]);
		deleteGroup(db, alice.id, b.id);
		removeMember(db, bob.id, d.id, alice.id);
		expect(names(listGroupsForUser(db, alice.id))).toEqual(['Cherries', 'Apples']);
	});

	it.each([
		['a missing group', (ids: number[]) => ids.slice(1)],
		['a duplicate', (ids: number[]) => [ids[0], ids[0], ids[1]]],
		['a group they are not in', (ids: number[]) => [...ids.slice(1), 9999]],
		['an extra group', (ids: number[]) => [...ids, 9999]],
		['nothing', () => []]
	])('rejects an order with %s, changing nothing', (_, mangle) => {
		const { db, alice, a, b, c } = setup();
		expect(() => reorderGroups(db, alice.id, mangle([a.id, b.id, c.id]))).toThrow(status(400));
		expect(names(listGroupsForUser(db, alice.id))).toEqual(['Apples', 'Bananas', 'Cherries']);
	});

	it("can't be used to touch groups owned by others", () => {
		const { db, alice, bob } = setup();
		const bobs = createGroup(db, bob.id, 'Private');
		const aliceIds = listGroupsForUser(db, alice.id).map((g) => g.id);
		expect(() => reorderGroups(db, alice.id, [bobs.id, ...aliceIds.slice(1)])).toThrow(status(400));
	});

	it('treats an empty list as valid for someone with no groups', () => {
		const { db, bob } = setup();
		expect(reorderGroups(db, bob.id, [])).toEqual([]);
	});
});
