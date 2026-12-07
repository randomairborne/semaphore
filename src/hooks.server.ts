import { redirect } from '@sveltejs/kit';
import type { Handle } from '@sveltejs/kit/hooks';
import { SESSION_COOKIE, validateSession } from '#lib/server/auth.ts';
import { getDb } from '#lib/server/instance.ts';
import { accessRedirect } from '#lib/server/routing.ts';

export const handle: Handle = async ({ event, resolve }) => {
	const token = event.cookies.get(SESSION_COOKIE) ?? null;
	const user = token ? validateSession(getDb(), token) : null;
	if (token && !user) event.cookies.delete(SESSION_COOKIE, { path: '/' });

	event.locals.user = user;
	event.locals.sessionToken = user ? token : null;

	const target = accessRedirect(event.url.pathname, !!user, event.url.searchParams.get('invite'));
	if (target) redirect(303, target);

	return resolve(event);
};
