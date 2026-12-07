import type { Cookies } from '@sveltejs/kit';
import { dev } from '$app/env';
import { SESSION_COOKIE, SESSION_TTL_MS } from './auth';

export function setSessionCookie(cookies: Cookies, token: string) {
	cookies.set(SESSION_COOKIE, token, {
		path: '/',
		httpOnly: true,
		sameSite: 'lax',
		secure: !dev,
		maxAge: SESSION_TTL_MS / 1000
	});
}
