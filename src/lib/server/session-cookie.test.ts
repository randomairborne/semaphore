import { describe, expect, it, vi } from 'vitest';
import { SESSION_COOKIE, SESSION_TTL_MS } from './auth';
import { fakeCookies } from './route-test-utils';

const env = vi.hoisted(() => ({ dev: false }));
vi.mock('$app/env', () => env);
const { setSessionCookie } = await import('./session-cookie');

describe('setSessionCookie', () => {
	it('sets a site-wide, httpOnly, SameSite=Lax, Secure cookie lasting as long as the session', () => {
		const cookies = fakeCookies();
		setSessionCookie(cookies as never, 'tok');
		expect(cookies.calls).toEqual([
			{
				op: 'set',
				name: SESSION_COOKIE,
				value: 'tok',
				options: { path: '/', httpOnly: true, sameSite: 'lax', secure: true, maxAge: SESSION_TTL_MS / 1000 }
			}
		]);
	});

	it('drops Secure only under vite dev (plain http://localhost)', () => {
		env.dev = true;
		const cookies = fakeCookies();
		setSessionCookie(cookies as never, 'tok');
		expect(cookies.calls[0].options).toMatchObject({ secure: false, httpOnly: true });
		env.dev = false;
	});
});
