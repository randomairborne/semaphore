import { describe, expect, it } from 'vitest';
import { FailureLimiter, type FailureLimitOptions } from './rate-limit';

const MIN = 60_000;
const options: FailureLimitOptions = {
	freeFailures: 3,
	baseLockMs: MIN,
	maxLockMs: 8 * MIN,
	forgetAfterMs: 60 * MIN,
	maxEntries: 100
};

const failTimes = (l: FailureLimiter, key: string, n: number, now: number) => {
	for (let i = 0; i < n; i++) l.recordFailure(key, now);
};

describe('FailureLimiter', () => {
	it('allows the free failures, then locks the key out', () => {
		const l = new FailureLimiter(options);
		failTimes(l, 'k', 2, 0);
		expect(l.retryAfterMs('k', 0)).toBe(0);
		l.recordFailure('k', 0);
		expect(l.retryAfterMs('k', 0)).toBe(MIN);
		expect(l.retryAfterMs('k', 30_000)).toBe(30_000);
		expect(l.retryAfterMs('k', MIN)).toBe(0); // lock has passed
	});

	it('doubles the lockout with each further failure, up to the cap', () => {
		const l = new FailureLimiter(options);
		const locks: number[] = [];
		let now = 0;
		for (let i = 0; i < 7; i++) {
			l.recordFailure('k', now);
			locks.push(l.retryAfterMs('k', now));
			now += l.retryAfterMs('k', now); // wait out each lock before failing again
		}
		expect(locks).toEqual([0, 0, MIN, 2 * MIN, 4 * MIN, 8 * MIN, 8 * MIN]);
	});

	it('forgets a key after a quiet period', () => {
		const l = new FailureLimiter(options);
		failTimes(l, 'k', 2, 0);
		l.recordFailure('k', 60 * MIN); // an hour later: counts as the first failure again
		expect(l.retryAfterMs('k', 60 * MIN)).toBe(0);
		l.recordFailure('k', 60 * MIN);
		expect(l.retryAfterMs('k', 60 * MIN)).toBe(0);
	});

	it('does not forget a key that is still locked out', () => {
		const l = new FailureLimiter({ ...options, forgetAfterMs: MIN / 2 });
		failTimes(l, 'k', 3, 0);
		expect(l.retryAfterMs('k', MIN / 2 + 1)).toBeGreaterThan(0);
	});

	it('clears a key on success', () => {
		const l = new FailureLimiter(options);
		failTimes(l, 'k', 3, 0);
		l.recordSuccess('k');
		expect(l.retryAfterMs('k', 0)).toBe(0);
		failTimes(l, 'k', 2, 0);
		expect(l.retryAfterMs('k', 0)).toBe(0); // counting starts over
	});

	it('tracks keys independently', () => {
		const l = new FailureLimiter(options);
		failTimes(l, 'a', 3, 0);
		expect(l.retryAfterMs('a', 0)).toBeGreaterThan(0);
		expect(l.retryAfterMs('b', 0)).toBe(0);
	});

	it('is disabled when freeFailures is 0', () => {
		const l = new FailureLimiter({ ...options, freeFailures: 0 });
		failTimes(l, 'k', 100, 0);
		expect(l.retryAfterMs('k', 0)).toBe(0);
		expect(l.size).toBe(0);
	});

	it('bounds memory, evicting the least recently failed keys first', () => {
		const l = new FailureLimiter({ ...options, maxEntries: 3 });
		failTimes(l, 'locked', 3, 0); // oldest, but still locked
		for (const k of ['a', 'b', 'c', 'd']) l.recordFailure(k, 1);
		expect(l.size).toBe(3);
		// A flood of new keys pushes out older ones, so memory stays bounded...
		expect(l.retryAfterMs('d', 1)).toBe(0);
		l.recordFailure('d', 1);
		l.recordFailure('d', 1);
		expect(l.retryAfterMs('d', 1)).toBe(MIN); // ...and recent keys keep counting.
	});

	it('prefers dropping expired entries before live ones', () => {
		const l = new FailureLimiter({ ...options, maxEntries: 2 });
		l.recordFailure('old', 0);
		failTimes(l, 'live', 2, 120 * MIN);
		l.recordFailure('new', 120 * MIN); // over the cap: 'old' has expired, so it goes
		l.recordFailure('live', 120 * MIN);
		expect(l.retryAfterMs('live', 120 * MIN)).toBe(MIN); // 'live' kept its count
	});
});
