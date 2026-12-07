import { describe, expect, it } from 'vitest';
import {
	INVITE_LINK_TTL_MS,
	createInviteLink,
	inviteTokenFromPaste,
	parseInviteLinkOptions,
	isInviteToken,
	listInviteLinks,
	previewInviteLink,
	redeemInviteLink,
	revokeInviteLink
} from './invite-links';
import { countPendingInvites, createGroup, deleteGroup, inviteToGroup, isMember, listMembers, respondToInvite } from './chat';
import { makeUser, testDb } from './test-utils';

describe('inviteTokenFromPaste', () => {
	const token = 'AbCdEf0123456789_-xyZ';
	const origin = 'https://chat.example.com';

	it.each([
		['the whole link', `https://chat.example.com/invite/${token}`],
		['a link with a trailing slash', `https://chat.example.com/invite/${token}/`],
		['a link without the scheme', `chat.example.com/invite/${token}`],
		['a link with a port', `https://chat.example.com:443/invite/${token}`],
		['a link with spaces around it', `  https://chat.example.com/invite/${token}\n`],
		['a link with a query or fragment', `https://chat.example.com/invite/${token}?utm=x#top`],
		['just the code', token]
	])('finds the code in %s', (_, pasted) => {
		expect(inviteTokenFromPaste(pasted, origin)).toBe(token);
	});

	it('accepts links to this server however it is reached (by host)', () => {
		expect(inviteTokenFromPaste(`http://localhost:5173/invite/${token}`, 'http://localhost:5173')).toBe(token);
	});

	it.each([
		['an empty box', ''],
		['some text', 'join my group'],
		['a link to another page', 'https://chat.example.com/groups/3'],
		['an invite link with a bad code', 'https://chat.example.com/invite/short'],
		['an invite link with extra path', `https://chat.example.com/invite/${token}/extra`],
		['a code with odd characters', `${token}!`]
	])("explains that %s isn't an invite link", (_, pasted) => {
		expect(() => inviteTokenFromPaste(pasted, origin)).toThrow(
			expect.objectContaining({ status: 400, message: expect.stringMatching(/doesn't look like an invite link/) })
		);
	});

	it('says when a link is for a different server, naming it', () => {
		expect(() => inviteTokenFromPaste(`https://chat.other.example/invite/${token}`, origin)).toThrow(
			expect.objectContaining({ status: 400, message: expect.stringContaining('different Semaphore server (chat.other.example)') })
		);
	});
});

const status = (n: number) => expect.objectContaining({ status: n });
const NOW = 1_800_000_000_000;

function setup() {
	const db = testDb();
	const alice = makeUser(db, 'il_alice');
	const bob = makeUser(db, 'il_bob');
	const carol = makeUser(db, 'il_carol');
	const group = createGroup(db, alice.id, 'Book Club');
	return { db, alice, bob, carol, group };
}

/** setup() plus bob as a regular member. */
function setupWithMember() {
	const ctx = setup();
	respondToInvite(ctx.db, ctx.bob.id, inviteToGroup(ctx.db, ctx.alice.id, ctx.group.id, 'il_bob').inviteId, true);
	return ctx;
}

describe('isInviteToken', () => {
	it('accepts generated tokens', () => {
		const { db, alice, group } = setup();
		expect(isInviteToken(createInviteLink(db, alice.id, group.id).token)).toBe(true);
	});
	it.each([null, undefined, '', 'short', '../../etc/passwd', 'a b'.repeat(10), 'x'.repeat(65), '//evil.com/xxxxxxxxxxxxxx'])(
		'rejects %j',
		(v) => expect(isInviteToken(v)).toBe(false)
	);
});

describe('createInviteLink', () => {
	it('creates unique, unguessable tokens that expire after the TTL', () => {
		const { db, alice, group } = setup();
		const a = createInviteLink(db, alice.id, group.id, {}, NOW);
		const b = createInviteLink(db, alice.id, group.id, {}, NOW);
		expect(a.token).not.toBe(b.token);
		expect(a.token.length).toBeGreaterThanOrEqual(22);
		expect(a.expiresAt).toBe(NOW + INVITE_LINK_TTL_MS);
	});
	it('lets any member create one, but not non-members', () => {
		const { db, bob, carol, group } = setupWithMember();
		expect(() => createInviteLink(db, bob.id, group.id)).not.toThrow();
		expect(() => createInviteLink(db, carol.id, group.id)).toThrow(status(404));
	});
});

describe('previewInviteLink', () => {
	it('shows the group and inviter (no email) for a valid link', () => {
		const { db, alice, group } = setup();
		const { token } = createInviteLink(db, alice.id, group.id, {}, NOW);
		const preview = previewInviteLink(db, token, NOW);
		expect(preview).toEqual({
			groupId: group.id,
			groupName: 'Book Club',
			inviter: { id: alice.id, handle: 'il_alice', displayName: 'il_alice', avatar: null }
		});
		expect(JSON.stringify(preview)).not.toMatch(/@example\.com|"email"/);
	});
	it('returns null for unknown, malformed, expired and revoked links', () => {
		const { db, alice, group } = setup();
		const { id, token } = createInviteLink(db, alice.id, group.id, {}, NOW);
		expect(previewInviteLink(db, 'x'.repeat(22), NOW)).toBeNull();
		expect(previewInviteLink(db, 'bad', NOW)).toBeNull();
		expect(previewInviteLink(db, token, NOW + INVITE_LINK_TTL_MS)).toBeNull();
		revokeInviteLink(db, alice.id, group.id, id, NOW);
		expect(previewInviteLink(db, token, NOW)).toBeNull();
	});
});

describe('redeemInviteLink', () => {
	it('joins the user to the group as a member and counts the use', () => {
		const { db, alice, carol, group } = setup();
		const { token } = createInviteLink(db, alice.id, group.id, {}, NOW);
		expect(redeemInviteLink(db, carol.id, token, NOW)).toBe(group.id);
		expect(isMember(db, group.id, carol.id)).toBe(true);
		expect(listMembers(db, group.id, carol.id).find((m) => m.id === carol.id)?.role).toBe('member');
		expect(listInviteLinks(db, alice.id, group.id, NOW)[0].uses).toBe(1);
	});
	it('can be used by many people', () => {
		const { db, alice, bob, carol, group } = setup();
		const { token } = createInviteLink(db, alice.id, group.id, {}, NOW);
		redeemInviteLink(db, bob.id, token, NOW);
		redeemInviteLink(db, carol.id, token, NOW);
		expect(listInviteLinks(db, alice.id, group.id, NOW)[0].uses).toBe(2);
	});
	it('is idempotent for existing members and does not count a use', () => {
		const { db, alice, group } = setup();
		const { token } = createInviteLink(db, alice.id, group.id, {}, NOW);
		expect(redeemInviteLink(db, alice.id, token, NOW)).toBe(group.id);
		expect(listInviteLinks(db, alice.id, group.id, NOW)[0].uses).toBe(0);
	});
	it('resolves a pending DM invite to the same group', () => {
		const { db, alice, carol, group } = setup();
		inviteToGroup(db, alice.id, group.id, 'il_carol');
		redeemInviteLink(db, carol.id, createInviteLink(db, alice.id, group.id, {}, NOW).token, NOW);
		expect(countPendingInvites(db, carol.id)).toBe(0);
	});
	it('rejects expired, revoked and unknown links without joining', () => {
		const { db, alice, carol, group } = setup();
		const { id, token } = createInviteLink(db, alice.id, group.id, {}, NOW);
		expect(() => redeemInviteLink(db, carol.id, token, NOW + INVITE_LINK_TTL_MS)).toThrow(status(404));
		revokeInviteLink(db, alice.id, group.id, id, NOW);
		expect(() => redeemInviteLink(db, carol.id, token, NOW)).toThrow(status(404));
		expect(() => redeemInviteLink(db, carol.id, 'y'.repeat(22), NOW)).toThrow(status(404));
		expect(isMember(db, group.id, carol.id)).toBe(false);
	});
	it('stops working when the group is deleted', () => {
		const { db, alice, carol, group } = setup();
		const { token } = createInviteLink(db, alice.id, group.id, {}, NOW);
		deleteGroup(db, alice.id, group.id);
		expect(previewInviteLink(db, token, NOW)).toBeNull();
		expect(() => redeemInviteLink(db, carol.id, token, NOW)).toThrow(status(404));
	});
});

describe('listInviteLinks / revokeInviteLink', () => {
	it('lists only active links, newest first, with creator and revoke permission', () => {
		const { db, alice, bob, group } = setupWithMember();
		const old = createInviteLink(db, alice.id, group.id, {}, NOW - INVITE_LINK_TTL_MS); // already expired
		const a = createInviteLink(db, alice.id, group.id, {}, NOW);
		const b = createInviteLink(db, bob.id, group.id, {}, NOW);
		const asBob = listInviteLinks(db, bob.id, group.id, NOW);
		expect(asBob.map((l) => l.id)).toEqual([b.id, a.id]);
		expect(asBob.map((l) => l.canRevoke)).toEqual([true, false]);
		expect(asBob[0].creator).toEqual({ id: bob.id, handle: 'il_bob', displayName: 'il_bob', avatar: null });
		expect(listInviteLinks(db, alice.id, group.id, NOW).every((l) => l.canRevoke)).toBe(true);
		expect(asBob.find((l) => l.id === old.id)).toBeUndefined();
	});
	it('hides links from non-members', () => {
		const { db, carol, group } = setup();
		expect(() => listInviteLinks(db, carol.id, group.id)).toThrow(status(404));
	});
	it('lets the creator and the group owner revoke, but not other members', () => {
		const { db, alice, bob, group } = setupWithMember();
		const byAlice = createInviteLink(db, alice.id, group.id, {}, NOW);
		const byBob = createInviteLink(db, bob.id, group.id, {}, NOW);
		expect(() => revokeInviteLink(db, bob.id, group.id, byAlice.id, NOW)).toThrow(status(403));
		revokeInviteLink(db, bob.id, group.id, byBob.id, NOW);
		const another = createInviteLink(db, bob.id, group.id, {}, NOW);
		revokeInviteLink(db, alice.id, group.id, another.id, NOW);
		expect(listInviteLinks(db, alice.id, group.id, NOW).map((l) => l.id)).toEqual([byAlice.id]);
	});
	it('404s for already-revoked links and links from other groups', () => {
		const { db, alice, group } = setup();
		const link = createInviteLink(db, alice.id, group.id, {}, NOW);
		revokeInviteLink(db, alice.id, group.id, link.id, NOW);
		expect(() => revokeInviteLink(db, alice.id, group.id, link.id, NOW)).toThrow(status(404));
		const other = createGroup(db, alice.id, 'Other');
		const otherLink = createInviteLink(db, alice.id, other.id, {}, NOW);
		expect(() => revokeInviteLink(db, alice.id, group.id, otherLink.id, NOW)).toThrow(status(404));
	});
});

describe('link limits', () => {
	it('can be created to never expire', () => {
		const { db, alice, carol, group } = setup();
		const { token, expiresAt } = createInviteLink(db, alice.id, group.id, { expiresInMs: null }, NOW);
		expect(expiresAt).toBeNull();
		const farFuture = NOW + 10 * 365 * 24 * 60 * 60 * 1000;
		expect(previewInviteLink(db, token, farFuture)).not.toBeNull();
		expect(redeemInviteLink(db, carol.id, token, farFuture)).toBe(group.id);
		expect(listInviteLinks(db, alice.id, group.id, farFuture)[0].expiresAt).toBeNull();
	});
	it('honours a custom expiry', () => {
		const { db, alice, group } = setup();
		const { token, expiresAt } = createInviteLink(db, alice.id, group.id, { expiresInMs: 30 * 60 * 1000 }, NOW);
		expect(expiresAt).toBe(NOW + 30 * 60 * 1000);
		expect(previewInviteLink(db, token, NOW + 29 * 60 * 1000)).not.toBeNull();
		expect(previewInviteLink(db, token, NOW + 30 * 60 * 1000)).toBeNull();
	});
	it('stops working once its uses run out', () => {
		const { db, alice, bob, carol, group } = setup();
		const dave = makeUser(db, 'il_dave');
		const { token } = createInviteLink(db, alice.id, group.id, { maxUses: 2 }, NOW);
		redeemInviteLink(db, bob.id, token, NOW);
		expect(listInviteLinks(db, alice.id, group.id, NOW)[0]).toMatchObject({ uses: 1, maxUses: 2 });
		redeemInviteLink(db, carol.id, token, NOW);
		expect(previewInviteLink(db, token, NOW)).toBeNull();
		expect(() => redeemInviteLink(db, dave.id, token, NOW)).toThrow(status(404));
		expect(isMember(db, group.id, dave.id)).toBe(false);
		expect(listInviteLinks(db, alice.id, group.id, NOW)).toEqual([]); // used-up links drop off the list
	});
	it('does not spend a use when an existing member opens it', () => {
		const { db, alice, carol, group } = setup();
		const { token } = createInviteLink(db, alice.id, group.id, { maxUses: 1 }, NOW);
		redeemInviteLink(db, alice.id, token, NOW);
		expect(redeemInviteLink(db, carol.id, token, NOW)).toBe(group.id);
	});
	it('rejects nonsensical limits', () => {
		const { db, alice, group } = setup();
		for (const options of [{ maxUses: 0 }, { maxUses: -1 }, { maxUses: 1.5 }, { expiresInMs: 0 }, { expiresInMs: -5 }]) {
			expect(() => createInviteLink(db, alice.id, group.id, options, NOW)).toThrow(status(400));
		}
	});
});

describe('parseInviteLinkOptions', () => {
	it('parses the offered choices, with "" meaning never / no limit', () => {
		expect(parseInviteLinkOptions('1800000', '10')).toEqual({ expiresInMs: 1800000, maxUses: 10 });
		expect(parseInviteLinkOptions('', '')).toEqual({ expiresInMs: null, maxUses: null });
	});
	it.each([
		['12345', ''],
		['-1', ''],
		['abc', ''],
		['1800000', '7'],
		['1800000', '0'],
		['1800000', '1e3']
	])('rejects values that were not offered: expires=%j uses=%j', (expires, uses) => {
		expect(() => parseInviteLinkOptions(expires, uses)).toThrow(status(400));
	});
});
