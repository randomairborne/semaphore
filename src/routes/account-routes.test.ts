/** Login, signup, logout and settings, called the way SvelteKit calls them. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SESSION_COOKIE, createSession, validateSession } from '#lib/server/auth.ts';
import { createGroup } from '#lib/server/chat.ts';
import { createInviteLink } from '#lib/server/invite-links.ts';
import { event, failMessage, fakeCookies, formRequest, okValue, outcome } from '#lib/server/route-test-utils.ts';
import { disposeInstance, freshInstance, getDb } from '#lib/server/test-instance.ts';
import { TEST_PASSWORD, makeUser } from '#lib/server/test-utils.ts';
import * as login from './login/+page.server';
import * as logout from './logout/+page.server';
import * as register from './register/+page.server';
import * as settings from './settings/+page.server';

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

describe('POST /settings', () => {
	const submit = (user: ReturnType<typeof makeUser>, f: Record<string, string>) =>
		outcome(() => settings.actions.default(event({ user, request: formRequest('/settings', f) })));

	it('saves a new handle and display name', async () => {
		const ada = makeUser(getDb(), 'ada');
		expect(await submit(ada, { handle: '@Ada_L', displayName: ' Ada L ' })).toEqual({ kind: 'ok', value: { saved: true } });
		const row = getDb().prepare('SELECT handle, display_name FROM users WHERE id = ?').get(ada.id);
		expect(row).toEqual({ handle: 'ada_l', display_name: 'Ada L' });
	});

	it("refuses someone else's handle, keeping what was typed", async () => {
		const ada = makeUser(getDb(), 'ada');
		makeUser(getDb(), 'bob');
		expect(await submit(ada, { handle: 'bob', displayName: 'Ada' })).toMatchObject({
			kind: 'fail',
			status: 409,
			data: { handle: 'bob', displayName: 'Ada' }
		});
	});
});
