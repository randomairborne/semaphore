/**
 * Counts failures per key (an email address, an IP) and locks a key out once it has too
 * many. In memory, so it resets on restart: fine for Semaphore's single process, and an
 * attacker can't restart the server.
 */
export interface FailureLimitOptions {
	/** Failures allowed before the first lockout. 0 disables the limiter. */
	freeFailures: number;
	/** First lockout; each further failure doubles it... */
	baseLockMs: number;
	/** ...up to this cap. */
	maxLockMs: number;
	/** A key with no failures for this long starts over. */
	forgetAfterMs: number;
	/** Bound on tracked keys, so a flood of random emails can't exhaust memory. */
	maxEntries: number;
}

interface Entry {
	failures: number;
	lastFailure: number;
	lockedUntil: number;
}

export class FailureLimiter {
	readonly options: FailureLimitOptions;
	// Insertion order doubles as least-recently-failed order (entries are re-inserted on update).
	readonly #entries = new Map<string, Entry>();

	constructor(options: FailureLimitOptions) {
		this.options = options;
	}

	get size(): number {
		return this.#entries.size;
	}

	#live(key: string, now: number): Entry | undefined {
		const entry = this.#entries.get(key);
		if (!entry) return undefined;
		if (entry.lockedUntil <= now && now - entry.lastFailure >= this.options.forgetAfterMs) {
			this.#entries.delete(key);
			return undefined;
		}
		return entry;
	}

	/** Milliseconds until `key` may try again; 0 if it may try now. */
	retryAfterMs(key: string, now = Date.now()): number {
		if (this.options.freeFailures <= 0) return 0;
		const entry = this.#live(key, now);
		return entry ? Math.max(0, entry.lockedUntil - now) : 0;
	}

	/** Record a failure; locks the key out once it passes the free allowance. */
	recordFailure(key: string, now = Date.now()): void {
		const { freeFailures, baseLockMs, maxLockMs, maxEntries } = this.options;
		if (freeFailures <= 0) return;
		const entry = this.#live(key, now) ?? { failures: 0, lastFailure: now, lockedUntil: 0 };
		entry.failures += 1;
		entry.lastFailure = now;
		if (entry.failures >= freeFailures) {
			const doublings = Math.min(entry.failures - freeFailures, 30);
			entry.lockedUntil = now + Math.min(baseLockMs * 2 ** doublings, maxLockMs);
		}
		this.#entries.delete(key);
		this.#entries.set(key, entry);
		if (this.#entries.size > maxEntries) this.#prune(now);
	}

	/** Forget a key's failures (after a successful login). */
	recordSuccess(key: string): void {
		this.#entries.delete(key);
	}

	#prune(now: number): void {
		for (const key of [...this.#entries.keys()]) this.#live(key, now); // drop expired entries
		// Still too many: drop the least recently failed (the front of the map).
		for (const key of this.#entries.keys()) {
			if (this.#entries.size <= this.options.maxEntries) break;
			this.#entries.delete(key);
		}
	}
}
