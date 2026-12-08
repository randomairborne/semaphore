/**
 * Groups, channels, direct messages and files, called the way SvelteKit calls them: real
 * database, real uploads folder, real realtime hub (with recording listeners).
 */
import { readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	createChannel,
	createGroup,
	inviteToGroup,
	listChannels,
	listMembers,
	postMessage,
	respondToInvite,
	sendDirectMessage
} from '#lib/server/chat.ts';
import { createInviteLink, listInviteLinks } from '#lib/server/invite-links.ts';
import { getHub } from '#lib/server/realtime.ts';
import { ORIGIN, event, failMessage, formRequest, listen, okValue, outcome, textFile } from '#lib/server/route-test-utils.ts';
import { disposeInstance, freshInstance, getConfig, getDb } from '#lib/server/test-instance.ts';
import { makeUser } from '#lib/server/test-utils.ts';
import { EXPIRY_CHOICES, MAX_USES_CHOICES, choiceValue } from '#lib/invite-options.ts';
import * as channelPage from './groups/[groupId]/channels/[channelId]/+page.server';
import * as groupLayout from './groups/[groupId]/+layout.server';
import * as groupPage from './groups/[groupId]/+page.server';
import * as dmLayout from './dm/+layout.server';
import * as dmIndex from './dm/+page.server';
import * as dmPage from './dm/[userId]/+page.server';
import * as files from './files/[id]/+server';

vi.mock('#lib/server/instance.ts', () => import('#lib/server/test-instance.ts'));

const stops: (() => void)[] = [];
beforeEach(() => freshInstance());
afterEach(() => {
	stops.splice(0).forEach((stop) => stop());
	disposeInstance();
});

/** Record what the hub pushes to `userId` during this test. */
function listenAs(userId: number) {
	const l = listen(getHub(), userId);
	stops.push(l.stop);
	return l.sent;
}

/** alice owns "Crew" (with #general), bob is a member, carol is an outsider. */
function setup() {
	const db = getDb();
	const alice = makeUser(db, 'alice');
	const bob = makeUser(db, 'bob');
	const carol = makeUser(db, 'carol');
	const group = createGroup(db, alice.id, 'Crew');
	respondToInvite(db, bob.id, inviteToGroup(db, alice.id, group.id, 'bob').inviteId, true);
	const [general] = listChannels(db, group.id, alice.id);
	const params = { groupId: String(group.id), channelId: String(general.id) };
	return { db, alice, bob, carol, group, general, params };
}

const storedFiles = () => readdirSync(getConfig().uploads.directory);

