/**
 * Graceful shutdown on SIGINT, SIGTERM or SIGQUIT.
 *
 * server.ts owns the HTTP server, so it installs this; the app (hooks.server.ts) registers what
 * it needs to do through a global slot (as with realtime-bridge.ts), since the two are loaded
 * separately. In order:
 *   1. stop accepting connections, and close idle keep-alive ones;
 *   2. the app stops long-lived work: live-update sockets close (code 1001, so browsers reconnect
 *      once the server is back) and backups stop, waiting for one already under way;
 *   3. wait for in-flight requests, up to `graceMs` (then close what's left), so an upload or a
 *      message being sent isn't cut off;
 *   4. the app closes the database cleanly; then the process exits (1 if cleanup failed).
 * A second signal while shutting down exits at once.
 *
 * Run directly by Node from server.ts, so: no imports beyond node built-ins, explicit `.ts`
 * extensions, and only TypeScript that type-stripping can run.
 */
import type { Server } from 'node:http';

export const SHUTDOWN_SIGNALS = ['SIGINT', 'SIGTERM', 'SIGQUIT'] as const;
export type ShutdownSignal = (typeof SHUTDOWN_SIGNALS)[number];

/**
 * How long in-flight requests get to finish. Docker sends SIGKILL 10 s after SIGTERM by default,
 * so this leaves time to close the database before that.
 */
export const SHUTDOWN_GRACE_MS = 8_000;

/** The app's part of shutting down, registered by hooks.server.ts `init`. */
export interface AppShutdown {
	/** Stop long-lived work that would hold the server open: live sockets, backups. */
	stopAccepting(): unknown;
	/** After the last request has finished: close the database. */
	close(): unknown;
}

const SLOT = Symbol.for('semaphore.shutdown');
const slot = globalThis as { [SLOT]?: AppShutdown };

export function setAppShutdown(app: AppShutdown | null): void {
	if (app) slot[SLOT] = app;
	else delete slot[SLOT];
}

interface Log {
	info(message: string): void;
	error(message: string, err?: unknown): void;
}

export interface ShutdownOptions {
	graceMs?: number;
	log?: Log;
	exit?: (code: number) => void;
}

/** The shutdown sequence for `server`. Calling it again returns the same promise (it runs once). */
export function createShutdown(server: Server, options: ShutdownOptions = {}): (reason: string) => Promise<number> {
	const { graceMs = SHUTDOWN_GRACE_MS, log = console, exit = (code: number) => process.exit(code) } = options;
	let started: Promise<number> | null = null;

	return (reason) => {
		started ??= (async () => {
			log.info(`[semaphore] ${reason}: shutting down`);
			let code = 0;
			const app = slot[SLOT];
			const closed = new Promise<void>((resolve) => server.close(() => resolve()));
			server.closeIdleConnections();
			try {
				await app?.stopAccepting();
			} catch (err) {
				code = 1;
				log.error('[semaphore] shutdown: stopping live connections and backups failed', err);
			}
			const force = setTimeout(() => {
				log.info(`[semaphore] requests still open after ${graceMs / 1000}s; closing them`);
				server.closeAllConnections();
			}, graceMs);
			force.unref();
			await closed;
			clearTimeout(force);
			try {
				await app?.close();
			} catch (err) {
				code = 1;
				log.error('[semaphore] shutdown: closing the database failed', err);
			}
			log.info(code === 0 ? '[semaphore] shut down cleanly' : '[semaphore] shut down, with errors (see above)');
			exit(code);
			return code;
		})();
		return started;
	};
}

/** Minimal view of `process` for installing handlers (a fake in tests). */
interface SignalSource {
	on(signal: ShutdownSignal, listener: () => void): unknown;
	removeAllListeners(signal: ShutdownSignal): unknown;
}

/**
 * Handle SIGINT, SIGTERM and SIGQUIT with `createShutdown`, replacing any handlers already
 * installed (the Node adapter adds its own for SIGINT/SIGTERM, which know nothing about sockets
 * or the database). A second signal exits immediately.
 */
export function installShutdown(
	server: Server,
	options: ShutdownOptions & { signals?: SignalSource } = {}
): (reason: string) => Promise<number> {
	const { signals = process, log = console, exit = (code: number) => process.exit(code) } = options;
	const shutdown = createShutdown(server, { ...options, log, exit });
	let received = 0;
	for (const signal of SHUTDOWN_SIGNALS) {
		signals.removeAllListeners(signal);
		signals.on(signal, () => {
			if (++received > 1) {
				log.info(`[semaphore] ${signal} again: exiting now`);
				exit(1);
				return;
			}
			void shutdown(signal);
		});
	}
	return shutdown;
}
