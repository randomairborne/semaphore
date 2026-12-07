import { describe, expect, it } from 'vitest';
import { BAD_CREDENTIALS, attemptLogin, createLoginLimiters, formatWait } from './login';
import { TEST_PASSWORD, makeUser, testDb } from './test-utils';

const MIN = 60_000;
const IP = '10.0.0.1';

function setup(limits = { maxFailuresPerAccount: 3, maxFailuresPerAddress: 10 }) {
	const db = testDb();
	const alice = makeUser(db, 'login_alice');
	const limiters = createLoginLimiters(limits);
	const login = (email: string, password: string, now = 0, address = IP) =>
		attemptLogin(db, limiters, { email, password, address }, now);
	return { db, alice, limiters, login };
}

const failN = async (login: ReturnType<typeof setup>['login'], n: number, email: string, now = 0, address = IP) => {
	for (let i = 0; i < n; i++) expect((await login(email, 'wrong-password', now, address)).ok).toBe(false);
};

describe('attemptLogin', () => {
	it('logs in with the right password', async () => {
		const { alice, login } = setup();
		expect(await login(alice.email, TEST_PASSWORD)).toEqual({ ok: true, account: alice });
	});

	it('gives the same answer for a wrong password and an unknown email', async () => {
		const { alice, login } = setup();
		const wrong = await login(alice.email, 'wrong-password');
		const unknown = await login('nobody@example.com', TEST_PASSWORD);
		expect(wrong).toEqual({ ok: false, status: 400, error: BAD_CREDENTIALS });
		expect(unknown).toEqual(wrong);
	});

	it('locks an email out after too many failures, refusing even the right password', async () => {
		const { alice, login } = setup();
		await failN(login, 3, alice.email);
		const locked = await login(alice.email, TEST_PASSWORD);
		expect(locked).toEqual({
			ok: false,
			status: 429,
			error: 'Too many failed attempts. Try again in 1 minute.',
			retryAfterSeconds: 60
		});
		expect((await login(alice.email, TEST_PASSWORD, MIN)).ok).toBe(true); // after the lockout
	});

	it('treats the email case-insensitively, so case changes do not dodge the limit', async () => {
		const { alice, login } = setup();
		await failN(login, 3, 'LOGIN_ALICE@example.com');
		expect(await login(alice.email, TEST_PASSWORD)).toMatchObject({ status: 429 });
	});

	it('locks unknown emails the same way, revealing nothing about which exist', async () => {
		const { login } = setup();
		await failN(login, 3, 'nobody@example.com');
		expect(await login('nobody@example.com', 'x')).toMatchObject({ status: 429 });
	});

	it('does not lock other accounts out when one is attacked', async () => {
		const { db, alice, login } = setup();
		const bob = makeUser(db, 'login_bob');
		await failN(login, 3, alice.email);
		expect((await login(bob.email, TEST_PASSWORD)).ok).toBe(true);
	});

	it('a successful login resets the email count', async () => {
		const { alice, login } = setup();
		await failN(login, 2, alice.email);
		expect((await login(alice.email, TEST_PASSWORD)).ok).toBe(true);
		await failN(login, 2, alice.email);
		expect((await login(alice.email, TEST_PASSWORD)).ok).toBe(true); // not locked
	});

	it('limits one address guessing across many emails', async () => {
		const { alice, login } = setup({ maxFailuresPerAccount: 3, maxFailuresPerAddress: 4 });
		for (let i = 0; i < 4; i++) await login(`spray${i}@example.com`, 'x');
		expect(await login(alice.email, TEST_PASSWORD)).toMatchObject({ status: 429 });
		expect((await login(alice.email, TEST_PASSWORD, 0, '10.0.0.2')).ok).toBe(true); // other IPs fine
	});

	it("doesn't let a successful login reset the address count", async () => {
		const { alice, login } = setup({ maxFailuresPerAccount: 3, maxFailuresPerAddress: 4 });
		for (let i = 0; i < 3; i++) await login(`spray${i}@example.com`, 'x');
		expect((await login(alice.email, TEST_PASSWORD)).ok).toBe(true);
		await login('spray9@example.com', 'x');
		expect(await login(alice.email, TEST_PASSWORD)).toMatchObject({ status: 429 });
	});

	it('escalates the lockout for repeated failures', async () => {
		const { alice, login } = setup();
		await failN(login, 3, alice.email, 0);
		await failN(login, 1, alice.email, MIN); // fails again right after the first lockout
		expect(await login(alice.email, TEST_PASSWORD, MIN)).toMatchObject({
			status: 429,
			error: 'Too many failed attempts. Try again in 2 minutes.'
		});
	});

	it('limits can be turned off with 0', async () => {
		const { alice, login } = setup({ maxFailuresPerAccount: 0, maxFailuresPerAddress: 0 });
		await failN(login, 20, alice.email);
		expect((await login(alice.email, TEST_PASSWORD)).ok).toBe(true);
	});
});

describe('formatWait', () => {
	it.each([
		[1, '1 second'],
		[999, '1 second'],
		[1001, '2 seconds'],
		[59_000, '59 seconds'],
		[60_000, '1 minute'],
		[61_000, '2 minutes'],
		[15 * MIN, '15 minutes']
	])('%i ms -> %s', (ms, text) => expect(formatWait(ms)).toBe(text));
});