describe('channel page', () => {
	it('loads the channel and its messages for members', async () => {
		const { alice, params, general } = setup();
		const data = await okValue<{ channel: { id: number }; messages: unknown[]; uploads: object }>(() =>
			channelPage.load(event({ user: alice, params }))
		);
		expect(data.channel.id).toBe(general.id);
		expect(data.messages).toEqual([]);
		expect(data.uploads).toEqual({ serverEnabled: true, maxFileBytes: getConfig().uploads.maxFileBytes });
	});

	it('answers 404 to outsiders and for malformed ids', async () => {
		const { carol, alice, params } = setup();
		expect(await outcome(() => channelPage.load(event({ user: carol, params })))).toMatchObject({ kind: 'error', status: 404 });
		expect(await outcome(() => channelPage.load(event({ user: alice, params: { ...params, channelId: 'abc' } })))).toMatchObject({
			kind: 'error',
			status: 404
		});
	});

	it('send: posts, and pushes the message live to every member (and a mention to who it names)', async () => {
		const { alice, bob, carol, params, group, general } = setup();
		const [toAlice, toBob, toCarol] = [listenAs(alice.id), listenAs(bob.id), listenAs(carol.id)];
		const request = formRequest('/x?/send', { body: 'hi @bob' });
		expect(await outcome(() => channelPage.actions.send(event({ user: alice, params, request })))).toEqual({
			kind: 'ok',
			value: undefined
		});
		const pushed = { type: 'channel-message', groupId: group.id, channelId: general.id };
		expect(toAlice).toMatchObject([pushed]);
		expect(toBob).toMatchObject([pushed, { type: 'mention', notice: { channelId: general.id } }]);
		expect(toCarol).toEqual([]);
	});

	it('send: stores attached files, in order, with the message', async () => {
		const { alice, params } = setup();
		const request = formRequest('/x?/send', { body: '' }, [textFile('a.txt', 'first'), textFile('b.txt', 'second')]);
		await okValue(() => channelPage.actions.send(event({ user: alice, params, request })));
		expect(storedFiles()).toHaveLength(2);
		const [msg] = (await okValue<{ messages: { attachments: { name: string }[] }[] }>(() =>
			channelPage.load(event({ user: alice, params }))
		)).messages;
		expect(msg.attachments.map((a) => a.name)).toEqual(['a.txt', 'b.txt']);
	});

	it('send: refuses files where uploads are off, without leaving anything on disk', async () => {
		const { alice, params, db } = setup();
		await okValue(() =>
			channelPage.actions.setUploads(
				event({ user: alice, params, request: formRequest('/x?/setUploads', { enabled: 'false' }) })
			)
		);
		const request = formRequest('/x?/send', { body: 'see attached' }, [textFile('a.txt')]);
		const result = await outcome(() => channelPage.actions.send(event({ user: alice, params, request })));
		expect(result).toMatchObject({ kind: 'fail', status: 403, data: { action: 'send' } });
		expect(storedFiles()).toEqual([]);
		expect(db.prepare('SELECT COUNT(*) AS n FROM messages').get()).toEqual({ n: 0 });
	});

	it('send: refuses files when the server has uploads turned off', async () => {
		freshInstance((c) => (c.uploads.enabled = false));
		const { alice, params } = setup();
		const request = formRequest('/x?/send', { body: 'x' }, [textFile('a.txt')]);
		const result = await outcome(() => channelPage.actions.send(event({ user: alice, params, request })));
		expect(result).toMatchObject({ kind: 'fail', status: 403 });
		expect(failMessage(result)).toMatch(/turned off on this server/);
	});

	it('send: an empty message is refused and nothing is pushed', async () => {
		const { alice, bob, params } = setup();
		const toBob = listenAs(bob.id);
		const result = await outcome(() =>
			channelPage.actions.send(event({ user: alice, params, request: formRequest('/x?/send', { body: '   ' }) }))
		);
		expect(result).toMatchObject({ kind: 'fail', status: 400, data: { action: 'send' } });
		expect(toBob).toEqual([]);
	});

	it('pin / unpin: the creator pins a message, pushed live to the group; the page loads it', async () => {
		const { alice, bob, carol, params, general, group } = setup();
		const id = postMessage(getDb(), bob.id, group.id, general.id, 'pin me');
		const [toBob, toCarol] = [listenAs(bob.id), listenAs(carol.id)];
		await okValue(() =>
			channelPage.actions.pin(event({ user: alice, params, request: formRequest('/x?/pin', { messageId: String(id) }) }))
		);
		expect(toBob).toMatchObject([
			{ type: 'channel-pin', groupId: group.id, channelId: general.id, pin: { messageId: id, message: { body: 'pin me' } } }
		]);
		expect(toCarol).toEqual([]); // not in the group
		const data = await okValue<{ pin: { messageId: number } | null }>(() => channelPage.load(event({ user: bob, params })));
		expect(data.pin?.messageId).toBe(id);

		await okValue(() => channelPage.actions.unpin(event({ user: alice, params, request: formRequest('/x?/unpin') })));
		expect(toBob.at(-1)).toEqual({ type: 'channel-pin', groupId: group.id, channelId: general.id, pin: null });
		expect((await okValue<{ pin: unknown }>(() => channelPage.load(event({ user: bob, params })))).pin).toBeNull();
	});

	it('setDisappear: the creator sets it, pushed live to the group; new messages expire', async () => {
		const { alice, bob, carol, params, group, general } = setup();
		const [toBob, toCarol] = [listenAs(bob.id), listenAs(carol.id)];
		const result = await okValue(() =>
			channelPage.actions.setDisappear(event({ user: alice, params, request: formRequest('/x?/setDisappear', { seconds: '86400' }) }))
		);
		expect(result).toEqual({ action: 'setDisappear' });
		expect(toBob).toEqual([{ type: 'channel-disappear', groupId: group.id, channelId: general.id, disappearAfter: 86400 }]);
		expect(toCarol).toEqual([]);
		postMessage(getDb(), bob.id, group.id, general.id, 'brief');
		const data = await okValue<{ channel: { disappearAfter: number | null }; messages: { expiresAt: number | null; createdAt: number }[] }>(
			() => channelPage.load(event({ user: bob, params }))
		);
		expect(data.channel.disappearAfter).toBe(86400);
		expect(data.messages[0].expiresAt).toBe(data.messages[0].createdAt + 86_400_000);

		await okValue(() => channelPage.actions.setDisappear(event({ user: alice, params, request: formRequest('/x', { seconds: 'off' }) })));
		expect(toBob.at(-1)).toMatchObject({ type: 'channel-disappear', disappearAfter: null });
	});

	it('setDisappear: members are refused, odd times are refused, and nothing is pushed', async () => {
		const { alice, bob, params } = setup();
		const toAlice = listenAs(alice.id);
		const member = await outcome(() =>
			channelPage.actions.setDisappear(event({ user: bob, params, request: formRequest('/x', { seconds: '3600' }) }))
		);
		expect(member).toMatchObject({ kind: 'fail', status: 403, data: { action: 'setDisappear' } });
		const odd = await outcome(() =>
			channelPage.actions.setDisappear(event({ user: alice, params, request: formRequest('/x', { seconds: '5' }) }))
		);
		expect(odd).toMatchObject({ kind: 'fail', status: 400, data: { action: 'setDisappear' } });
		expect(toAlice).toEqual([]);
	});

	it('pin / unpin: members are refused, and nothing is pushed', async () => {
		const { alice, bob, params, group, general } = setup();
		const id = postMessage(getDb(), alice.id, group.id, general.id, 'mine');
		const toAlice = listenAs(alice.id);
		const pin = await outcome(() =>
			channelPage.actions.pin(event({ user: bob, params, request: formRequest('/x?/pin', { messageId: String(id) }) }))
		);
		expect(pin).toMatchObject({ kind: 'fail', status: 403, data: { action: 'pin' } });
		const unpin = await outcome(() => channelPage.actions.unpin(event({ user: bob, params, request: formRequest('/x?/unpin') })));
		expect(unpin).toMatchObject({ kind: 'fail', status: 403, data: { action: 'unpin' } });
		expect(toAlice).toEqual([]);
	});

	it('setUploads: only the group creator may change it', async () => {
		const { bob, params } = setup();
		const result = await outcome(() =>
			channelPage.actions.setUploads(event({ user: bob, params, request: formRequest('/x', { enabled: 'false' }) }))
		);
		expect(result).toMatchObject({ kind: 'fail', status: 403, data: { action: 'setUploads' } });
	});
});

