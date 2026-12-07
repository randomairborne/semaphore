/** The root layout and home page, invite links, and the group-order JSON endpoint. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createGroup, inviteToGroup, listGroupsForUser, respondToInvite, sendDirectMessage } from '#lib/server/chat.ts';
import { createInviteLink, revokeInviteLink } from '#lib/server/invite-links.ts';
import { getHub } from '#lib/server/realtime.ts';
import { ORIGIN, event, failMessage, formRequest, listen, okValue, outcome } from '#lib/server/route-test-utils.ts';
import { disposeInstance, freshInstance, getDb } from '#lib/server/test-instance.ts';
import { makeUser } from '#lib/server/test-utils.ts';
import * as rootLayout from './+layout.server';
import * as home from './+page.server';
import * as groupOrder from './api/group-order/+server';
import * as pageApi from './api/page/+server';
import * as invite from './invite/[token]/+page.server';

vi.mock('#lib/server/instance.ts', () => import('#lib/server/test-instance.ts'));

beforeEach(() => freshInstance());
afterEach(disposeInstance);

describe('root layout', () => {
	it('gives guests only the organization name', async () => {
		freshInstance((c) => (c.organization.name = 'Acme'));
		expect(await okValue(() => rootLayout.load(event({})))).toEqual({
			organization: 'Acme',
			user: null,
			groups: [],
			channelIds: {},
			pendingInvites: 0
		});
	});

	it("gives members their groups (in their order) and pending invites", async () => {
		const ada = makeUser(getDb(), 'ada');
		const bob = makeUser(getDb(), 'bob');
		const mine = createGroup(getDb(), ada.id, 'Mine');
		const theirs = createGroup(getDb(), bob.id, 'Theirs');
		inviteToGroup(getDb(), bob.id, theirs.id, 'ada');
		const data = await okValue<{ user: unknown; groups: { name: string }[]; pendingInvites: number }>(() =>
			rootLayout.load(event({ user: ada }))
		);
		expect(data.user).toEqual(ada);
		expect(data.groups.map((g) => g.name)).toEqual(['Mine']);
		expect(data.pendingInvites).toBe(1);
		// Each of their groups' channels, for returning to the last one open (not the invited group's).
		const { channelIds } = data as unknown as { channelIds: Record<string, number[]> };
		expect(Object.keys(channelIds)).toEqual([String(mine.id)]);
		expect(channelIds[mine.id]).toHaveLength(1); // #general
	});
});

describe('home page', () => {
	it('lists a member’s conversations; guests get none', async () => {
		const ada = makeUser(getDb(), 'ada');
		const bob = makeUser(getDb(), 'bob');
		sendDirectMessage(getDb(), bob.id, ada.id, 'hi');
		const data = await okValue<{ conversations: { user: { id: number } }[] }>(() => home.load(event({ user: ada })));
		expect(data.conversations.map((c) => c.user.id)).toEqual([bob.id]);
		expect(await okValue(() => home.load(event({})))).toEqual({ conversations: [] });
	});

	it('createGroup: creates it and opens it', async () => {
		const ada = makeUser(getDb(), 'ada');
		const result = await outcome(() => home.actions.createGroup(event({ user: ada, request: formRequest('/', { name: 'New' }) })));
		const [group] = listGroupsForUser(getDb(), ada.id);
		expect(result).toEqual({ kind: 'redirect', status: 303, location: `/groups/${group.id}` });
	});

	it('createGroup: explains a bad name, keeping it; guests are sent to log in', async () => {
		const ada = makeUser(getDb(), 'ada');
		const bad = await outcome(() => home.actions.createGroup(event({ user: ada, request: formRequest('/', { name: '  ' }) })));
		expect(bad).toMatchObject({ kind: 'fail', status: 400, data: { action: 'createGroup', name: '  ' } });
		const guest = await outcome(() => home.actions.createGroup(event({ request: formRequest('/', { name: 'x' }) })));
		expect(guest).toMatchObject({ kind: 'redirect', location: '/login' });
	});

	it('openInvite: goes to a pasted invite link on this server (whose page joins the group)', async () => {
		const ada = makeUser(getDb(), 'ada');
		const owner = makeUser(getDb(), 'owner');
		const group = createGroup(getDb(), owner.id, 'Crew');
		const { token } = createInviteLink(getDb(), owner.id, group.id);
		const open = (link: string, user: typeof ada | null = ada) =>
			outcome(() => home.actions.openInvite(event({ user, request: formRequest('/?/openInvite', { link }) })));
		expect(await open(`${ORIGIN}/invite/${token}`)).toEqual({ kind: 'redirect', status: 303, location: `/invite/${token}` });
		expect(await open(token)).toMatchObject({ kind: 'redirect', location: `/invite/${token}` });
		// It only navigates; joining happens on the invite page, as when clicking the link.
		expect(listGroupsForUser(getDb(), ada.id)).toEqual([]);
	});

	it('openInvite: explains a bad paste, keeping it so it can be fixed; guests are sent to log in', async () => {
		const ada = makeUser(getDb(), 'ada');
		const open = (link: string, user: typeof ada | null = ada) =>
			outcome(() => home.actions.openInvite(event({ user, request: formRequest('/?/openInvite', { link }) })));
		expect(await open('not a link')).toMatchObject({ kind: 'fail', status: 400, data: { action: 'openInvite', link: 'not a link' } });
		const elsewhere = await open('https://chat.other.example/invite/AbCdEf0123456789_-xyZ');
		expect(failMessage(elsewhere)).toMatch(/different Semaphore server/);
		expect(await open('anything', null)).toMatchObject({ kind: 'redirect', location: '/login' });
	});

	it('startDm: opens the conversation by handle, or explains why not', async () => {
		const ada = makeUser(getDb(), 'ada');
		const bob = makeUser(getDb(), 'bob');
		const go = (handle: string) => outcome(() => home.actions.startDm(event({ user: ada, request: formRequest('/', { handle }) })));
		expect(await go('@Bob')).toEqual({ kind: 'redirect', status: 303, location: `/dm/${bob.id}` });
		expect(await go('nobody')).toMatchObject({ kind: 'fail', status: 404, data: { action: 'startDm', handle: 'nobody' } });
		expect(await go('ada')).toMatchObject({ kind: 'fail', status: 400 });
	});
});

describe('invite link page', () => {
	function link() {
		const owner = makeUser(getDb(), 'owner');
		const group = createGroup(getDb(), owner.id, 'Crew');
		const { id, token } = createInviteLink(getDb(), owner.id, group.id);
		return { owner, group, id, token };
	}

	it('previews the group for guests and non-members', async () => {
		const { group, token } = link();
		const data = await okValue<{ preview: { groupId: number; inviter: { handle: string } }; token: string }>(() =>
			invite.load(event({ params: { token } }))
		);
		expect(data).toMatchObject({ token, preview: { groupId: group.id, groupName: 'Crew', inviter: { handle: 'owner' } } });
		expect(JSON.stringify(data)).not.toContain('@example.com');
	});

	it('sends existing members straight to the group', async () => {
		const { owner, group, token } = link();
		expect(await outcome(() => invite.load(event({ user: owner, params: { token } })))).toEqual({
			kind: 'redirect',
			status: 303,
			location: `/groups/${group.id}`
		});
	});

	it('shows nothing for unknown or revoked links', async () => {
		const { owner, group, id, token } = link();
		expect(await okValue(() => invite.load(event({ params: { token: 'not-a-token' } })))).toEqual({ preview: null, token: null });
		revokeInviteLink(getDb(), owner.id, group.id, id);
		expect(await okValue(() => invite.load(event({ params: { token } })))).toEqual({ preview: null, token: null });
	});

	it('join: adds a logged-in visitor and opens the group', async () => {
		const { group, token } = link();
		const ada = makeUser(getDb(), 'ada');
		expect(await outcome(() => invite.actions.join(event({ user: ada, params: { token } })))).toEqual({
			kind: 'redirect',
			status: 303,
			location: `/groups/${group.id}`
		});
		expect(listGroupsForUser(getDb(), ada.id).map((g) => g.id)).toEqual([group.id]);
	});

	it('join: sends guests to sign up, carrying the invite', async () => {
		const { token } = link();
		expect(await outcome(() => invite.actions.join(event({ params: { token } })))).toEqual({
			kind: 'redirect',
			status: 303,
			location: `/register?invite=${encodeURIComponent(token)}`
		});
	});

	it('join: explains an invalid link', async () => {
		const ada = makeUser(getDb(), 'ada');
		expect(await outcome(() => invite.actions.join(event({ user: ada, params: { token: 'gone' } })))).toMatchObject({
			kind: 'fail',
			status: 404
		});
	});
});

describe('POST /api/page', () => {
	const stops: (() => void)[] = [];
	// The cooldown is process-wide; start each test without one (user ids repeat across tests).
	beforeEach(() => delete (globalThis as Record<symbol, unknown>)[Symbol.for('semaphore.paging.limiter')]);
	afterEach(() => stops.splice(0).forEach((s) => s()));

	const post = (body: unknown, opts: { user?: ReturnType<typeof makeUser> | null; origin?: string } = {}) =>
		pageApi.POST(
			event({
				user: opts.user ?? null,
				request: new Request(`${ORIGIN}/api/page`, {
					method: 'POST',
					headers: { 'content-type': 'application/json', origin: opts.origin ?? ORIGIN },
					body: typeof body === 'string' ? body : JSON.stringify(body)
				})
			})
		) as Promise<Response>;

	/** Two people in a group, the second with a tab open (recording what it's sent). */
	function pair() {
		const ada = makeUser(getDb(), 'ada');
		const bob = makeUser(getDb(), 'bob');
		const group = createGroup(getDb(), ada.id, 'Crew');
		respondToInvite(getDb(), bob.id, inviteToGroup(getDb(), ada.id, group.id, 'bob').inviteId, true);
		const tab = listen(getHub(), bob.id);
		stops.push(tab.stop);
		return { ada, bob, tab };
	}

	it('pages a fellow member, who gets the alert in their open tab', async () => {
		const { ada, bob, tab } = pair();
		const res = await post({ userId: bob.id }, { user: ada });
		expect(res.status).toBe(200);
		expect(await res.json()).toMatchObject({ delivered: 1, to: { id: bob.id } });
		expect(tab.sent).toMatchObject([{ type: 'page', from: { id: ada.id, displayName: 'ada' } }]);
	});

	it('429 with Retry-After when paging the same person again too soon', async () => {
		const { ada, bob } = pair();
		await post({ userId: bob.id }, { user: ada });
		const again = await post({ userId: bob.id }, { user: ada });
		expect(again.status).toBe(429);
		expect(Number(again.headers.get('retry-after'))).toBeGreaterThan(0);
	});

	it('401 when not logged in, 403 cross-site', async () => {
		const { ada, bob } = pair();
		expect((await post({ userId: bob.id })).status).toBe(401);
		expect((await post({ userId: bob.id }, { user: ada, origin: 'https://evil.example' })).status).toBe(403);
	});

	it.each([['not JSON', 'nope'], ['no userId', {}], ['a non-integer id', { userId: '7' }], ['a non-positive id', { userId: 0 }]])(
		'400 for %s',
		async (_, body) => {
			const { ada } = pair();
			expect((await post(body, { user: ada })).status).toBe(400);
		}
	);

	it('404 for someone you share no group with', async () => {
		const { ada } = pair();
		const stranger = makeUser(getDb(), 'stranger');
		const res = await post({ userId: stranger.id }, { user: ada });
		expect(res.status).toBe(404);
		expect(await res.json()).toEqual({ error: 'You can only page people in your groups.' });
	});
});

