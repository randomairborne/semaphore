import { redirect } from '@sveltejs/kit';
import type { Handle, ServerInit } from '@sveltejs/kit/hooks';
import { building } from '$app/env';
import { SESSION_COOKIE, validateSession } from '#lib/server/auth.ts';
import { startBackupSchedule } from '#lib/server/backup.ts';
import { getConfig, getDb } from '#lib/server/instance.ts';
import { accessRedirect } from '#lib/server/routing.ts';

/** Runs once when the server starts: open the database (applying migrations) and start backups. */
export const init: ServerInit = () => {
	if (building) return;
	const config = getConfig();
	getDb();
	console.info(`[semaphore] config: ${config.source ?? 'defaults (no config.toml found)'}`);
	console.info(`[semaphore] database: ${config.database.path}`);
	if (config.backup.enabled) {
		const { directory, intervalHours, keep } = config.backup;
		console.info(`[backup] every ${intervalHours}h to ${directory}, keeping ${keep || 'all'}`);
		startBackupSchedule(getDb, config.backup);
	} else {
		console.info('[backup] disabled in config');
	}
};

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
