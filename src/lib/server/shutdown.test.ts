import { createServer, request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { SESSION_COOKIE, createSession } from './auth';
import { CLOSE_GOING_AWAY, startRealtime, stopRealtime } from './realtime';
import { forwardUpgrades } from './realtime-bridge';
import { SHUTDOWN_SIGNALS, createShutdown, installShutdown, setAppShutdown, type AppShutdown } from './shutdown';
import { makeUser, testDb } from './test-utils';

const quiet = { info: () => {}, error: () => {} };

let server: Server | undefined;
afterEach(async () => {
	setAppShutdown(null);
	stopRealtime();
	if (server?.listening) await new Promise((resolve) => server!.close(resolve));
	server = undefined;
});

/** A real HTTP server; `slowMs` delays responses to /slow, `/hang` never answers. */
async function listen(slowMs = 0) {
	server = createServer((req, res) => {
		if (req.url === '/hang') return; // never responds
		setTimeout(() => res.end('done'), req.url === '/slow' ? slowMs : 0);
	});
	await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
	return { server, port: (server.address() as AddressInfo).port };
}

/** GET a path; resolves to the body, or to 'closed' if the connection was cut. */
const get = (port: number, path: string) =>
	new Promise<string>((resolve) => {
		const req = request({ host: '127.0.0.1', port, path, agent: false }, (res) => {
			let body = '';
			res.on('data', (c) => (body += c));
			res.on('end', () => resolve(body));
			res.on('error', () => resolve('closed'));
		});
		req.on('error', () => resolve('closed'));
		req.end();
	});

/** App hooks that record when each step ran. */
function recordingApp(steps: string[], overrides: Partial<AppShutdown> = {}): AppShutdown {
	return {
		stopAccepting: () => void steps.push('stop accepting'),
		close: () => void steps.push('close database'),
		...overrides
	};
}

describe('createShutdown', () => {
	it('stops live work, lets requests finish, then closes the database and exits 0', async () => {
		const { server, port } = await listen(150);
		const steps: string[] = [];
		setAppShutdown(recordingApp(steps));
		const exit = vi.fn((code: number) => void steps.push(`exit ${code}`));
		const inFlight = get(port, '/slow');
		await new Promise((r) => setTimeout(r, 30)); // the request is under way
		const shutdown = createShutdown(server, { log: quiet, exit });
		const done = shutdown('SIGTERM');
		expect(await inFlight).toBe('done'); // not cut off
		expect(await done).toBe(0);
		expect(steps).toEqual(['stop accepting', 'close database', 'exit 0']);
		expect(server.listening).toBe(false);
	});

	it('refuses new connections once shutting down', async () => {
		const { server, port } = await listen();
		setAppShutdown(recordingApp([]));
		await createShutdown(server, { log: quiet, exit: () => {} })('SIGINT');
		expect(await get(port, '/')).toBe('closed');
	});

	it('cuts off requests that are still open after the grace period', async () => {
		const { server, port } = await listen();
		const steps: string[] = [];
		setAppShutdown(recordingApp(steps));
		const hung = get(port, '/hang');
		await new Promise((r) => setTimeout(r, 30));
		const info = vi.fn();
		const code = await createShutdown(server, { log: { info, error: () => {} }, exit: () => {}, graceMs: 60 })('SIGTERM');
		expect(await hung).toBe('closed');
		expect(code).toBe(0);
		expect(steps).toEqual(['stop accepting', 'close database']);
		expect(info).toHaveBeenCalledWith(expect.stringContaining('still open after 0.06s'));
	});

	it('exits 1 (still closing what it can) when a step fails', async () => {
		const { server } = await listen();
		const steps: string[] = [];
		const error = vi.fn();
		setAppShutdown(
			recordingApp(steps, {
				stopAccepting: () => {
					throw new Error('socket trouble');
				}
			})
		);
		const exit = vi.fn();
		expect(await createShutdown(server, { log: { info: () => {}, error }, exit })('SIGQUIT')).toBe(1);
		expect(steps).toEqual(['close database']); // the database is still closed
		expect(exit).toHaveBeenCalledWith(1);
		expect(error).toHaveBeenCalledWith(expect.stringContaining('stopping live connections'), expect.any(Error));
	});

	it('runs once, however many times it is asked', async () => {
		const { server } = await listen();
		const steps: string[] = [];
		setAppShutdown(recordingApp(steps));
		const exit = vi.fn();
		const shutdown = createShutdown(server, { log: quiet, exit });
		const [a, b] = [shutdown('SIGTERM'), shutdown('SIGINT')];
		expect(a).toBe(b);
		await a;
		expect(steps).toEqual(['stop accepting', 'close database']);
		expect(exit).toHaveBeenCalledOnce();
	});

	it('still shuts the server down when the app registered nothing', async () => {
		const { server } = await listen();
		expect(await createShutdown(server, { log: quiet, exit: () => {} })('SIGTERM')).toBe(0);
		expect(server.listening).toBe(false);
	});
});

describe('installShutdown', () => {
	function fakeProcess() {
		const handlers = new Map<string, (() => void)[]>();
		return {
			handlers,
			on: (signal: string, fn: () => void) => void handlers.set(signal, [...(handlers.get(signal) ?? []), fn]),
			removeAllListeners: (signal: string) => void handlers.delete(signal),
			send: (signal: string) => handlers.get(signal)?.forEach((fn) => fn())
		};
	}

	it('handles SIGINT, SIGTERM and SIGQUIT, replacing handlers already there (the adapter’s)', async () => {
		const { server } = await listen();
		const signals = fakeProcess();
		const adapters = vi.fn();
		signals.on('SIGTERM', adapters);
		signals.on('SIGINT', adapters);
		installShutdown(server, { signals, log: quiet, exit: () => {} });
		expect([...signals.handlers.keys()].sort()).toEqual([...SHUTDOWN_SIGNALS].sort());
		for (const s of SHUTDOWN_SIGNALS) expect(signals.handlers.get(s)).toHaveLength(1);
		signals.send('SIGTERM');
		expect(adapters).not.toHaveBeenCalled();
	});

	it('shuts down on the first signal; a second one exits at once', async () => {
		const { server } = await listen();
		const signals = fakeProcess();
		const steps: string[] = [];
		setAppShutdown(recordingApp(steps, { stopAccepting: () => new Promise((r) => setTimeout(() => r(steps.push('stop accepting')), 50)) }));
		const exit = vi.fn((code: number) => void steps.push(`exit ${code}`));
		const shutdown = installShutdown(server, { signals, log: quiet, exit });
		signals.send('SIGQUIT');
		signals.send('SIGINT'); // impatient: again while shutting down
		expect(steps).toEqual(['exit 1']);
		await shutdown('SIGQUIT'); // the same run, finishing
		expect(steps).toEqual(['exit 1', 'stop accepting', 'close database', 'exit 0']);
	});
});

describe('with live-update sockets open', () => {
	it('closes them politely (1001, so browsers reconnect) instead of waiting for them', async () => {
		const db = testDb();
		const ada = makeUser(db, 'ada');
		const { server, port } = await listen();
		forwardUpgrades(server, 'reject');
		startRealtime({ getDb: () => db, origin: null });
		setAppShutdown({ stopAccepting: () => stopRealtime(true), close: () => db.close() });
		const ws = new WebSocket(`ws://127.0.0.1:${port}/realtime`, {
			origin: `http://127.0.0.1:${port}`,
			headers: { cookie: `${SESSION_COOKIE}=${createSession(db, ada.id)}` }
		});
		await new Promise((resolve) => ws.once('open', resolve));
		const closed = new Promise<number>((resolve) => ws.once('close', (code) => resolve(code)));
		const started = Date.now();
		expect(await createShutdown(server, { log: quiet, exit: () => {} })('SIGTERM')).toBe(0);
		expect(await closed).toBe(CLOSE_GOING_AWAY);
		expect(Date.now() - started).toBeLessThan(2000); // not held open by the socket
	});
});
