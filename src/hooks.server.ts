import { redirect } from '@sveltejs/kit';
import type { Handle, ServerInit } from '@sveltejs/kit/hooks';
import { building, dev } from '$app/env';
import { SESSION_COOKIE, validateSession } from '#lib/server/auth.ts';
import { startBackupSchedule } from '#lib/server/backup.ts';
import { unwritableFolderMessage } from '#lib/server/db.ts';
import { closeDb, getConfig, getDb } from '#lib/server/instance.ts';
import { socketOrigin, startRealtime, stopRealtime } from '#lib/server/realtime.ts';
import { setAppShutdown } from '#lib/server/shutdown.ts';
import { accessRedirect } from '#lib/server/routing.ts';
import { sweepOrphanUploads } from '#lib/server/uploads.ts';
import { startExpirySweeper } from '#lib/server/disappearing.ts';
import { formatBytes } from '#lib/files.ts';
import { accessSync, constants, mkdirSync } from 'node:fs';

/** Runs once when the server starts: open the database (applying migrations) and start backups. */
export const init: ServerInit = () => {
	if (building) return;
	const config = getConfig();
	getDb();
	console.info(`[semaphore] config: ${config.source ?? 'defaults (no config.toml found)'}`);
	console.info(`[semaphore] database: ${config.database.path}`);
	const { uploads } = config;
	if (uploads.enabled) {
		try {
			mkdirSync(uploads.directory, { recursive: true });
			accessSync(uploads.directory, constants.W_OK);
		} catch (err) {
			const code = (err as NodeJS.ErrnoException).code ?? String(err);
			throw new Error(
				`${unwritableFolderMessage('[uploads] directory', uploads.directory, code)} Or set [uploads] enabled = false.`,
				{ cause: err }
			);
		}
		console.info(`[uploads] up to ${formatBytes(uploads.maxFileBytes)} per file, stored in ${uploads.directory}`);
	} else {
		console.info('[uploads] disabled in config (existing files are still served)');
	}
	// Leftovers from crashes or interrupted uploads that no message refers to.
	const swept = sweepOrphanUploads(getDb(), uploads.directory);
	if (swept.length) console.info(`[uploads] removed ${swept.length} unreferenced file(s)`);
	// Disappearing messages: delete expired ones (and their files) now and every 30 seconds.
	sweeper = startExpirySweeper(getDb, uploads.directory);
	// Live updates: server.ts (or Vite in dev) forwards /realtime WebSocket upgrades to this.
	startRealtime({ getDb, origin: socketOrigin(config.server.origin, dev) });
	if (config.backup.enabled) {
		const { directory, intervalHours, keep } = config.backup;
		// Checked now, so an unwritable backup folder stops startup instead of failing quietly later.
		try {
			mkdirSync(directory, { recursive: true });
			accessSync(directory, constants.W_OK);
		} catch (err) {
			const code = (err as NodeJS.ErrnoException).code ?? String(err);
			throw new Error(
				`${unwritableFolderMessage('[backup] directory', directory, code)} Or set [backup] enabled = false.`,
				{ cause: err }
			);
		}
		console.info(`[backup] every ${intervalHours}h to ${directory}, keeping ${keep || 'all'}`);
		backups = startBackupSchedule(getDb, config.backup);
	} else {
		console.info('[backup] disabled in config');
	}

	// What server.ts's shutdown (on SIGINT/SIGTERM/SIGQUIT) asks of the app; see shutdown.ts.
	setAppShutdown({
		async stopAccepting() {
			stopRealtime(true); // live sockets close politely, so browsers reconnect after a restart
			sweeper?.stop();
			await backups?.stop(); // and a backup that's under way finishes first
		},
		close: closeDb
	});
};

/** The backup schedule, if backups are on, so shutdown can stop it. */
let backups: { stop: () => Promise<void> } | undefined;
/** The disappearing-messages sweeper, so shutdown can stop it. */
let sweeper: { stop: () => void } | undefined;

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
