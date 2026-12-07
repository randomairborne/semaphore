import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { SESSION_COOKIE, createSession, deleteSession } from './auth';
import { createGroup, inviteToGroup, listChannels, postMessage, removeMember, respondToInvite, sendDirectMessage } from './chat';
import type { DB } from './db';
import {
	Hub,
	createUpgradeHandler,
	getHub,
	startRealtime,
	stopRealtime,
	originAllowed,
	publishChannelMessage,
	publishDirectMessage,
	readCookie,
	socketOrigin,
	type Client
} from './realtime';
import { forwardUpgrades, setUpgradeHandler } from './realtime-bridge';
import { makeUser, testDb } from './test-utils';
import { CLOSE_SESSION_ENDED_CODE, type RealtimeEvent } from '../realtime-events';

/** A socket stand-in that records what it was sent. */
class FakeClient implements Client {
	readyState = 1;
	sent: RealtimeEvent[] = [];
	send(data: string) {
		this.sent.push(JSON.parse(data));
	}
}

describe('Hub', () => {
	it('sends to every open socket of the given users, once each', () => {
		const hub = new Hub();
		const [a1, a2, b, c] = [new FakeClient(), new FakeClient(), new FakeClient(), new FakeClient()];
		hub.add(1, a1);
		hub.add(1, a2);
		hub.add(2, b);
		hub.add(3, c);
		const event: RealtimeEvent = { type: 'mention', notice: { id: 1 } as never };
		expect(hub.send([1, 2, 1, 99], event)).toBe(3);
		expect(a1.sent).toEqual([event]);
		expect(a2.sent).toEqual([event]);
		expect(b.sent).toEqual([event]);
		expect(c.sent).toEqual([]);
	});
	it('skips sockets that are not open, and survives one that throws', () => {
		const hub = new Hub();
		const closing = Object.assign(new FakeClient(), { readyState: 2 });
		const broken: Client = {
			readyState: 1,
			send() {
				throw new Error('gone');
			}
		};
		const fine = new FakeClient();
		hub.add(1, closing);
		hub.add(1, broken);
		hub.add(1, fine);
		expect(hub.send([1], { type: 'mention', notice: {} as never })).toBe(1);
		expect(closing.sent).toEqual([]);
		expect(fine.sent).toHaveLength(1);
	});
	it('forgets removed sockets and counts what is left', () => {
		const hub = new Hub();
		const [a, b] = [new FakeClient(), new FakeClient()];
		hub.add(1, a);
		hub.add(1, b);
		hub.add(2, new FakeClient());
		expect(hub.count()).toBe(3);
		hub.remove(1, a);
		expect(hub.count(1)).toBe(1);
		hub.remove(1, b);
		hub.remove(1, b); // twice is harmless
		expect(hub.count(1)).toBe(0);
		expect(hub.count()).toBe(1);
		expect(hub.send([1], { type: 'mention', notice: {} as never })).toBe(0);
	});
});

describe('readCookie', () => {
	it.each([
		[undefined, null],
		['', null],
		['session=abc', 'abc'],
		['theme=dark; session=abc; other=1', 'abc'],
		['xsession=nope; session=yes', 'yes'],
		['session=a%2Bb', 'a+b'],
		['session=%E0%A4%A', '%E0%A4%A'],
		['other=1', null]
	])('%j → %j', (header, expected) => {
		expect(readCookie(header, 'session')).toBe(expected);
	});
});

describe('originAllowed', () => {
	it('requires an exact match with the configured origin', () => {
		expect(originAllowed('https://chat.example.com', 'anything', 'https://chat.example.com')).toBe(true);
		expect(originAllowed('https://evil.example.com', 'chat.example.com', 'https://chat.example.com')).toBe(false);
		expect(originAllowed('http://chat.example.com', 'chat.example.com', 'https://chat.example.com')).toBe(false);
	});
	it('otherwise requires the page to come from the requested host', () => {
		expect(originAllowed('http://localhost:5173', 'localhost:5173', null)).toBe(true);
		expect(originAllowed('http://evil.test', 'localhost:5173', null)).toBe(false);
		expect(originAllowed('http://sub.localhost:5173', 'localhost:5173', null)).toBe(false);
	});
	it('refuses a missing or malformed origin', () => {
		expect(originAllowed(undefined, 'localhost:5173', null)).toBe(false);
		expect(originAllowed('null', 'localhost:5173', null)).toBe(false);
		expect(originAllowed('http://localhost:5173', undefined, null)).toBe(false);
	});
});