describe('group layout and page', () => {
	it('layout loads the group, its channels and members, and who owns it', async () => {
		const { alice, bob, params } = setup();
		const forAlice = await okValue<{ isOwner: boolean; channels: unknown[]; members: unknown[] }>(() =>
			groupLayout.load(event({ user: alice, params }))
		);
		expect(forAlice.isOwner).toBe(true);
		expect(forAlice.channels).toHaveLength(1);
		expect(forAlice.members).toHaveLength(2);
		expect((await okValue<{ isOwner: boolean }>(() => groupLayout.load(event({ user: bob, params })))).isOwner).toBe(false);
	});

	it('layout hides the group from outsiders (404, not 403)', async () => {
		const { carol, params } = setup();
		expect(await outcome(() => groupLayout.load(event({ user: carol, params })))).toMatchObject({ kind: 'error', status: 404 });
	});

	it('invite: sends the invite DM, pushed live to the invitee', async () => {
		const { alice, carol, params } = setup();
		const toCarol = listenAs(carol.id);
		const result = await outcome(() =>
			groupPage.actions.invite(event({ user: alice, params, request: formRequest('/x', { handle: '@carol' }) }))
		);
		expect(result).toEqual({ kind: 'ok', value: { action: 'invite', invited: 'carol' } });
		expect(toCarol).toMatchObject([{ type: 'direct-message', recipientId: carol.id, message: { invite: { groupName: 'Crew' } } }]);
	});

	it('invite: explains a failure and keeps the handle typed', async () => {
		const { alice, params } = setup();
		// bob is already a member
		const result = await outcome(() =>
			groupPage.actions.invite(event({ user: alice, params, request: formRequest('/x', { handle: 'bob' }) }))
		);
		expect(result).toMatchObject({ kind: 'fail', status: 409, data: { action: 'invite', handle: 'bob' } });
	});

	it('createChannel: goes to the new channel; a duplicate name is refused', async () => {
		const { alice, params, group } = setup();
		const result = await outcome(() =>
			groupPage.actions.createChannel(event({ user: alice, params, request: formRequest('/x', { name: 'Off Topic' }) }))
		);
		const created = listChannels(getDb(), group.id, alice.id).find((c) => c.name === 'off-topic')!;
		expect(result).toEqual({ kind: 'redirect', status: 303, location: `/groups/${group.id}/channels/${created.id}` });
		const again = await outcome(() =>
			groupPage.actions.createChannel(event({ user: alice, params, request: formRequest('/x', { name: 'off-topic' }) }))
		);
		expect(again).toMatchObject({ kind: 'fail', status: 409, data: { action: 'createChannel', name: 'off-topic' } });
	});

	it("deleteChannel: removes the channel's files from disk", async () => {
		const { alice, params, group, db } = setup();
		const extra = createChannel(db, alice.id, group.id, 'pics');
		const extraParams = { ...params, channelId: String(extra.id) };
		await okValue(() =>
			channelPage.actions.send(
				event({ user: alice, params: extraParams, request: formRequest('/x', { body: '' }, [textFile('p.txt')]) })
			)
		);
		expect(storedFiles()).toHaveLength(1);
		const result = await outcome(() =>
			groupPage.actions.deleteChannel(
				event({ user: alice, params, request: formRequest('/x', { channelId: String(extra.id), redirectTo: `/groups/${group.id}/channels/${extra.id}` }) })
			)
		);
		// It was the open channel, so go to the group rather than to a channel that's gone.
		expect(result).toEqual({ kind: 'redirect', status: 303, location: `/groups/${group.id}` });
		expect(storedFiles()).toEqual([]);
	});

	it('deleteChannel: returns to the page the user was on, but never off-site', async () => {
		const { alice, params, group, general, db } = setup();
		const extra = createChannel(db, alice.id, group.id, 'spare');
		const back = `/groups/${group.id}/channels/${general.id}`;
		const stay = await outcome(() =>
			groupPage.actions.deleteChannel(event({ user: alice, params, request: formRequest('/x', { channelId: String(extra.id), redirectTo: back }) }))
		);
		expect(stay).toMatchObject({ kind: 'redirect', location: back });
		const extra2 = createChannel(db, alice.id, group.id, 'spare2');
		const offsite = await outcome(() =>
			groupPage.actions.deleteChannel(
				event({ user: alice, params, request: formRequest('/x', { channelId: String(extra2.id), redirectTo: 'https://evil.example/' }) })
			)
		);
		expect(offsite).toMatchObject({ kind: 'redirect', location: `/groups/${group.id}` });
	});

	it('deleteChannel / deleteGroup: refused for members who are not the creator', async () => {
		const { bob, params, general } = setup();
		const channel = await outcome(() =>
			groupPage.actions.deleteChannel(event({ user: bob, params, request: formRequest('/x', { channelId: String(general.id) }) }))
		);
		expect(channel).toMatchObject({ kind: 'fail', status: 403, data: { action: 'deleteChannel' } });
		const group = await outcome(() => groupPage.actions.deleteGroup(event({ user: bob, params })));
		expect(group).toMatchObject({ kind: 'fail', status: 403, data: { action: 'deleteGroup' } });
	});

	it('deleteGroup: deletes it, with every file posted in it, and goes home', async () => {
		const { alice, params, group } = setup();
		await okValue(() =>
			channelPage.actions.send(event({ user: alice, params, request: formRequest('/x', { body: '' }, [textFile('a.txt')]) }))
		);
		expect(await outcome(() => groupPage.actions.deleteGroup(event({ user: alice, params })))).toEqual({
			kind: 'redirect',
			status: 303,
			location: '/'
		});
		expect(storedFiles()).toEqual([]);
		expect(getDb().prepare('SELECT COUNT(*) AS n FROM groups WHERE id = ?').get(group.id)).toEqual({ n: 0 });
	});

	it('leaveGroup: a member leaves and goes home; the creator is refused', async () => {
		const { alice, bob, params, group } = setup();
		expect(await outcome(() => groupPage.actions.leaveGroup(event({ user: bob, params })))).toEqual({
			kind: 'redirect',
			status: 303,
			location: '/'
		});
		expect(listMembers(getDb(), group.id, alice.id).map((m) => m.id)).toEqual([alice.id]);
		const owner = await outcome(() => groupPage.actions.leaveGroup(event({ user: alice, params })));
		expect(owner).toMatchObject({ kind: 'fail', status: 403, data: { action: 'leaveGroup' } });
	});

	it('createLink / revokeLink: create a link with the chosen options, then revoke it', async () => {
		const { alice, params, group } = setup();
		const expires = choiceValue(EXPIRY_CHOICES[0].ms);
		const maxUses = choiceValue(MAX_USES_CHOICES[1].uses);
		const created = await okValue<{ action: string; newLinkId: number }>(() =>
			groupPage.actions.createLink(event({ user: alice, params, request: formRequest('/x', { expires, maxUses }) }))
		);
		expect(created.action).toBe('createLink');
		const [link] = listInviteLinks(getDb(), alice.id, group.id);
		expect(link).toMatchObject({ id: created.newLinkId, maxUses: MAX_USES_CHOICES[1].uses });
		const revoked = await okValue(() =>
			groupPage.actions.revokeLink(event({ user: alice, params, request: formRequest('/x', { linkId: String(link.id) }) }))
		);
		expect(revoked).toEqual({ action: 'revokeLink' });
		expect(listInviteLinks(getDb(), alice.id, group.id)).toEqual([]);
	});

	it('createLink: refuses options that are not on the lists', async () => {
		const { alice, params } = setup();
		const result = await outcome(() =>
			groupPage.actions.createLink(event({ user: alice, params, request: formRequest('/x', { expires: '12345', maxUses: '' }) }))
		);
		expect(result).toMatchObject({ kind: 'fail', status: 400, data: { action: 'createLink' } });
	});

	it("revokeLink: a member can't revoke someone else's link", async () => {
		const { alice, bob, params, group } = setup();
		const { id } = createInviteLink(getDb(), alice.id, group.id);
		const result = await outcome(() =>
			groupPage.actions.revokeLink(event({ user: bob, params, request: formRequest('/x', { linkId: String(id) }) }))
		);
		expect(result).toMatchObject({ kind: 'fail', status: 403, data: { action: 'revokeLink' } });
	});

	it('removeMember: the creator removes a member; members cannot', async () => {
		const { alice, bob, params, group } = setup();
		const denied = await outcome(() =>
			groupPage.actions.removeMember(event({ user: bob, params, request: formRequest('/x', { memberId: String(alice.id) }) }))
		);
		expect(denied).toMatchObject({ kind: 'fail', status: 403, data: { action: 'removeMember' } });
		expect(
			await okValue(() =>
				groupPage.actions.removeMember(event({ user: alice, params, request: formRequest('/x', { memberId: String(bob.id) }) }))
			)
		).toEqual({ action: 'removeMember' });
		expect(listMembers(getDb(), group.id, alice.id).map((m) => m.id)).toEqual([alice.id]);
	});

	it('load lists the invite links', async () => {
		const { alice, params, group } = setup();
		createInviteLink(getDb(), alice.id, group.id);
		const data = await okValue<{ inviteLinks: unknown[] }>(() => groupPage.load(event({ user: alice, params })));
		expect(data.inviteLinks).toHaveLength(1);
	});
});

