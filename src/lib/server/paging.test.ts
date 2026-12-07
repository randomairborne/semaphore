import { describe, expect, it } from 'vitest';
import { createGroup, inviteToGroup, removeMember, respondToInvite } from './chat';
import { PAGE_COOLDOWN_MS, PageLimiter, pageUser, shareAGroup } from './paging';
import { Hub, type Client } from './realtime';
import { makeUser, testDb } from './test-utils';
import type { RealtimeEvent } from '../realtime-events';

class Tab implements Client {
	readyState = 1;
	sent: RealtimeEvent[] = [];
	send(data: string) {
		this.sent.push(JSON.parse(data));
	}
}

/** alice and bob share a group; carol shares none with them. */
function setup() {
	const db = testDb();
	const alice = makeUser(db, 'alice');
	const bob = makeUser(db, 'bob');
	const carol = makeUser(db, 'carol');
	const group = createGroup(db, alice.id, 'Crew');
	respondToInvite(db, bob.id, inviteToGroup(db, alice.id, group.id, 'bob').inviteId, true);
	const hub = new Hub();
	return { db, alice, bob, carol, group, hub, limiter: new PageLimiter() };
}

describe('PageLimiter', () => {
	it('allows one page per pair per cooldown', () => {
		const limiter = new PageLimiter(1000);
		expect(limiter.waitMs(1, 2, 0)).toBe(0);
		limiter.record(1, 2, 0);
		expect(limiter.waitMs(1, 2, 400)).toBe(600);
		expect(limiter.waitMs(1, 2, 1000)).toBe(0);
	});
	it('limits each pair separately (and each direction)', () => {
		const limiter = new PageLimiter(1000);
		limiter.record(1, 2, 0);
		expect(limiter.waitMs(1, 3, 0)).toBe(0);
		expect(limiter.waitMs(2, 1, 0)).toBe(0);
	});
});

describe('shareAGroup', () => {
	it('is true only for people in a group together', () => {
		const { db, alice, bob, carol, group } = setup();
		expect(shareAGroup(db, alice.id, bob.id)).toBe(true);
		expect(shareAGroup(db, bob.id, alice.id)).toBe(true);
		expect(shareAGroup(db, alice.id, carol.id)).toBe(false);
		removeMember(db, alice.id, group.id, bob.id);
		expect(shareAGroup(db, alice.id, bob.id)).toBe(false);
	});
});

describe('pageUser', () => {
	it("shows the page in every tab the person has open, saying who it's from (no email)", () => {
		const { db, alice, bob, hub, limiter } = setup();
		const [tab1, tab2, alicesTab] = [new Tab(), new Tab(), new Tab()];
		hub.add(bob.id, tab1);
		hub.add(bob.id, tab2);
		hub.add(alice.id, alicesTab);
		const result = pageUser(db, hub, limiter, alice, bob.id, 5000);
		expect(result).toEqual({ delivered: 2, to: { id: bob.id, handle: 'bob', displayName: 'bob', avatar: null } });
		const expected = { type: 'page', from: { id: alice.id, handle: 'alice', displayName: 'alice', avatar: null }, at: 5000 };
		expect(tab1.sent).toEqual([expected]);
		expect(tab2.sent).toEqual([expected]);
		expect(alicesTab.sent).toEqual([]);
		expect(JSON.stringify(tab1.sent)).not.toMatch(/@example\.com|"email"/);
	});

	it('refuses paging again within the cooldown, then allows it', () => {
		const { db, alice, bob, hub, limiter } = setup();
		hub.add(bob.id, new Tab());
		pageUser(db, hub, limiter, alice, bob.id, 0);
		expect(() => pageUser(db, hub, limiter, alice, bob.id, PAGE_COOLDOWN_MS - 1)).toThrow(
			expect.objectContaining({ status: 429, message: expect.stringMatching(/Try again in 1s/) })
		);
		expect(pageUser(db, hub, limiter, alice, bob.id, PAGE_COOLDOWN_MS).delivered).toBe(1);
	});

	it("reports when they have no tab open, without using up the cooldown", () => {
		const { db, alice, bob, hub, limiter } = setup();
		expect(pageUser(db, hub, limiter, alice, bob.id, 0).delivered).toBe(0);
		hub.add(bob.id, new Tab());
		expect(pageUser(db, hub, limiter, alice, bob.id, 1).delivered).toBe(1); // straight away
	});

	it("can't be used on yourself, strangers, or people who don't exist", () => {
		const { db, alice, carol, hub, limiter } = setup();
		hub.add(carol.id, new Tab());
		expect(() => pageUser(db, hub, limiter, alice, alice.id)).toThrow(expect.objectContaining({ status: 400 }));
		expect(() => pageUser(db, hub, limiter, alice, carol.id)).toThrow(expect.objectContaining({ status: 404 }));
		expect(() => pageUser(db, hub, limiter, alice, 9999)).toThrow(expect.objectContaining({ status: 404 }));
	});
});
