import { afterEach, describe, expect, it, vi } from 'vitest';
import { connectRealtime, dispatch, onRealtime, type SocketLike } from './realtime-client';
import { CLOSE_SESSION_ENDED_CODE, type RealtimeEvent } from './realtime-events';

class FakeSocket implements SocketLike {
	onopen: (() => void) | null = null;
	onmessage: ((event: { data: unknown }) => void) | null = null;
	onclose: ((event: { code: number }) => void) | null = null;
	closed = false;
	constructor(readonly url: string) {}
	close() {
		this.closed = true;
	}
}

const mention: RealtimeEvent = { type: 'mention', notice: { id: 1 } as never };

/** A connection with fake sockets and a manual timer queue. */
function harness() {
	const sockets: FakeSocket[] = [];
	const timers: { fn: () => void; ms: number }[] = [];
	const onReconnect = vi.fn();
	const disconnect = connectRealtime({
		onReconnect,
		location: { protocol: 'https:', host: 'chat.example.com' },
		createSocket: (url) => {
			const s = new FakeSocket(url);
			sockets.push(s);
			return s;
		},
		setTimer: (fn, ms) => {
			const t = { fn, ms };
			timers.push(t);
			return t;
		},
		clearTimer: (t) => timers.splice(timers.indexOf(t as never), 1)
	});
	const runTimers = () => timers.splice(0).forEach((t) => t.fn());
	return { sockets, timers, onReconnect, disconnect, runTimers, latest: () => sockets.at(-1)! };
}

const cleanups: (() => void)[] = [];
afterEach(() => cleanups.splice(0).forEach((f) => f()));

describe('onRealtime / dispatch', () => {
	it('delivers events to listeners until they unsubscribe', () => {
		const seen: RealtimeEvent[] = [];
		const off = onRealtime((e) => seen.push(e));
		dispatch(mention);
		off();
		dispatch(mention);
		expect(seen).toEqual([mention]);
	});
	it('keeps going when one listener throws', () => {
		const log = vi.spyOn(console, 'error').mockImplementation(() => {});
		const seen: RealtimeEvent[] = [];
		cleanups.push(
			onRealtime(() => {
				throw new Error('boom');
			}),
			onRealtime((e) => seen.push(e)),
			() => log.mockRestore()
		);
		dispatch(mention);
		expect(seen).toEqual([mention]);
	});
});

describe('connectRealtime', () => {
	it('connects to the page host and passes pushed events to listeners', () => {
		const h = harness();
		cleanups.push(h.disconnect);
		expect(h.latest().url).toBe('wss://chat.example.com/realtime');
		const seen: RealtimeEvent[] = [];
		cleanups.push(onRealtime((e) => seen.push(e)));
		h.latest().onopen!();
		h.latest().onmessage!({ data: JSON.stringify(mention) });
		h.latest().onmessage!({ data: 'garbage' });
		expect(seen).toEqual([mention]);
	});

	it('reconnects with growing delays, and catches up once back', () => {
		const h = harness();
		cleanups.push(h.disconnect);
		h.latest().onopen!();
		expect(h.onReconnect).not.toHaveBeenCalled(); // the first connection isn't a reconnect

		h.latest().onclose!({ code: 1006 });
		expect(h.timers).toHaveLength(1);
		expect(h.timers[0].ms).toBeGreaterThanOrEqual(500); // first retry: 0.5–1s
		expect(h.timers[0].ms).toBeLessThanOrEqual(1000);
		h.runTimers();
		expect(h.sockets).toHaveLength(2);

		h.latest().onclose!({ code: 1006 }); // failed again, without ever opening
		expect(h.timers[0].ms).toBeGreaterThanOrEqual(1000); // second retry: 1–2s
		h.runTimers();
		h.latest().onopen!();
		expect(h.onReconnect).toHaveBeenCalledTimes(1);
	});

	it('stops reconnecting when the session has ended', () => {
		const h = harness();
		cleanups.push(h.disconnect);
		h.latest().onopen!();
		h.latest().onclose!({ code: CLOSE_SESSION_ENDED_CODE });
		expect(h.timers).toEqual([]);
	});

	it('closes for good when disconnected, cancelling a pending retry', () => {
		const h = harness();
		h.latest().onclose!({ code: 1006 });
		expect(h.timers).toHaveLength(1);
		h.disconnect();
		expect(h.timers).toEqual([]);

		const h2 = harness();
		h2.latest().onopen!();
		h2.disconnect();
		expect(h2.latest().closed).toBe(true);
		h2.latest().onclose!({ code: 1000 }); // the close event that follows
		expect(h2.timers).toEqual([]);
	});
});
