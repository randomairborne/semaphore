/** Login, signup, logout and settings, called the way SvelteKit calls them. */
import { readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SESSION_COOKIE, createSession, findPublicUserById, validateSession } from '#lib/server/auth.ts';
import { createGroup } from '#lib/server/chat.ts';
import { createInviteLink } from '#lib/server/invite-links.ts';
import { ORIGIN, event, failMessage, fakeCookies, formRequest, okValue, outcome } from '#lib/server/route-test-utils.ts';
import { disposeInstance, freshInstance, getConfig, getDb } from '#lib/server/test-instance.ts';
import { TEST_PASSWORD, makeUser } from '#lib/server/test-utils.ts';
import * as login from './login/+page.server';
import * as logout from './logout/+page.server';
import * as register from './register/+page.server';
import * as settings from './settings/+page.server';
import * as avatar from './avatars/[name]/+server';
import * as exportRoute from './settings/export/+server';

vi.mock('$app/env', () => ({ dev: false, building: false }));
vi.mock('#lib/server/instance.ts', () => import('#lib/server/test-instance.ts'));

beforeEach(() => freshInstance());
afterEach(disposeInstance);

/** An invite link to a fresh group, for the "came from an invite" flows. */
function inviteLink() {
	const owner = makeUser(getDb(), 'owner');
	const group = createGroup(getDb(), owner.id, 'Crew');
	return { group, token: createInviteLink(getDb(), owner.id, group.id).token };
}

describe('POST /login', () => {
	const submit = (fields: Record<string, string>, cookies = fakeCookies(), address?: string, headers?: Record<string, string>) =>
		outcome(() => login.actions.default(event({ request: formRequest('/login', fields), cookies, address, headers })));

	it('logs in: sets a secure, httpOnly session cookie for a real session, and goes home', async () => {
		const ada = makeUser(getDb(), 'ada');
		const cookies = fakeCookies();
		expect(await submit({ email: 'ADA@example.com', password: TEST_PASSWORD }, cookies)).toEqual({
			kind: 'redirect',
			status: 303,
			location: '/'
		});
		const [call] = cookies.calls;
		expect(call).toMatchObject({ op: 'set', name: SESSION_COOKIE });
		expect(call.options).toMatchObject({ path: '/', httpOnly: true, sameSite: 'lax', secure: true });
		expect(validateSession(getDb(), call.value!)?.id).toBe(ada.id);
	});

	it('continues to the invite the visitor came from', async () => {
		makeUser(getDb(), 'ada');
		const { token } = inviteLink();
		const result = await submit({ email: 'ada@example.com', password: TEST_PASSWORD, invite: token });
		expect(result).toMatchObject({ kind: 'redirect', location: `/invite/${token}` });
	});

	it('ignores a malformed invite instead of redirecting somewhere odd', async () => {
		makeUser(getDb(), 'ada');
		const result = await submit({ email: 'ada@example.com', password: TEST_PASSWORD, invite: '//evil.example' });
		expect(result).toMatchObject({ kind: 'redirect', location: '/' });
	});

	it('refuses a wrong password with the same message as an unknown email, keeping the email', async () => {
		makeUser(getDb(), 'ada');
		const wrong = await submit({ email: 'ada@example.com', password: 'nope-nope' });
		const unknown = await submit({ email: 'who@example.com', password: 'nope-nope' });
		expect(wrong).toMatchObject({ kind: 'fail', status: 400, data: { email: 'ada@example.com' } });
		expect(unknown).toMatchObject({ kind: 'fail', status: 400 });
		expect(failMessage(wrong)).toBe(failMessage(unknown));
	});

	it('locks out after repeated failures, with Retry-After, even for the right password', async () => {
		makeUser(getDb(), 'ada');
		for (let i = 0; i < 5; i++) await submit({ email: 'ada@example.com', password: 'wrong-password' });
		const headers: Record<string, string> = {};
		const cookies = fakeCookies();
		const result = await submit({ email: 'ada@example.com', password: TEST_PASSWORD }, cookies, undefined, headers);
		expect(result).toMatchObject({ kind: 'fail', status: 429 });
		expect(Number(headers['retry-after'])).toBeGreaterThan(0);
		expect(cookies.calls).toEqual([]);
	});

	it('load previews the group behind a valid invite, and ignores anything else', async () => {
		const { group, token } = inviteLink();
		const withInvite = await okValue<{ invite: { token: string; preview: { groupId: number } } }>(() =>
			login.load(event({ url: `/login?invite=${token}` }))
		);
		expect(withInvite.invite).toMatchObject({ token, preview: { groupId: group.id, groupName: 'Crew' } });
		expect(await okValue(() => login.load(event({ url: '/login?invite=bad token' })))).toEqual({ invite: null });
		expect(await okValue(() => login.load(event({ url: '/login' })))).toEqual({ invite: null });
	});
});

