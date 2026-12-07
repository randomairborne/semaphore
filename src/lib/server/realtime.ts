/**
 * Live updates over WebSockets (path /realtime).
 *
 * Each logged-in browser tab holds one socket. The server pushes new channel messages, direct
 * messages and @mentions to the people allowed to see them, right after they're saved. Clients
 * never send anything meaningful; the socket is one-way in practice.
 *
 * One process (§1 of docs/DESIGN.md), so the registry of open sockets is an in-memory map.
 * Recipients are worked out from the database at the moment of sending, so someone removed from
 * a group stops receiving its messages immediately, without touching their socket.
 */
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';
import { SESSION_COOKIE, findPublicUserById, validateSession } from './auth';
import { getChannelMessage, getDirectMessage, memberIds } from './chat';
import type { DB } from './db';
import { mentionNoticesForMessage } from './mentions';
import { getChannelPin } from './pins';
import { rejectUpgrade, setUpgradeHandler, type UpgradeHandler } from './realtime-bridge';
import type { Account, PublicUser } from './types';
import { CLOSE_SESSION_ENDED_CODE, type RealtimeEvent } from '../realtime-events';

/** The part of a socket the hub needs (a `ws` WebSocket, or a fake in tests). */
export interface Client {
	readonly readyState: number;
	send(data: string): void;
}

const OPEN = 1;

/** Open sockets, by user. A user may have several (one per tab or device). */
export class Hub {
	#byUser = new Map<number, Set<Client>>();

	add(userId: number, client: Client): void {
		let set = this.#byUser.get(userId);
		if (!set) this.#byUser.set(userId, (set = new Set()));
		set.add(client);
	}

	remove(userId: number, client: Client): void {
		const set = this.#byUser.get(userId);
		if (!set) return;
		set.delete(client);
		if (set.size === 0) this.#byUser.delete(userId);
	}