describe('socketOrigin', () => {
	it('uses [server] origin in production', () => {
		expect(socketOrigin('https://chat.example.com', false)).toBe('https://chat.example.com');
		expect(socketOrigin(null, false)).toBeNull();
	});
	it('ignores it under vite dev, like SvelteKit does for forms', () => {
		// e.g. origin = "http://localhost:3000" in config.toml while the dev server is on :5173
		expect(socketOrigin('http://localhost:3000', true)).toBeNull();
		expect(originAllowed('http://localhost:5173', 'localhost:5173', socketOrigin('http://localhost:3000', true))).toBe(true);
	});
});

function groupSetup() {
	const db = testDb();
	const alice = makeUser(db, 'rt_alice');
	const bob = makeUser(db, 'rt_bob');
	const carol = makeUser(db, 'rt_carol'); // not in the group
	const group = createGroup(db, alice.id, 'Crew');
	respondToInvite(db, bob.id, inviteToGroup(db, alice.id, group.id, 'rt_bob').inviteId, true);
	const [general] = listChannels(db, group.id, alice.id);
	const hub = new Hub();
	const clients = { alice: new FakeClient(), bob: new FakeClient(), carol: new FakeClient() };
	hub.add(alice.id, clients.alice);
	hub.add(bob.id, clients.bob);
	hub.add(carol.id, clients.carol);
	return { db, hub, alice, bob, carol, group, general, clients };
}

describe('publishChannelMessage', () => {
	it('pushes the message to group members only', () => {
		const { db, hub, alice, group, general, clients } = groupSetup();
		const id = postMessage(db, alice.id, group.id, general.id, 'hello crew');
		publishChannelMessage(db, hub, id);
		for (const member of [clients.alice, clients.bob]) {
			expect(member.sent).toEqual([
				{
					type: 'channel-message',
					groupId: group.id,
					channelId: general.id,
					message: expect.objectContaining({ id, body: 'hello crew', author: { id: alice.id, displayName: 'rt_alice', avatar: null } })
				}
			]);
		}
		expect(clients.carol.sent).toEqual([]);
		expect(JSON.stringify(clients.bob.sent)).not.toMatch(/@example\.com|"email"/);
	});
	it('also sends a mention to the person mentioned', () => {
		const { db, hub, alice, group, general, clients } = groupSetup();
		const id = postMessage(db, alice.id, group.id, general.id, 'hey @rt_bob and @rt_carol');
		publishChannelMessage(db, hub, id);
		expect(clients.bob.sent.map((e) => e.type)).toEqual(['channel-message', 'mention']);
		expect(clients.bob.sent[1]).toMatchObject({ type: 'mention', notice: { messageId: id, channelName: 'general' } });
		expect(clients.alice.sent.map((e) => e.type)).toEqual(['channel-message']);
		expect(clients.carol.sent).toEqual([]);
	});
	it('stops reaching someone the moment they are removed from the group', () => {
		const { db, hub, alice, bob, group, general, clients } = groupSetup();
		removeMember(db, alice.id, group.id, bob.id);
		publishChannelMessage(db, hub, postMessage(db, alice.id, group.id, general.id, 'after'));
		expect(clients.bob.sent).toEqual([]);
	});
	it('logs instead of throwing if the message cannot be found', () => {
		const { db, hub } = groupSetup();
		const log = vi.spyOn(console, 'error').mockImplementation(() => {});
		expect(() => publishChannelMessage(db, hub, 99999)).not.toThrow();
		expect(log).toHaveBeenCalled();
		log.mockRestore();
	});
});

describe('publishDirectMessage', () => {
	it('pushes the message to both participants only', () => {
		const { db, hub, alice, carol, clients } = groupSetup();
		const id = sendDirectMessage(db, carol.id, alice.id, 'hi alice');
		publishDirectMessage(db, hub, id);
		const expected = {
			type: 'direct-message',
			senderId: carol.id,
			recipientId: alice.id,
			// Who it's from, for the recipient's notification: name and picture, never email.
			sender: { id: carol.id, handle: 'rt_carol', displayName: 'rt_carol', avatar: null },
			message: expect.objectContaining({ id, body: 'hi alice', senderId: carol.id, invite: null })
		};
		expect(clients.carol.sent).toEqual([expected]);
		expect(clients.alice.sent).toEqual([expected]);
		expect(JSON.stringify(clients.alice.sent)).not.toMatch(/@example\.com|"email"/);
		expect(clients.bob.sent).toEqual([]);
	});
	it('pushes an invite with its card details', () => {
		const { db, hub, alice, group, clients, carol } = groupSetup();
		const { directMessageId } = inviteToGroup(db, alice.id, group.id, 'rt_carol');
		publishDirectMessage(db, hub, directMessageId);
		expect(clients.carol.sent[0]).toMatchObject({
			type: 'direct-message',
			recipientId: carol.id,
			message: { invite: { groupId: group.id, groupName: 'Crew', status: 'pending' } }
		});
	});
	it('logs instead of throwing if the message cannot be found', () => {
		const { db, hub } = groupSetup();
		const log = vi.spyOn(console, 'error').mockImplementation(() => {});
		expect(() => publishDirectMessage(db, hub, 99999)).not.toThrow();
		log.mockRestore();
	});
});