describe('POST /register', () => {
	const fields = { email: 'new@example.com', handle: 'newbie', displayName: 'New Person', password: 'long-enough-pw' };
	const submit = (f: Record<string, string>, cookies = fakeCookies()) =>
		outcome(() => register.actions.default(event({ request: formRequest('/register', f), cookies })));

	it('creates the account, logs it in and goes home', async () => {
		const cookies = fakeCookies();
		expect(await submit(fields, cookies)).toMatchObject({ kind: 'redirect', status: 303, location: '/' });
		const account = validateSession(getDb(), cookies.jar.get(SESSION_COOKIE)!);
		expect(account).toMatchObject({ email: 'new@example.com', handle: 'newbie', displayName: 'New Person' });
	});

	it('lands on the invite afterwards when signing up from one', async () => {
		const { token } = inviteLink();
		expect(await submit({ ...fields, invite: token })).toMatchObject({ kind: 'redirect', location: `/invite/${token}` });
	});

	it('refuses a taken handle, keeping what was typed (but never the password)', async () => {
		makeUser(getDb(), 'newbie');
		const cookies = fakeCookies();
		const result = await submit(fields, cookies);
		expect(result).toMatchObject({
			kind: 'fail',
			status: 409,
			data: { email: 'new@example.com', handle: 'newbie', displayName: 'New Person' }
		});
		expect(JSON.stringify(result)).not.toContain('long-enough-pw');
		expect(cookies.calls).toEqual([]);
	});

	it('load previews the group behind a valid invite, like login does', async () => {
		const { group, token } = inviteLink();
		expect(await okValue(() => register.load(event({ url: `/register?invite=${token}` })))).toMatchObject({
			invite: { token, preview: { groupId: group.id } }
		});
		expect(await okValue(() => register.load(event({ url: '/register' })))).toEqual({ invite: null });
	});

	it('refuses invalid input with a 400', async () => {
		expect(await submit({ ...fields, password: 'short' })).toMatchObject({ kind: 'fail', status: 400 });
		expect(await submit({ ...fields, email: 'not-an-email' })).toMatchObject({ kind: 'fail', status: 400 });
	});
});

describe('/logout', () => {
	it('ends the session in the database and clears the cookie', async () => {
		const ada = makeUser(getDb(), 'ada');
		const token = createSession(getDb(), ada.id);
		const cookies = fakeCookies({ [SESSION_COOKIE]: token });
		const result = await outcome(() => logout.actions.default(event({ user: ada, sessionToken: token, cookies })));
		expect(result).toMatchObject({ kind: 'redirect', status: 303, location: '/login' });
		expect(validateSession(getDb(), token)).toBeNull();
		expect(cookies.calls).toEqual([{ op: 'delete', name: SESSION_COOKIE, options: { path: '/' } }]);
	});

	it('still clears the cookie when there is no session', async () => {
		const cookies = fakeCookies();
		await outcome(() => logout.actions.default(event({ cookies })));
		expect(cookies.calls).toMatchObject([{ op: 'delete', name: SESSION_COOKIE }]);
	});

	it('a GET just goes home (logging out takes a POST)', async () => {
		expect(await outcome(() => logout.load(event({})))).toMatchObject({ kind: 'redirect', location: '/' });
	});
});

