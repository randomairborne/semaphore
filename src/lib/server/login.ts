import { authenticate, normalizeEmail } from './auth';
import type { Config } from './config';
import type { DB } from './db';
import { FailureLimiter, type FailureLimitOptions } from './rate-limit';
import type { Account } from './types';

const MINUTE = 60_000;

/** Lockout timing shared by both limits; only the allowances are configurable. */
const LOCKOUT = { baseLockMs: MINUTE, maxLockMs: 15 * MINUTE, forgetAfterMs: 60 * MINUTE, maxEntries: 50_000 };

export interface LoginLimiters {
	/** Keyed by normalized email, whether or not an account exists for it. */
	account: FailureLimiter;
	/** Keyed by client IP. */
	address: FailureLimiter;
}

export function createLoginLimiters(limits: Config['login']): LoginLimiters {
	const options = (freeFailures: number): FailureLimitOptions => ({ ...LOCKOUT, freeFailures });
	return {
		account: new FailureLimiter(options(limits.maxFailuresPerAccount)),
		address: new FailureLimiter(options(limits.maxFailuresPerAddress))
	};
}

export type LoginResult =
	| { ok: true; account: Account }
	| { ok: false; status: 400; error: string }
	| { ok: false; status: 429; error: string; retryAfterSeconds: number };

export const BAD_CREDENTIALS = 'Incorrect email or password.';

/** "30 seconds", "1 minute", "15 minutes": rounded up, so users never retry too early. */
export function formatWait(ms: number): string {
	const seconds = Math.max(1, Math.ceil(ms / 1000));
	if (seconds < 60) return `${seconds} second${seconds === 1 ? '' : 's'}`;
	const minutes = Math.ceil(seconds / 60);
	return `${minutes} minute${minutes === 1 ? '' : 's'}`;
}

/**
 * Check a login attempt against the rate limits, then the password.
 * - While an email or IP is locked out, the password is not even checked (so a correct
 *   guess during a lockout is still refused, and costs no hashing).
 * - Unknown emails count as failures exactly like wrong passwords, and get the same
 *   message, so the limiter reveals nothing about which accounts exist.
 * - Success clears the email's count but not the IP's, so an attacker can't reset their
 *   IP's count by logging into an account of their own between guesses.
 */
export async function attemptLogin(
	db: DB,
	limiters: LoginLimiters,
	attempt: { email: string; password: string; address: string },
	now = Date.now()
): Promise<LoginResult> {
	const accountKey = normalizeEmail(attempt.email);
	const wait = Math.max(
		limiters.account.retryAfterMs(accountKey, now),
		limiters.address.retryAfterMs(attempt.address, now)
	);
	if (wait > 0) {
		return {
			ok: false,
			status: 429,
			error: `Too many failed attempts. Try again in ${formatWait(wait)}.`,
			retryAfterSeconds: Math.ceil(wait / 1000)
		};
	}

	const account = await authenticate(db, attempt.email, attempt.password);
	if (!account) {
		limiters.account.recordFailure(accountKey, now);
		limiters.address.recordFailure(attempt.address, now);
		return { ok: false, status: 400, error: BAD_CREDENTIALS };
	}
	limiters.account.recordSuccess(accountKey);
	return { ok: true, account };
}
