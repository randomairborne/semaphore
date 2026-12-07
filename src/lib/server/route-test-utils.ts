/**
 * Helpers for calling SvelteKit route handlers (loads, actions, endpoints) directly in tests.
 * Handlers get a minimal event with just what they use; their result, whether returned or
 * thrown (redirect(), error()), is normalised by `outcome` so tests can assert on it.
 */
import { isActionFailure, isHttpError, isRedirect } from '@sveltejs/kit';
import type { Hub } from './realtime';
import type { Account } from './types';
import type { RealtimeEvent } from '../realtime-events';

/**
 * Listen on the hub as `userId` would from an open tab, recording what gets pushed.
 * Call `stop()` afterwards (the process-wide hub outlives each test).
 */
export function listen(hub: Hub, userId: number) {
	const sent: RealtimeEvent[] = [];
	const client = { readyState: 1, send: (data: string) => void sent.push(JSON.parse(data)) };
	hub.add(userId, client);
	return { sent, stop: () => hub.remove(userId, client) };
}

export const ORIGIN = 'http://localhost:5173';

export interface CookieCall {
	op: 'set' | 'delete';
	name: string;
	value?: string;
	options?: Record<string, unknown>;
}

/** A cookie jar that records what the handler did to it. */
export function fakeCookies(initial: Record<string, string> = {}) {
	const jar = new Map(Object.entries(initial));
	const calls: CookieCall[] = [];
	return {
		jar,
		calls,
		get: (name: string) => jar.get(name),
		getAll: () => [...jar].map(([name, value]) => ({ name, value })),
		set(name: string, value: string, options: Record<string, unknown> = {}) {
			jar.set(name, value);
			calls.push({ op: 'set', name, value, options });
		},
		delete(name: string, options: Record<string, unknown> = {}) {
			jar.delete(name);
			calls.push({ op: 'delete', name, options });
		},
		serialize: () => ''
	};
}

/**
 * A POST form submission. With `files`, it's multipart (as the message composer sends it);
 * otherwise URL-encoded (as a plain form posts).
 */
export function formRequest(
	path: string,
	fields: Record<string, string> = {},
	files: File[] = []
): Request {
	const url = new URL(path, ORIGIN);
	if (files.length === 0) {
		return new Request(url, { method: 'POST', body: new URLSearchParams(fields), headers: { origin: ORIGIN } });
	}
	const body = new FormData();
	for (const [key, value] of Object.entries(fields)) body.append(key, value);
	for (const file of files) body.append('files', file);
	return new Request(url, { method: 'POST', body, headers: { origin: ORIGIN } });
}

export const textFile = (name: string, content = 'hello', type = 'text/plain') => new File([content], name, { type });

/**
 * The event a handler receives. Typed `never` so it can be passed to any handler without
 * building SvelteKit's full RequestEvent; handlers only read the fields given here.
 */
export function event(options: {
	user?: Account | null;
	sessionToken?: string | null;
	params?: Record<string, string>;
	request?: Request;
	url?: string;
	cookies?: ReturnType<typeof fakeCookies>;
	address?: string;
	headers?: Record<string, string>;
}): never {
	const url = new URL(options.url ?? options.request?.url ?? '/', ORIGIN);
	const headers = options.headers ?? {};
	return {
		locals: { user: options.user ?? null, sessionToken: options.sessionToken ?? null },
		params: options.params ?? {},
		request: options.request ?? new Request(url),
		url,
		cookies: options.cookies ?? fakeCookies(),
		getClientAddress: () => options.address ?? '203.0.113.7',
		setHeaders: (h: Record<string, string>) => Object.assign(headers, h)
	} as never;
}

export type Outcome =
	| { kind: 'redirect'; status: number; location: string }
	| { kind: 'error'; status: number; message: string }
	| { kind: 'fail'; status: number; data: Record<string, unknown> }
	| { kind: 'ok'; value: unknown };

/** Run a handler and describe what it did: redirected, errored, failed (an action), or returned. */
export async function outcome(run: () => unknown): Promise<Outcome> {
	try {
		const value = await run();
		if (isActionFailure(value)) return { kind: 'fail', status: value.status, data: value.data as unknown as Record<string, unknown> };
		return { kind: 'ok', value };
	} catch (err) {
		if (isRedirect(err)) return { kind: 'redirect', status: err.status, location: err.location };
		if (isHttpError(err)) return { kind: 'error', status: err.status, message: err.body.message };
		throw err;
	}
}

/** The error message of a failed action (`fail(status, { error })`). */
export function failMessage(result: Outcome): string {
	if (result.kind !== 'fail') throw new Error(`expected the action to fail, but got ${JSON.stringify(result)}`);
	return String(result.data.error);
}

/** `outcome`, expecting the handler to have returned normally; gives back what it returned. */
export async function okValue<T = Record<string, unknown>>(run: () => unknown): Promise<T> {
	const result = await outcome(run);
	if (result.kind !== 'ok') throw new Error(`expected the handler to return, but got ${JSON.stringify(result)}`);
	return result.value as T;
}