// ---- real sockets over a real HTTP server --------------------------------------

describe('the /realtime endpoint', () => {
	let server: Server | undefined;
	let stop: (() => void) | undefined;
	const sockets: WebSocket[] = [];

	afterEach(async () => {
		for (const ws of sockets.splice(0)) ws.terminate();
		stop?.();
		setUpgradeHandler(null);
		if (server) await new Promise((resolve) => server!.close(resolve));
		server = stop = undefined;
	});

	async function start(db: DB, options: { origin?: string | null; heartbeatMs?: number; getDb?: () => DB } = {}) {
		const hub = new Hub();
		const realtime = createUpgradeHandler({
			getDb: options.getDb ?? (() => db),
			hub,
			origin: options.origin ?? null,
			heartbeatMs: options.heartbeatMs
		});
		stop = realtime.close;
		setUpgradeHandler(realtime.handle);
		server = createServer((_req, res) => res.end('ok'));
		forwardUpgrades(server, 'reject');
		await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
		const { port } = server.address() as AddressInfo;
		return { hub, base: `127.0.0.1:${port}` };
	}

	/** Connect; resolves to the open socket, or to the HTTP status the upgrade was refused with. */
	function connect(base: string, opts: { token?: string; origin?: string; path?: string; autoPong?: boolean } = {}) {
		const ws = new WebSocket(`ws://${base}${opts.path ?? '/realtime'}`, {
			origin: opts.origin ?? `http://${base}`,
			headers: opts.token ? { cookie: `${SESSION_COOKIE}=${opts.token}` } : {},
			autoPong: opts.autoPong ?? true
		});
		sockets.push(ws);
		return new Promise<WebSocket | number>((resolve, reject) => {
			ws.once('open', () => resolve(ws));
			ws.once('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0));
			ws.once('error', reject);
		});
	}

	const nextEvent = (ws: WebSocket) =>
		new Promise<RealtimeEvent>((resolve) => ws.once('message', (data) => resolve(JSON.parse(String(data)))));

	it('delivers pushed events to a logged-in socket', async () => {
		const db = testDb();
		const alice = makeUser(db, 'ws_alice');
		const bob = makeUser(db, 'ws_bob');
		const { hub, base } = await start(db);
		const ws = await connect(base, { token: createSession(db, alice.id) });
		expect(ws).toBeInstanceOf(WebSocket);
		expect(hub.count(alice.id)).toBe(1);

		const received = nextEvent(ws as WebSocket);
		publishDirectMessage(db, hub, sendDirectMessage(db, bob.id, alice.id, 'live!'));
		expect(await received).toMatchObject({ type: 'direct-message', message: { body: 'live!' } });
	});

	it('forgets a socket once it closes', async () => {
		const db = testDb();
		const alice = makeUser(db, 'ws_alice');
		const { hub, base } = await start(db);
		const ws = (await connect(base, { token: createSession(db, alice.id) })) as WebSocket;
		ws.close();
		await vi.waitFor(() => expect(hub.count(alice.id)).toBe(0));
	});

	it('refuses anyone not logged in', async () => {
		const db = testDb();
		const { hub, base } = await start(db);
		expect(await connect(base)).toBe(401);
		expect(await connect(base, { token: 'not-a-real-token' })).toBe(401);
		expect(hub.count()).toBe(0);
	});

	it('refuses pages from another origin, even with a valid session', async () => {
		const db = testDb();
		const alice = makeUser(db, 'ws_alice');
		const { base } = await start(db);
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		expect(await connect(base, { token: createSession(db, alice.id), origin: 'http://evil.test' })).toBe(403);
		expect(await connect(base, { token: createSession(db, alice.id), origin: 'http://evil.test' })).toBe(403);
		// Logged (so a misconfigured origin is visible), but only once per origin.
		expect(warn).toHaveBeenCalledTimes(1);
		expect(warn.mock.calls[0][0]).toContain('http://evil.test');
		warn.mockRestore();
	});

	it('checks against [server] origin when it is configured', async () => {
		const db = testDb();
		const alice = makeUser(db, 'ws_alice');
		const { base } = await start(db, { origin: 'https://chat.example.com' });
		const token = createSession(db, alice.id);
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		expect(await connect(base, { token })).toBe(403);
		warn.mockRestore();
		expect(await connect(base, { token, origin: 'https://chat.example.com' })).toBeInstanceOf(WebSocket);
	});

	it('refuses upgrades on other paths', async () => {
		const db = testDb();
		const alice = makeUser(db, 'ws_alice');
		const { base } = await start(db);
		expect(await connect(base, { token: createSession(db, alice.id), path: '/elsewhere' })).toBe(404);
	});

	it('answers 503 until the app has registered its handler', async () => {
		const db = testDb();
		const { base } = await start(db);
		setUpgradeHandler(null);
		expect(await connect(base)).toBe(503);
	});

	it('closes the socket when its session ends (logging out elsewhere)', async () => {
		const db = testDb();
		const alice = makeUser(db, 'ws_alice');
		const { hub, base } = await start(db, { heartbeatMs: 20 });
		const token = createSession(db, alice.id);
		const ws = (await connect(base, { token })) as WebSocket;
		const closed = new Promise<number>((resolve) => ws.once('close', (code) => resolve(code)));
		deleteSession(db, token);
		expect(await closed).toBe(CLOSE_SESSION_ENDED_CODE);
		await vi.waitFor(() => expect(hub.count()).toBe(0));
	});

	it('keeps a healthy socket open across heartbeats', async () => {
		const db = testDb();
		const alice = makeUser(db, 'ws_alice');
		const { hub, base } = await start(db, { heartbeatMs: 10 });
		const ws = (await connect(base, { token: createSession(db, alice.id) })) as WebSocket;
		// Wait for several pings to have been answered.
		let pings = 0;
		await new Promise<void>((resolve) => ws.on('ping', () => ++pings === 3 && resolve()));
		expect(ws.readyState).toBe(WebSocket.OPEN);
		expect(hub.count(alice.id)).toBe(1);
	});

	it('drops a socket that stops answering pings (a vanished phone, a dead proxy)', async () => {
		const db = testDb();
		const alice = makeUser(db, 'ws_alice');
		const { hub, base } = await start(db, { heartbeatMs: 10 });
		const ws = (await connect(base, { token: createSession(db, alice.id), autoPong: false })) as WebSocket;
		await new Promise((resolve) => ws.once('close', resolve));
		await vi.waitFor(() => expect(hub.count()).toBe(0));
	});

	it('keeps sockets open if the database fails during a heartbeat', async () => {
		const db = testDb();
		const alice = makeUser(db, 'ws_alice');
		let broken = false;
		const getDb = () => {
			if (broken) throw new Error('database is locked');
			return db;
		};
		const { hub, base } = await start(db, { heartbeatMs: 10, getDb });
		const ws = (await connect(base, { token: createSession(db, alice.id) })) as WebSocket;
		broken = true;
		let pings = 0;
		await new Promise<void>((resolve) => ws.on('ping', () => ++pings === 3 && resolve()));
		expect(ws.readyState).toBe(WebSocket.OPEN);
		expect(hub.count(alice.id)).toBe(1);
	});

	it('answers 503 (so the client retries) if the session check fails', async () => {
		const db = testDb();
		const alice = makeUser(db, 'ws_alice');
		const token = createSession(db, alice.id);
		const log = vi.spyOn(console, 'error').mockImplementation(() => {});
		const { base } = await start(db, {
			getDb: () => {
				throw new Error('database is locked');
			}
		});
		expect(await connect(base, { token })).toBe(503);
		expect(log).toHaveBeenCalled();
		log.mockRestore();
	});
});

describe('getHub / startRealtime / stopRealtime', () => {
	afterEach(() => stopRealtime());

	it('getHub is one hub for the whole process', () => {
		expect(getHub()).toBe(getHub());
	});

	it('startRealtime registers the handler; starting again replaces it, dropping the old sockets', async () => {
		const db = testDb();
		const alice = makeUser(db, 'ws_alice');
		const token = createSession(db, alice.id);
		const server = createServer();
		forwardUpgrades(server, 'reject');
		await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
		const { port } = server.address() as AddressInfo;
		const open = () =>
			new Promise<WebSocket | number>((resolve) => {
				const ws = new WebSocket(`ws://127.0.0.1:${port}/realtime`, {
					origin: `http://127.0.0.1:${port}`,
					headers: { cookie: `${SESSION_COOKIE}=${token}` }
				});
				ws.once('open', () => resolve(ws));
				ws.once('unexpected-response', (_q, res) => resolve(res.statusCode ?? 0));
			});
		try {
			startRealtime({ getDb: () => db, origin: null });
			const first = (await open()) as WebSocket;
			expect(getHub().count(alice.id)).toBe(1);

			const closed = new Promise((resolve) => first.once('close', resolve));
			startRealtime({ getDb: () => db, origin: null }); // e.g. a dev-server reload
			await closed;
			const second = (await open()) as WebSocket;
			expect(second.readyState).toBe(WebSocket.OPEN);
			second.terminate();

			stopRealtime();
			expect(await open()).toBe(503);
		} finally {
			await new Promise((resolve) => server.close(resolve));
		}
	});
});
