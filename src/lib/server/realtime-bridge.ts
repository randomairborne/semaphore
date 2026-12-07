/**
 * Connects the HTTP server to the app's WebSocket handler.
 *
 * The socket handler lives inside the SvelteKit app (it needs the database and sessions), but
 * the HTTP server belongs to whoever started the app: server.ts in production (the Node
 * adapter's server) or Vite under `npm run dev`. Those load this file separately from the app
 * bundle, so the two sides meet through a global: the app registers its handler in `init`
 * (hooks.server.ts), and the server forwards `/realtime` upgrades to it.
 *
 * Run directly by Node from server.ts, so: no imports beyond node built-ins, explicit `.ts`
 * extensions, and only TypeScript that type-stripping can run.
 */
import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';

export const REALTIME_PATH = '/realtime';

export type UpgradeHandler = (req: IncomingMessage, socket: Duplex, head: Buffer) => void;

const HANDLER = Symbol.for('semaphore.realtime.upgrade');
const slot = globalThis as { [HANDLER]?: UpgradeHandler };

/** Called by the app once it's ready to accept sockets (null to stop). */
export function setUpgradeHandler(handler: UpgradeHandler | null): void {
	if (handler) slot[HANDLER] = handler;
	else delete slot[HANDLER];
}

/** Whether a request target (path plus optional query) is the realtime endpoint. */
export function isRealtimePath(url: string | undefined): boolean {
	return !!url && url.split('?', 1)[0] === REALTIME_PATH;
}

/** Answer an upgrade request with a plain HTTP error and hang up. */
export function rejectUpgrade(socket: Duplex, status: number, reason: string): void {
	if (socket.destroyed) return;
	socket.end(`HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}

/**
 * Handle one `upgrade` event. Requests for other paths are refused (`others: 'reject'`), or left
 * for another listener (`'ignore'`, for Vite, whose hot-reload socket shares the server).
 */
export function routeUpgrade(
	req: IncomingMessage,
	socket: Duplex,
	head: Buffer,
	others: 'reject' | 'ignore'
): void {
	if (!isRealtimePath(req.url)) {
		if (others === 'reject') rejectUpgrade(socket, 404, 'Not Found');
		return;
	}
	const handler = slot[HANDLER];
	// Only before the app has started (under `vite dev`, the app starts on the first request).
	if (!handler) return rejectUpgrade(socket, 503, 'Service Unavailable');
	handler(req, socket, head);
}

/** Send the server's WebSocket upgrades for `/realtime` to the app. */
export function forwardUpgrades(server: Server, others: 'reject' | 'ignore'): void {
	server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
		// An error on a socket nobody has taken over yet would otherwise crash the process.
		socket.on('error', () => socket.destroy());
		routeUpgrade(req, socket, head, others);
	});
}