describe('PUT /api/group-order', () => {
	const put = (body: unknown, opts: { user?: ReturnType<typeof makeUser> | null; origin?: string | null } = {}) => {
		const headers: Record<string, string> = { 'content-type': 'application/json' };
		if (opts.origin !== null) headers.origin = opts.origin ?? ORIGIN;
		const request = new Request(`${ORIGIN}/api/group-order`, {
			method: 'PUT',
			headers,
			body: typeof body === 'string' ? body : JSON.stringify(body)
		});
		return groupOrder.PUT(event({ user: opts.user ?? null, request })) as Promise<Response>;
	};

	function threeGroups() {
		const ada = makeUser(getDb(), 'ada');
		const ids = ['A', 'B', 'C'].map((name) => createGroup(getDb(), ada.id, name).id);
		return { ada, ids };
	}

	it('saves the new order and returns the groups in it', async () => {
		const { ada, ids } = threeGroups();
		const res = await put({ groupIds: [ids[2], ids[0], ids[1]] }, { user: ada });
		expect(res.status).toBe(200);
		expect(((await res.json()) as { groups: { name: string }[] }).groups.map((g) => g.name)).toEqual(['C', 'A', 'B']);
		expect(listGroupsForUser(getDb(), ada.id).map((g) => g.name)).toEqual(['C', 'A', 'B']);
	});

	it('401 when not logged in', async () => {
		expect((await put({ groupIds: [] })).status).toBe(401);
	});

	it('403 for a cross-site request or one with no Origin (CSRF)', async () => {
		const { ada, ids } = threeGroups();
		expect((await put({ groupIds: ids }, { user: ada, origin: 'https://evil.example' })).status).toBe(403);
		expect((await put({ groupIds: ids }, { user: ada, origin: null })).status).toBe(403);
		expect(listGroupsForUser(getDb(), ada.id).map((g) => g.name)).toEqual(['A', 'B', 'C']);
	});

	it.each([
		['not JSON', 'not json'],
		['no groupIds', {}],
		['groupIds not an array', { groupIds: 'nope' }],
		['non-integer ids', { groupIds: [1.5] }],
		['non-positive ids', { groupIds: [0] }]
	])('400 for %s', async (_, body) => {
		const { ada } = threeGroups();
		expect((await put(body, { user: ada })).status).toBe(400);
	});

	it("refuses an order that isn't exactly your own groups", async () => {
		const { ada, ids } = threeGroups();
		const res = await put({ groupIds: [ids[0], ids[1]] }, { user: ada });
		expect(res.status).toBe(400);
		expect(await res.json()).toHaveProperty('error');
	});
});