describe('profile pictures (settings + /avatars)', () => {
	/** A real 1×1 PNG: the server checks the bytes, not the name or the claimed type. */
	const PNG = Buffer.from(
		'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
		'base64'
	);
	const upload = (user: ReturnType<typeof makeUser>, file: File) => {
		const body = new FormData();
		body.append('avatar', file);
		const request = new Request(`${ORIGIN}/settings?/avatar`, { method: 'POST', body, headers: { origin: ORIGIN } });
		return outcome(() => settings.actions.avatar(event({ user, request })));
	};
	const stored = () => readdirSync(getConfig().uploads.directory);
	const avatarOf = (id: number) => findPublicUserById(getDb(), id)!.avatar;
	const serve = (user: ReturnType<typeof makeUser>, name: string) =>
		outcome(() => avatar.GET(event({ user, params: { name } })));

	it('uploads a picture, which anyone logged in can then load', async () => {
		const ada = makeUser(getDb(), 'ada');
		const bob = makeUser(getDb(), 'bob');
		expect(await upload(ada, new File([PNG], 'me.png', { type: 'image/png' }))).toEqual({
			kind: 'ok',
			value: { action: 'avatar' }
		});
		const name = avatarOf(ada.id)!;
		expect(stored()).toEqual([name]);
		const served = await serve(bob, name);
		const res = (served as { value: Response }).value;
		expect(Buffer.from(await res.arrayBuffer())).toEqual(PNG);
		expect(res.headers.get('content-type')).toBe('image/png');
		expect(res.headers.get('x-content-type-options')).toBe('nosniff');
	});

	it('replacing a picture deletes the old file, and its old URL stops working', async () => {
		const ada = makeUser(getDb(), 'ada');
		await upload(ada, new File([PNG], 'one.png'));
		const first = avatarOf(ada.id)!;
		await upload(ada, new File([PNG], 'two.png'));
		const second = avatarOf(ada.id)!;
		expect(second).not.toBe(first);
		expect(stored()).toEqual([second]);
		expect(await serve(ada, first)).toMatchObject({ kind: 'error', status: 404 });
	});

	it('refuses something that is not an image, keeping nothing (even if it claims to be one)', async () => {
		const ada = makeUser(getDb(), 'ada');
		const result = await upload(ada, new File(['<svg onload="alert(1)"/>'], 'x.png', { type: 'image/png' }));
		expect(result).toMatchObject({ kind: 'fail', status: 400, data: { action: 'avatar' } });
		expect(stored()).toEqual([]);
		expect(avatarOf(ada.id)).toBeNull();
	});

	it('refuses an upload with no file chosen', async () => {
		const ada = makeUser(getDb(), 'ada');
		const body = new FormData();
		const request = new Request(`${ORIGIN}/settings?/avatar`, { method: 'POST', body, headers: { origin: ORIGIN } });
		expect(await outcome(() => settings.actions.avatar(event({ user: ada, request })))).toMatchObject({
			kind: 'fail',
			status: 400
		});
	});

	it('refuses pictures when the server has uploads turned off, and says so on the page', async () => {
		freshInstance((c) => (c.uploads.enabled = false));
		const ada = makeUser(getDb(), 'ada');
		const result = await upload(ada, new File([PNG], 'me.png'));
		expect(result).toMatchObject({ kind: 'fail', status: 403 });
		expect(failMessage(result)).toMatch(/turned off/);
		expect(await okValue(() => settings.load(event({ user: ada })))).toMatchObject({ avatars: { enabled: false } });
	});

	it('removing the picture deletes the file and goes back to initials', async () => {
		const ada = makeUser(getDb(), 'ada');
		await upload(ada, new File([PNG], 'me.png'));
		expect(await okValue(() => settings.actions.removeAvatar(event({ user: ada })))).toEqual({ action: 'removeAvatar' });
		expect(avatarOf(ada.id)).toBeNull();
		expect(stored()).toEqual([]);
	});

	it('404s for names that are nobody’s picture, and if the file has gone missing', async () => {
		const ada = makeUser(getDb(), 'ada');
		expect(await serve(ada, 'f'.repeat(32))).toMatchObject({ kind: 'error', status: 404 });
		expect(await serve(ada, '..%2Fconfig.toml')).toMatchObject({ kind: 'error', status: 404 });
		await upload(ada, new File([PNG], 'me.png'));
		rmSync(join(getConfig().uploads.directory, avatarOf(ada.id)!));
		expect(await serve(ada, avatarOf(ada.id)!)).toMatchObject({ kind: 'error', status: 404 });
	});
});