describe('direct messages', () => {
	it('layout lists your conversations', async () => {
		const { alice, bob } = setup();
		sendDirectMessage(getDb(), bob.id, alice.id, 'yo');
		const data = await okValue<{ conversations: { user: { id: number } }[] }>(() => dmLayout.load(event({ user: alice })));
		expect(data.conversations.map((c) => c.user.id)).toEqual([bob.id]);
	});

	it('the sidebar’s @handle box opens that conversation', async () => {
		const { alice, bob } = setup();
		expect(await outcome(() => dmIndex.actions.open(event({ user: alice, request: formRequest('/dm?/open', { handle: '@BOB' }) })))).toEqual({
			kind: 'redirect',
			status: 303,
			location: `/dm/${bob.id}`
		});
	});

	it('an unknown handle, or your own, is a small error that keeps what was typed (not an error page)', async () => {
		const { alice } = setup();
		const open = (handle: string) =>
			outcome(() => dmIndex.actions.open(event({ user: alice, request: formRequest('/dm?/open', { handle }) })));
		const unknown = await open('nobody');
		expect(unknown).toMatchObject({ kind: 'fail', status: 404, data: { action: 'openDm', handle: 'nobody' } });
		expect(failMessage(unknown)).toBe('No user called @nobody.');
		expect(await open('alice')).toMatchObject({ kind: 'fail', status: 400, data: { action: 'openDm', handle: 'alice' } });
	});

	it('conversation loads both sides; unknown people are a 404', async () => {
		const { alice, bob } = setup();
		sendDirectMessage(getDb(), bob.id, alice.id, 'yo');
		const data = await okValue<{ other: { id: number }; messages: unknown[] }>(() =>
			dmPage.load(event({ user: alice, params: { userId: String(bob.id) } }))
		);
		expect(data.other.id).toBe(bob.id);
		expect(data.messages.length).toBeGreaterThan(0);
		expect(await outcome(() => dmPage.load(event({ user: alice, params: { userId: '999' } })))).toMatchObject({
			kind: 'error',
			status: 404
		});
	});

	it('send: delivers, pushed live to both people only', async () => {
		const { alice, bob, carol } = setup();
		const [toAlice, toBob, toCarol] = [listenAs(alice.id), listenAs(bob.id), listenAs(carol.id)];
		await okValue(() =>
			dmPage.actions.send(event({ user: carol, params: { userId: String(alice.id) }, request: formRequest('/x', { body: 'hello' }) }))
		);
		expect(toAlice).toMatchObject([{ type: 'direct-message', senderId: carol.id, message: { body: 'hello' } }]);
		expect(toCarol).toHaveLength(1);
		expect(toBob).toEqual([]);
	});

	it('send: files are refused (and not kept) when the server has uploads off', async () => {
		freshInstance((c) => (c.uploads.enabled = false));
		const { alice, bob } = setup();
		const result = await outcome(() =>
			dmPage.actions.send(
				event({ user: alice, params: { userId: String(bob.id) }, request: formRequest('/x', { body: 'x' }, [textFile('a.txt')]) })
			)
		);
		expect(result).toMatchObject({ kind: 'fail', status: 403, data: { action: 'send' } });
		expect(storedFiles()).toEqual([]);
	});

	it('setDisappear: either person sets it, pushed live to both; the page loads it; new DMs expire', async () => {
		const { alice, bob, carol } = setup();
		const params = { userId: String(alice.id) };
		const [toAlice, toCarol, toBob] = [listenAs(alice.id), listenAs(carol.id), listenAs(bob.id)];
		await okValue(() => dmPage.actions.setDisappear(event({ user: carol, params, request: formRequest('/x?/setDisappear', { seconds: '3600' }) })));
		const pushed = { type: 'dm-disappear', userIds: [carol.id, alice.id], by: { id: carol.id, displayName: 'carol' }, disappearAfter: 3600 };
		expect(toAlice).toMatchObject([pushed]);
		expect(toCarol).toMatchObject([pushed]);
		expect(toBob).toEqual([]);
		expect(JSON.stringify(toAlice)).not.toMatch(/"email"/);

		const back = { userId: String(carol.id) };
		const data = await okValue<{ disappearAfter: number | null }>(() => dmPage.load(event({ user: alice, params: back })));
		expect(data.disappearAfter).toBe(3600);
		await okValue(() => dmPage.actions.send(event({ user: alice, params: back, request: formRequest('/x', { body: 'brief' }) })));
		const sent = (await okValue<{ messages: { expiresAt: number | null; createdAt: number }[] }>(() =>
			dmPage.load(event({ user: alice, params: back }))
		)).messages.at(-1)!;
		expect(sent.expiresAt).toBe(sent.createdAt + 3600_000);

		await okValue(() => dmPage.actions.setDisappear(event({ user: alice, params: back, request: formRequest('/x?/setDisappear', { seconds: 'off' }) })));
		expect(toCarol.at(-1)).toMatchObject({ type: 'dm-disappear', by: { id: alice.id }, disappearAfter: null });
	});

	it('setDisappear (DM): refuses a time that is not offered, and yourself; nothing is pushed', async () => {
		const { alice, carol } = setup();
		const toAlice = listenAs(alice.id);
		const odd = await outcome(() =>
			dmPage.actions.setDisappear(event({ user: carol, params: { userId: String(alice.id) }, request: formRequest('/x', { seconds: '1' }) }))
		);
		expect(odd).toMatchObject({ kind: 'fail', status: 400, data: { action: 'setDisappear' } });
		const self = await outcome(() =>
			dmPage.actions.setDisappear(event({ user: alice, params: { userId: String(alice.id) }, request: formRequest('/x', { seconds: '300' }) }))
		);
		expect(self).toMatchObject({ kind: 'fail', status: 400 });
		expect(toAlice).toEqual([]);
	});

	it("send: can't message yourself", async () => {
		const { alice } = setup();
		const result = await outcome(() =>
			dmPage.actions.send(event({ user: alice, params: { userId: String(alice.id) }, request: formRequest('/x', { body: 'me' }) }))
		);
		expect(result).toMatchObject({ kind: 'fail', status: 400 });
	});

	it('respond: accepting joins the group and goes there; declining stays put', async () => {
		const { alice, carol, group } = setup();
		const { inviteId } = inviteToGroup(getDb(), alice.id, group.id, 'carol');
		const params = { userId: String(alice.id) };
		expect(
			await outcome(() =>
				dmPage.actions.respond(event({ user: carol, params, request: formRequest('/x', { inviteId: String(inviteId), accept: 'true' }) }))
			)
		).toEqual({ kind: 'redirect', status: 303, location: `/groups/${group.id}` });

		const other = createGroup(getDb(), alice.id, 'Other');
		const second = inviteToGroup(getDb(), alice.id, other.id, 'carol').inviteId;
		expect(
			await outcome(() =>
				dmPage.actions.respond(event({ user: carol, params, request: formRequest('/x', { inviteId: String(second), accept: 'false' }) }))
			)
		).toEqual({ kind: 'ok', value: undefined });
	});

	it("respond: can't answer someone else's invite, or one already answered", async () => {
		const { alice, bob, carol, group } = setup();
		const { inviteId } = inviteToGroup(getDb(), alice.id, group.id, 'carol');
		const answer = (user: typeof bob) =>
			outcome(() =>
				dmPage.actions.respond(
					event({ user, params: { userId: String(alice.id) }, request: formRequest('/x', { inviteId: String(inviteId), accept: 'true' }) })
				)
			);
		expect(await answer(bob)).toMatchObject({ kind: 'fail', status: 404, data: { action: 'respond' } });
		await answer(carol);
		expect(await answer(carol)).toMatchObject({ kind: 'fail', status: 409 });
	});
});