	/** Open sockets for one user, or for everyone if no user is given. */
	count(userId?: number): number {
		if (userId !== undefined) return this.#byUser.get(userId)?.size ?? 0;
		let n = 0;
		for (const set of this.#byUser.values()) n += set.size;
		return n;
	}

	/** Send the event to every open socket of the given users. Returns how many got it. */
	send(userIds: Iterable<number>, event: RealtimeEvent): number {
		const data = JSON.stringify(event);
		let sent = 0;
		for (const userId of new Set(userIds)) {
			for (const client of this.#byUser.get(userId) ?? []) {
				if (client.readyState !== OPEN) continue;
				try {
					client.send(data);
					sent++;
				} catch {
					// A socket closing mid-send; its close handler removes it.
				}
			}
		}
		return sent;
	}
}

const HUB = Symbol.for('semaphore.realtime.hub');

/** The process-wide hub. Kept on a global so dev-server module reloads keep the open sockets. */
export function getHub(): Hub {
	const g = globalThis as { [HUB]?: Hub };
	return (g[HUB] ??= new Hub());
}

// ---- publishing -------------------------------------------------------------
//
// Called by actions after the write has committed. A failure here must never fail the action
// (the message is already saved; people see it on their next load), so errors are only logged.

/** Push a just-posted channel message to the group's members, and notify anyone it mentions. */
export function publishChannelMessage(db: DB, hub: Hub, messageId: number): void {
	try {
		const { groupId, channelId, message } = getChannelMessage(db, messageId);
		hub.send(memberIds(db, groupId), { type: 'channel-message', groupId, channelId, message });
		for (const { userId, notice } of mentionNoticesForMessage(db, messageId)) {
			hub.send([userId], { type: 'mention', notice });
		}
	} catch (err) {
		console.error('[realtime] could not push channel message', messageId, err);
	}
}

/** Push a just-sent direct message (or DM invite) to both people in the conversation. */
export function publishDirectMessage(db: DB, hub: Hub, directMessageId: number): void {
	try {
		const { senderId, recipientId, message } = getDirectMessage(db, directMessageId);
		// Who sent it (name and picture, never email), so the recipient's browser can notify them.
		const sender = findPublicUserById(db, senderId);
		if (!sender) throw new Error(`sender ${senderId} not found`);
		hub.send([senderId, recipientId], { type: 'direct-message', senderId, recipientId, sender, message });
	} catch (err) {
		console.error('[realtime] could not push direct message', directMessageId, err);
	}
}

/**
 * Push a channel's pin after it was set or cleared, so the pinned bar updates live for everyone in
 * the group. `pin` is null when it was cleared.
 */
export function publishChannelPin(db: DB, hub: Hub, groupId: number, channelId: number): void {
	try {
		const pin = getChannelPin(db, channelId);
		hub.send(memberIds(db, groupId), { type: 'channel-pin', groupId, channelId, pin });
	} catch (err) {
		console.error('[realtime] could not push channel pin', channelId, err);
	}
}

/** Tell the group that how long new messages in a channel last has changed. */
export function publishChannelDisappear(
	db: DB,
	hub: Hub,
	groupId: number,
	channelId: number,
	disappearAfter: number | null
): void {
	try {
		hub.send(memberIds(db, groupId), { type: 'channel-disappear', groupId, channelId, disappearAfter });
	} catch (err) {
		console.error('[realtime] could not push channel setting', channelId, err);
	}
}

/** Tell both people in a conversation that `by` changed how long its new messages last. */
export function publishDmDisappear(hub: Hub, by: PublicUser, otherId: number, disappearAfter: number | null): void {
	hub.send([by.id, otherId], { type: 'dm-disappear', userIds: [by.id, otherId], by, disappearAfter });
}

// ---- accepting sockets ----------------------------------------------------------

/** The value of one cookie from a `Cookie` header, or null. */
export function readCookie(header: string | undefined, name: string): string | null {
	if (!header) return null;
	for (const part of header.split(';')) {
		const eq = part.indexOf('=');
		if (eq === -1 || part.slice(0, eq).trim() !== name) continue;
		const value = part.slice(eq + 1).trim();
		try {
			return decodeURIComponent(value);
		} catch {
			return value;
		}
	}
	return null;
}

/**
 * Whether a socket may be opened from this page origin. WebSockets aren't bound by the
 * same-origin policy, and the SameSite=Lax session cookie still goes along from pages on other
 * origins of the same site (another subdomain, say), so without this check such a page could
 * listen in on a logged-in visitor's messages. With `[server] origin` configured it must match
 * exactly; otherwise the page must come from the host the request was sent to.
 */
export function originAllowed(origin: string | undefined, host: string | undefined, configured: string | null): boolean {
	if (!origin) return false;
	if (configured) return origin === configured;
	try {
		return !!host && new URL(origin).host === host;
	} catch {
		return false;
	}
}

/**
 * The origin sockets must come from. Under `vite dev`, SvelteKit ignores `[server] origin` and
 * trusts the request's own host (the dev server's port is rarely the configured one), so the
 * socket does the same; in production the configured origin applies, as it does for forms.
 */
export function socketOrigin(configured: string | null, dev: boolean): string | null {
	return dev ? null : configured;
}

export const HEARTBEAT_MS = 30_000;

/** Refused origins already logged, so a misconfiguration is visible without flooding the log. */
const loggedOrigins = new Set<string>();

function warnRefusedOrigin(origin: string | undefined, expected: string | null, host: string | undefined): void {
	const key = String(origin);
	if (loggedOrigins.has(key) || loggedOrigins.size >= 20) return;
	loggedOrigins.add(key);
	console.warn(
		`[realtime] refused a socket from origin ${key}: expected ${expected ?? `a page on ${host}`}` +
			(expected ? ' (set [server] origin to the URL people use to open Semaphore)' : '')
	);
}

/**
 * The upgrade handler for /realtime: checks the origin and session cookie, then registers the
 * socket with the hub. Every `HEARTBEAT_MS` it pings each socket (dropping ones that didn't answer
 * the previous ping, and keeping proxies from timing idle sockets out) and re-checks its session,
 * so logging out elsewhere closes it.
 */
export function createUpgradeHandler(options: {
	getDb: () => DB;
	hub: Hub;
	origin: string | null;
	heartbeatMs?: number;
}): { handle: UpgradeHandler; close: () => void } {
	const { getDb, hub, origin } = options;
	const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 });
	const sockets = new Map<WebSocket, { user: Account; token: string; alive: boolean }>();

	const heartbeat = setInterval(() => {
		for (const [ws, state] of sockets) {
			if (!state.alive) {
				ws.terminate();
				continue;
			}
			let stillValid: boolean;
			try {
				stillValid = validateSession(getDb(), state.token)?.id === state.user.id;
			} catch {
				stillValid = true; // a database hiccup isn't a reason to drop everyone
			}
			if (!stillValid) {
				ws.close(CLOSE_SESSION_ENDED_CODE, 'Session ended');
				continue;
			}
			state.alive = false;
			ws.ping();
		}
	}, options.heartbeatMs ?? HEARTBEAT_MS);
	heartbeat.unref();

	const handle: UpgradeHandler = (req: IncomingMessage, socket: Duplex, head: Buffer) => {
		if (!originAllowed(req.headers.origin, req.headers.host, origin)) {
			warnRefusedOrigin(req.headers.origin, origin, req.headers.host);
			return rejectUpgrade(socket, 403, 'Forbidden');
		}
		const token = readCookie(req.headers.cookie, SESSION_COOKIE);
		let user: Account | null = null;
		try {
			user = token ? validateSession(getDb(), token) : null;
		} catch (err) {
			console.error('[realtime] session check failed', err);
			return rejectUpgrade(socket, 503, 'Service Unavailable');
		}
		if (!user || !token) return rejectUpgrade(socket, 401, 'Unauthorized');

		const account = user;
		wss.handleUpgrade(req, socket, head, (ws) => {
			const state = { user: account, token, alive: true };
			sockets.set(ws, state);
			hub.add(account.id, ws);
			ws.on('pong', () => (state.alive = true));
			ws.on('error', () => ws.terminate());
			ws.on('close', () => {
				sockets.delete(ws);
				hub.remove(account.id, ws);
			});
		});
	};

	return {
		handle,
		/**
		 * Stop. With `goingAway` (server shutdown), each socket gets a proper close frame, code 1001,
		 * so the browser knows to reconnect later; any that don't finish closing within 2 s are cut off.
		 */
		close(goingAway = false) {
			clearInterval(heartbeat);
			for (const ws of sockets.keys()) {
				if (!goingAway) {
					ws.terminate();
					continue;
				}
				ws.close(CLOSE_GOING_AWAY, 'Server shutting down');
				setTimeout(() => ws.terminate(), 2000).unref();
			}
			wss.close();
		}
	};
}

/** WebSocket close code for "the server is going away" (shutdown); clients reconnect. */
export const CLOSE_GOING_AWAY = 1001;

const RUNNING = Symbol.for('semaphore.realtime.running');

/**
 * Start accepting sockets (from hooks.server.ts `init`). Replaces a previous instance, which only
 * happens when the dev server reloads the app; its sockets are dropped and their clients reconnect.
 */
export function startRealtime(options: { getDb: () => DB; origin: string | null }): void {
	stopRealtime();
	const running = createUpgradeHandler({ ...options, hub: getHub() });
	(globalThis as { [RUNNING]?: { close: (goingAway?: boolean) => void } })[RUNNING] = running;
	setUpgradeHandler(running.handle);
}

/**
 * Stop accepting sockets and close the open ones: politely (close code 1001, so browsers
 * reconnect) when `goingAway`, as at server shutdown.
 */
export function stopRealtime(goingAway = false): void {
	const g = globalThis as { [RUNNING]?: { close: (goingAway?: boolean) => void } };
	g[RUNNING]?.close(goingAway);
	delete g[RUNNING];
	setUpgradeHandler(null);
}
