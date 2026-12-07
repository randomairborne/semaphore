import { error, fail, redirect } from '@sveltejs/kit';
import type { Account } from './types';
import { ChatError } from './types';

/** Parse a route param as a positive integer id, or 404. */
export function parseId(value: string): number {
	const n = Number(value);
	if (!Number.isInteger(n) || n <= 0) error(404, 'Not found');
	return n;
}

/** Run domain logic inside a load function, mapping ChatError to an HTTP error page. */
export function orError<T>(fn: () => T): T {
	try {
		return fn();
	} catch (err) {
		if (err instanceof ChatError) error(err.status, err.message);
		throw err;
	}
}

/** Use in a form action's `catch`: turns ChatError into `fail(status, { error })`, rethrows anything else. */
export function failFrom<const E extends Record<string, unknown> = {}>(err: unknown, extra: E = {} as E) {
	if (err instanceof ChatError) return fail(err.status, { error: err.message, ...extra });
	throw err;
}

export function formString(data: FormData, key: string): string {
	const v = data.get(key);
	return typeof v === 'string' ? v : '';
}

/**
 * Only follow a client-supplied redirect target if it's a same-site path under `prefix`
 * (blocks open redirects such as `//evil.com` or `https://...`).
 */
export function safeRedirectPath(target: string, prefix: string, fallback: string): string {
	if (!target.startsWith('/') || target.startsWith('//') || target.includes('\\')) return fallback;
	return target === prefix || target.startsWith(`${prefix}/`) ? target : fallback;
}

/**
 * True if a state-changing request comes from Semaphore's own pages. SvelteKit checks this
 * for form submissions only, so JSON endpoints must check it themselves. Browsers always
 * send Origin on cross-site requests and on same-site non-GET fetches; a missing one fails.
 */
export function isSameOrigin(originHeader: string | null, appOrigin: string): boolean {
	return originHeader !== null && originHeader === appOrigin;
}

/** For actions on pages guests can also see: the logged-in account, or a redirect to /login. */
export function requireUser(user: Account | null): Account {
	if (!user) redirect(303, '/login');
	return user;
}