describe('GET /files/[id]', () => {
	async function upload(user: ReturnType<typeof makeUser>, params: Record<string, string>, file: File) {
		await okValue(() => channelPage.actions.send(event({ user, params, request: formRequest('/x', { body: '' }, [file]) })));
		return getDb().prepare('SELECT id, stored_name FROM attachments ORDER BY id DESC LIMIT 1').get() as {
			id: number;
			stored_name: string;
		};
	}

	it('serves a file to members, as a download with safe headers', async () => {
		const { alice, bob, params } = setup();
		const { id } = await upload(alice, params, textFile('notes.txt', 'the content'));
		const res = (await okValue(() => files.GET(event({ user: bob, params: { id: String(id) } })))) as Response;
		expect(await res.text()).toBe('the content');
		expect(res.headers.get('content-type')).toBe('application/octet-stream');
		expect(res.headers.get('content-disposition')).toMatch(/^attachment; filename="notes.txt"/);
		expect(res.headers.get('x-content-type-options')).toBe('nosniff');
		expect(res.headers.get('content-security-policy')).toContain('sandbox');
	});

	it('serves an MP3 inline to play in place, with byte ranges for seeking', async () => {
		const { alice, bob, params } = setup();
		// An ID3 tag, then some "audio": enough for the server to recognise an MP3 from its bytes.
		const mp3 = Buffer.concat([Buffer.from('ID3'), Buffer.from([3, 0, 0, 0, 0, 0, 10]), Buffer.alloc(90, 7)]);
		const { id } = await upload(alice, params, new File([mp3], 'song.mp3', { type: 'application/octet-stream' }));
		const [msg] = (await okValue<{ messages: { attachments: { isAudio: boolean; isImage: boolean }[] }[] }>(() =>
			channelPage.load(event({ user: bob, params }))
		)).messages;
		expect(msg.attachments[0]).toMatchObject({ isAudio: true, isImage: false });

		const get = (range?: string) =>
			okValue<Response>(() =>
				files.GET(
					event({
						user: bob,
						params: { id: String(id) },
						request: new Request(`${ORIGIN}/files/${id}`, { headers: range ? { range } : {} })
					})
				)
			);
		const whole = await get();
		expect(whole.status).toBe(200);
		expect(whole.headers.get('content-type')).toBe('audio/mpeg');
		expect(whole.headers.get('content-disposition')).toMatch(/^inline/);
		expect(whole.headers.get('accept-ranges')).toBe('bytes');
		expect(Buffer.from(await whole.arrayBuffer())).toEqual(mp3);

		const part = await get('bytes=0-2');
		expect(part.status).toBe(206);
		expect(part.headers.get('content-range')).toBe(`bytes 0-2/${mp3.length}`);
		expect(part.headers.get('content-length')).toBe('3');
		expect(Buffer.from(await part.arrayBuffer()).toString()).toBe('ID3');

		const tail = await get('bytes=-5');
		expect(tail.status).toBe(206);
		expect(Buffer.from(await tail.arrayBuffer())).toEqual(mp3.subarray(-5));

		const beyond = await get(`bytes=${mp3.length}-`);
		expect(beyond.status).toBe(416);
		expect(beyond.headers.get('content-range')).toBe(`bytes */${mp3.length}`);
	});

	it('marks a PDF for the in-app viewer, but serves it only as a download, in ranges for PDF.js', async () => {
		const { alice, bob, params } = setup();
		// Recognised from its bytes, whatever the browser claimed.
		const pdf = Buffer.from('%PDF-1.7\n%\xe2\xe3\xcf\xd3\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n', 'latin1');
		const { id } = await upload(alice, params, new File([pdf], 'plan.pdf', { type: 'text/plain' }));
		const [msg] = (await okValue<{ messages: { attachments: { isPdf: boolean; isImage: boolean; isAudio: boolean }[] }[] }>(() =>
			channelPage.load(event({ user: bob, params }))
		)).messages;
		expect(msg.attachments[0]).toMatchObject({ isPdf: true, isImage: false, isAudio: false });

		const get = (range?: string) =>
			okValue<Response>(() =>
				files.GET(
					event({
						user: bob,
						params: { id: String(id) },
						request: new Request(`${ORIGIN}/files/${id}`, { headers: range ? { range } : {} })
					})
				)
			);
		const whole = await get();
		expect(whole.headers.get('content-type')).toBe('application/octet-stream');
		expect(whole.headers.get('content-disposition')).toMatch(/^attachment; filename="plan.pdf"/);
		expect(whole.headers.get('content-security-policy')).toContain('sandbox');
		expect(Buffer.from(await whole.arrayBuffer())).toEqual(pdf);
		const part = await get('bytes=0-4');
		expect(part.status).toBe(206);
		expect(Buffer.from(await part.arrayBuffer()).toString()).toBe('%PDF-');

		// Someone who claims PDF for a file that isn't one gets a plain download, with no viewer.
		await upload(alice, params, new File(['not really'], 'fake.pdf', { type: 'application/pdf' }));
		const [, fake] = (await okValue<{ messages: { attachments: { isPdf: boolean }[] }[] }>(() =>
			channelPage.load(event({ user: bob, params }))
		)).messages;
		expect(fake.attachments[0].isPdf).toBe(false);
	});

	it('serves an HTML upload as a download, never as a page', async () => {
		const { alice, params } = setup();
		const { id } = await upload(alice, params, new File(['<script>alert(1)</script>'], 'x.html', { type: 'text/html' }));
		const res = (await okValue(() => files.GET(event({ user: alice, params: { id: String(id) } })))) as Response;
		expect(res.headers.get('content-type')).toBe('application/octet-stream');
		expect(res.headers.get('content-disposition')).toMatch(/^attachment/);
	});

	it('answers 404 to outsiders, for unknown ids, and when the file is gone from disk', async () => {
		const { alice, carol, params } = setup();
		const { id, stored_name } = await upload(alice, params, textFile('a.txt'));
		expect(await outcome(() => files.GET(event({ user: carol, params: { id: String(id) } })))).toMatchObject({
			kind: 'error',
			status: 404
		});
		expect(await outcome(() => files.GET(event({ user: alice, params: { id: '9999' } })))).toMatchObject({
			kind: 'error',
			status: 404
		});
		rmSync(join(getConfig().uploads.directory, stored_name));
		expect(await outcome(() => files.GET(event({ user: alice, params: { id: String(id) } })))).toMatchObject({
			kind: 'error',
			status: 404
		});
	});
});
