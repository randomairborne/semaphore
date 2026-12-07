import { redirect } from '@sveltejs/kit';
import type { Handle } from '@sveltejs/kit/hooks';
import { SESSION_COOKIE, validateSession } from '#lib/server/auth.ts';
import { getDb } from '#lib/server/instance.ts';

const PUBLIC_PATHS = ['/login', '/register'];

export const handle: Handle = async ({ event, resolve }) => {
	const token = event.cookies.get(SESSION_COOKIE) ?? null;
	const user = token ? validateSession(getDb(), token) : null;
	if (token && !user) event.cookies.delete(SESSION_COOKIE, { path: '/' });

	event.locals.user = user;
	event.locals.sessionToken = user ? token : null;

	const isPublic = PUBLIC_PATHS.some((p) => event.url.pathname.startsWith(p));
	if (!user && !isPublic) redirect(303, '/login');
	if (user && isPublic) redirect(303, '/');

	return resolve(event);
};