describe('deleting your account and downloading your data', () => {
	const remove = (user: ReturnType<typeof makeUser>, password: string, cookies = fakeCookies()) =>
		outcome(() => settings.actions.deleteAccount(event({ user, cookies, request: formRequest('/settings?/deleteAccount', { password }) })));

	it('deletes the account with the right password, logs out, and lands on the home page', async () => {
		const ada = makeUser(getDb(), 'ada');
		const token = createSession(getDb(), ada.id);
		const cookies = fakeCookies({ [SESSION_COOKIE]: token });
		expect(await remove(ada, TEST_PASSWORD, cookies)).toEqual({ kind: 'redirect', status: 303, location: '/?deleted=1' });
		expect(cookies.calls).toEqual([{ op: 'delete', name: SESSION_COOKIE, options: { path: '/' } }]);
		expect(validateSession(getDb(), token)).toBeNull();
		expect(findPublicUserById(getDb(), ada.id)?.displayName).toBe('Deleted user');
	});

	it('removes their profile picture file', async () => {
		const ada = makeUser(getDb(), 'ada');
		const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
		const body = new FormData();
		body.append('avatar', new File([PNG], 'me.png'));
		await settings.actions.avatar(event({ user: ada, request: new Request(`${ORIGIN}/settings?/avatar`, { method: 'POST', body, headers: { origin: ORIGIN } }) }));
		expect(readdirSync(getConfig().uploads.directory)).toHaveLength(1);
		await remove(ada, TEST_PASSWORD);
		expect(readdirSync(getConfig().uploads.directory)).toEqual([]);
	});

	it('refuses a wrong password, keeping the account', async () => {
		const ada = makeUser(getDb(), 'ada');
		const result = await remove(ada, 'not-my-password');
		expect(result).toMatchObject({ kind: 'fail', status: 400, data: { action: 'deleteAccount' } });
		expect(failMessage(result)).toMatch(/password isn’t right/);
		expect(findPublicUserById(getDb(), ada.id)?.handle).toBe('ada');
	});

	it('locks out after repeated wrong passwords, like logging in (so it can’t be used to guess)', async () => {
		const ada = makeUser(getDb(), 'ada');
		for (let i = 0; i < 5; i++) await remove(ada, 'wrong-guess');
		expect(await remove(ada, TEST_PASSWORD)).toMatchObject({ kind: 'fail', status: 429 });
		expect(findPublicUserById(getDb(), ada.id)?.handle).toBe('ada');
	});

	it('downloads your data as a JSON file named for you', async () => {
		const ada = makeUser(getDb(), 'ada');
		const res = (await okValue(() => exportRoute.GET(event({ user: ada })))) as Response;
		expect(res.headers.get('content-type')).toMatch(/^application\/json/);
		expect(res.headers.get('content-disposition')).toMatch(/^attachment; filename="semaphore-ada-\d{4}-\d\d-\d\d\.json"$/);
		expect(res.headers.get('cache-control')).toBe('no-store');
		expect(await res.json()).toMatchObject({ format: 'semaphore-account-export', account: { email: 'ada@example.com', handle: 'ada' } });
	});
});

describe('POST /settings', () => {
	const submit = (user: ReturnType<typeof makeUser>, f: Record<string, string>) =>
		outcome(() => settings.actions.profile(event({ user, request: formRequest('/settings?/profile', f) })));

	it('saves a new handle and display name', async () => {
		const ada = makeUser(getDb(), 'ada');
		expect(await submit(ada, { handle: '@Ada_L', displayName: ' Ada L ' })).toEqual({
			kind: 'ok',
			value: { action: 'profile', saved: true }
		});
		const row = getDb().prepare('SELECT handle, display_name FROM users WHERE id = ?').get(ada.id);
		expect(row).toEqual({ handle: 'ada_l', display_name: 'Ada L' });
	});

	it("refuses someone else's handle, keeping what was typed", async () => {
		const ada = makeUser(getDb(), 'ada');
		makeUser(getDb(), 'bob');
		expect(await submit(ada, { handle: 'bob', displayName: 'Ada' })).toMatchObject({
			kind: 'fail',
			status: 409,
			data: { action: 'profile', handle: 'bob', displayName: 'Ada' }
		});
	});
});
