import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { REALTIME_PATH, isRealtimePath, rejectUpgrade, routeUpgrade, setUpgradeHandler } from './realtime-bridge';
import { REALTIME_PATH as CLIENT_PATH } from '../realtime-events';

const fakeSocket = () => ({ destroyed: false, end: vi.fn() }) as unknown as Duplex & { end: ReturnType<typeof vi.fn> };
const request = (url: string) => ({ url }) as IncomingMessage;
const head = Buffer.alloc(0);

afterEach(() => setUpgradeHandler(null));

describe('realtime bridge', () => {
	it('uses the same path as the browser', () => {
		expect(REALTIME_PATH).toBe(CLIENT_PATH);
	});

	it.each([
		['/realtime', true],
		['/realtime?x=1', true],
		['/realtime/', false],
		['/realtimex', false],
		['/', false],
		[undefined, false]
	])('isRealtimePath(%j) is %j', (url, expected) => {
		expect(isRealtimePath(url)).toBe(expected);
	});

	it('hands /realtime upgrades to the registered handler', () => {
		const handler = vi.fn();
		setUpgradeHandler(handler);
		const socket = fakeSocket();
		const req = request('/realtime');
		routeUpgrade(req, socket, head, 'reject');
		expect(handler).toHaveBeenCalledWith(req, socket, head);
		expect(socket.end).not.toHaveBeenCalled();
	});

	it('answers 503 before the app has registered a handler', () => {
		const socket = fakeSocket();
		routeUpgrade(request('/realtime'), socket, head, 'reject');
		expect(socket.end).toHaveBeenCalledWith(expect.stringMatching(/^HTTP\/1\.1 503 /));
	});

	it('refuses other paths, or leaves them to other listeners (Vite)', () => {
		const handler = vi.fn();
		setUpgradeHandler(handler);
		const refused = fakeSocket();
		routeUpgrade(request('/other'), refused, head, 'reject');
		expect(refused.end).toHaveBeenCalledWith(expect.stringMatching(/^HTTP\/1\.1 404 /));

		const ignored = fakeSocket();
		routeUpgrade(request('/vite-hmr'), ignored, head, 'ignore');
		expect(ignored.end).not.toHaveBeenCalled();
		expect(handler).not.toHaveBeenCalled();
	});

	it('does not write to a socket that is already gone', () => {
		const socket = Object.assign(fakeSocket(), { destroyed: true });
		rejectUpgrade(socket, 400, 'Bad Request');
		expect(socket.end).not.toHaveBeenCalled();
	});
});
