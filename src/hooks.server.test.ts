/** The server hooks: startup checks (`init`) and the per-request session + access policy (`handle`). */
import { existsSync, mkdirSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SESSION_COOKIE, createSession } from '#lib/server/auth.ts';
import { event, fakeCookies, outcome } from '#lib/server/route-test-utils.ts';
import { disposeInstance, freshInstance, getDb } from '#lib/server/test-instance.ts';
import { makeUser } from '#lib/server/test-utils.ts';

const env = vi.hoisted(() => ({ dev: false, building: false }));
const startRealtime = vi.hoisted(() => vi.fn());
const startBackupSchedule = vi.hoisted(() => vi.fn());

vi.mock('$app/env', () => env);
vi.mock('#lib/server/instance.ts', () => import('#lib/server/test-instance.ts'));
vi.mock('#lib/server/realtime.ts', async (original) => ({ ...(await original<object>()), startRealtime }));
vi.mock('#lib/server/backup.ts', () => ({ startBackupSchedule }));

const { handle, init } = await import('./hooks.server');

beforeEach(() => {
	env.dev = false;
	env.building = false;
	startRealtime.mockClear();
	startBackupSchedule.mockClear();
	vi.spyOn(console, 'info').mockImplementation(() => {});
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	freshInstance();
});
afterEach(() => {
	vi.restoreAllMocks();
	disposeInstance();
});

describe('handle', () => {
	/** Run the hook for a request to `path`; returns what happened and what the page would have seen. */
	async function request(path: string, cookies = fakeCookies()) {
		const ev = event({ url: path, cookies }) as unknown as { locals: { user: unknown; sessionToken: unknown } };
		const resolve = vi.fn(async () => new Response('page'));
		const result = await outcome(() => handle({ event: ev as never, resolve }));
		return { result, resolved: resolve.mock.calls.length > 0, locals: ev.locals, cookies };
	}

	it('puts the logged-in account and its token on locals', async () => {
		const ada = makeUser(getDb(), 'ada');
		const token = createSession(getDb(), ada.id);
		const { resolved, locals } = await request('/groups/1', fakeCookies({ [SESSION_COOKIE]: token }));
		expect(resolved).toBe(true);
		expect(locals).toEqual({ user: ada, sessionToken: token });
	});

	it('clears a stale session cookie and treats the visitor as a guest', async () => {
		const { locals, cookies, result } = await request('/', fakeCookies({ [SESSION_COOKIE]: 'expired-or-forged' }));
		expect(locals).toEqual({ user: null, sessionToken: null });
		expect(cookies.calls).toEqual([{ op: 'delete', name: SESSION_COOKIE, options: { path: '/' } }]);
		expect(result.kind).toBe('ok');
	});

	it('sends guests to log in from members-only pages', async () => {
		const { result, resolved } = await request('/groups/1/channels/2');
		expect(result).toEqual({ kind: 'redirect', status: 303, location: '/login' });
		expect(resolved).toBe(false);
	});

	it('lets guests see the landing page, invite links and the login page', async () => {
		for (const path of ['/', '/invite/abc', '/login', '/register']) {
			expect((await request(path)).resolved).toBe(true);
		}
	});

	it('never redirects /api requests (endpoints answer 401 themselves)', async () => {
		expect((await request('/api/group-order')).resolved).toBe(true);
	});

	it('sends logged-in visitors away from login/register, to the invite they carried', async () => {
		const ada = makeUser(getDb(), 'ada');
		const cookies = () => fakeCookies({ [SESSION_COOKIE]: createSession(getDb(), ada.id) });
		expect((await request('/login', cookies())).result).toEqual({ kind: 'redirect', status: 303, location: '/' });
		const token = 'A'.repeat(22);
		expect((await request(`/register?invite=${token}`, cookies())).result).toMatchObject({
			kind: 'redirect',
			location: `/invite/${token}`
		});
	});
});

describe('init', () => {
	it('creates the uploads folder, and sweeps old orphaned uploads but keeps fresh ones', () => {
		const { config } = freshInstance((c) => (c.uploads.directory = join(c.uploads.directory, 'nested')));
		mkdirSync(config.uploads.directory, { recursive: true });
		const old = join(config.uploads.directory, 'a'.repeat(32));
		const fresh = join(config.uploads.directory, 'b'.repeat(32));
		const unrelated = join(config.uploads.directory, 'README.txt');
		for (const f of [old, fresh, unrelated]) writeFileSync(f, 'x');
		const twoHoursAgo = (Date.now() - 2 * 60 * 60 * 1000) / 1000;
		utimesSync(old, twoHoursAgo, twoHoursAgo);
		utimesSync(unrelated, twoHoursAgo, twoHoursAgo);

		init();
		expect(existsSync(old)).toBe(false);
		expect(existsSync(fresh)).toBe(true);
		expect(existsSync(unrelated)).toBe(true);
	});

	/** Point [uploads] directory below a plain file, where no folder can be created. */
	function unusableUploadsFolder() {
		const { dir, config } = freshInstance();
		const notAFolder = join(dir, 'file');
		writeFileSync(notAFolder, 'x');
		config.uploads.directory = join(notAFolder, 'uploads');
		return config;
	}

	it('fails loudly, naming the setting, when the uploads folder is unusable', () => {
		unusableUploadsFolder();
		expect(() => init()).toThrow(/\[uploads\] directory: can't write to .*chown.*\[uploads\] enabled = false/s);
	});

	it('fails loudly at startup when the backup folder is unusable (not at the first backup)', () => {
		const config = unusableUploadsFolder();
		config.uploads.enabled = false;
		config.backup.enabled = true;
		config.backup.directory = config.uploads.directory; // under a plain file: can't be created
		expect(() => init()).toThrow(/\[backup\] directory: can't write to .*\[backup\] enabled = false/s);
		expect(startBackupSchedule).not.toHaveBeenCalled();
	});

	it('does not need the uploads folder when uploads are disabled', () => {
		unusableUploadsFolder().uploads.enabled = false;
		expect(() => init()).not.toThrow();
	});

	it('starts realtime with [server] origin in production, but not under vite dev', () => {
		freshInstance((c) => (c.server.origin = 'https://chat.example.com'));
		init();
		expect(startRealtime).toHaveBeenCalledWith(expect.objectContaining({ origin: 'https://chat.example.com' }));
		env.dev = true;
		init();
		expect(startRealtime).toHaveBeenLastCalledWith(expect.objectContaining({ origin: null }));
	});

	it('starts the backup schedule only when backups are enabled', () => {
		init();
		expect(startBackupSchedule).not.toHaveBeenCalled();
		freshInstance((c) => (c.backup.enabled = true));
		init();
		expect(startBackupSchedule).toHaveBeenCalledWith(expect.any(Function), expect.objectContaining({ enabled: true }));
	});

	it('does nothing while building', () => {
		env.building = true;
		init();
		expect(startRealtime).not.toHaveBeenCalled();
	});
});
