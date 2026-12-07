import { describe, expect, it } from 'vitest';
import { isActionFailure, isHttpError, isRedirect } from '@sveltejs/kit';
import { failFrom, formString, isSameOrigin, orError, parseId, requireUser, safeRedirectPath } from './http';
import { ChatError } from './types';

function catchErr(fn: () => unknown): unknown {
	try {
		fn();
	} catch (e) {
		return e;
	}
	throw new Error('expected throw');
}

describe('parseId', () => {
	it('parses positive integers', () => expect(parseId('42')).toBe(42));
	it.each(['0', '-1', '1.5', 'abc', ''])('404s on %j', (v) => {
		const e = catchErr(() => parseId(v));
		expect(isHttpError(e, 404)).toBe(true);
	});
});

describe('orError', () => {
	it('returns the value on success', () => expect(orError(() => 1)).toBe(1));
	it('maps ChatError to an HttpError with the same status', () => {
		const e = catchErr(() => orError(() => { throw new ChatError(403, 'nope'); }));
		expect(isHttpError(e, 403)).toBe(true);
	});
	it('rethrows other errors untouched', () => {
		const boom = new Error('boom');
		expect(catchErr(() => orError(() => { throw boom; }))).toBe(boom);
	});
});

describe('failFrom', () => {
	it('maps ChatError to an ActionFailure carrying the message', () => {
		const r = failFrom(new ChatError(400, 'bad'), { email: 'x' });
		expect(isActionFailure(r)).toBe(true);
		expect(r).toMatchObject({ status: 400, data: { error: 'bad', email: 'x' } });
	});
	it('rethrows other errors', () => {
		expect(() => failFrom(new Error('boom'))).toThrow('boom');
	});
});

describe('formString', () => {
	it('returns strings and blanks out missing/file values', () => {
		const fd = new FormData();
		fd.set('a', 'hello');
		fd.set('f', new Blob(['x']));
		expect(formString(fd, 'a')).toBe('hello');
		expect(formString(fd, 'missing')).toBe('');
		expect(formString(fd, 'f')).toBe('');
	});
});

describe('safeRedirectPath', () => {
	const prefix = '/groups/1';
	it('allows the prefix itself and paths beneath it', () => {
		expect(safeRedirectPath('/groups/1', prefix, '/x')).toBe('/groups/1');
		expect(safeRedirectPath('/groups/1/channels/2', prefix, '/x')).toBe('/groups/1/channels/2');
	});
	it.each(['/groups/10', '/dm/1', '//evil.com/groups/1', 'https://evil.com', '/\\evil.com', ''])(
		'falls back for %j',
		(target) => expect(safeRedirectPath(target, prefix, '/x')).toBe('/x')
	);
});

describe('isSameOrigin', () => {
	const app = 'https://chat.example.com';
	it('accepts requests from the app itself', () => expect(isSameOrigin(app, app)).toBe(true));
	it.each([
		['another site', 'https://evil.example'],
		['a lookalike', 'https://chat.example.com.evil.example'],
		['plain http', 'http://chat.example.com'],
		['another port', 'https://chat.example.com:8443'],
		['"null" (sandboxed pages)', 'null'],
		['no header at all', null]
	])('refuses %s', (_, origin) => expect(isSameOrigin(origin, app)).toBe(false));
});

describe('requireUser', () => {
	it('returns the account when logged in', () => {
		const user = { id: 1, email: 'a@b.co', handle: 'a', displayName: 'A', avatar: null };
		expect(requireUser(user)).toBe(user);
	});
	it('redirects guests to /login', () => {
		const e = catchErr(() => requireUser(null));
		expect(isRedirect(e) && e.location).toBe('/login');
	});
});
