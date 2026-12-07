/**
 * The browser's end of the /realtime socket: one connection per tab, opened by the root layout,
 * reconnecting with backoff whenever it drops. Pages subscribe with `onRealtime`.
 *
 * There is no fallback poll. While the socket is down nothing updates live; once it's back,
 * `onReconnect` lets the layout reload the page's data to catch up on what was missed.
 */
import { CLOSE_SESSION_ENDED_CODE, parseEvent, realtimeUrl, reconnectDelay, type RealtimeEvent } from './realtime-events';

type Listener = (event: RealtimeEvent) => void;

const listeners = new Set<Listener>();

/** Receive every pushed event until the returned function is called. */
export function onRealtime(listener: Listener): () => void {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

/** Deliver an event to the current listeners (exported for tests). */
export function dispatch(event: RealtimeEvent): void {
	for (const listener of [...listeners]) {
		try {
			listener(event);
		} catch (err) {
			console.error('[realtime] listener failed', err);
		}
	}
}

/** The bits of the browser `WebSocket` used here, so tests can pass a fake. */
export interface SocketLike {
	onopen: (() => void) | null;
	onmessage: ((event: { data: unknown }) => void) | null;
	onclose: ((event: { code: number }) => void) | null;
	close(): void;
}

export interface ConnectOptions {
	/** Called when the socket comes back after a drop (not on the first connection). */
	onReconnect?: () => void;
	location?: { protocol: string; host: string };
	createSocket?: (url: string) => SocketLike;
	setTimer?: (fn: () => void, ms: number) => unknown;
	clearTimer?: (timer: unknown) => void;
}

/** Open the socket and keep it open. Returns a function that closes it for good. */
export function connectRealtime(options: ConnectOptions = {}): () => void {
	const {
		onReconnect,
		location = globalThis.location,
		createSocket = (url) => new WebSocket(url) as unknown as SocketLike,
		setTimer = (fn, ms) => setTimeout(fn, ms),
		clearTimer = (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>)
	} = options;
	const url = realtimeUrl(location);
	let socket: SocketLike | null = null;
	let timer: unknown = null;
	let attempt = 0;
	let connectedBefore = false;
	let stopped = false;

	const open = () => {
		timer = null;
		const current = createSocket(url);
		socket = current;
		current.onopen = () => {
			attempt = 0;
			if (connectedBefore) onReconnect?.();
			connectedBefore = true;
		};
		current.onmessage = (message) => {
			const event = parseEvent(message.data);
			if (event) dispatch(event);
		};
		current.onclose = ({ code }) => {
			if (socket !== current) return;
			socket = null;
			// Logged out (here or in another tab): the next page load goes to the login page.
			if (stopped || code === CLOSE_SESSION_ENDED_CODE) return;
			timer = setTimer(open, reconnectDelay(attempt++));
		};
	};

	open();
	return () => {
		stopped = true;
		if (timer !== null) clearTimer(timer);
		socket?.close();
		socket = null;
	};
}
