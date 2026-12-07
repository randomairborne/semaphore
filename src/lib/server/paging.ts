/**
 * Paging: one user alerts another that they're needed, as a full-screen alert in every
 * Semaphore tab the other person has open (pushed over the realtime socket). Limited to people
 * who share a group, and to one page per pair every PAGE_COOLDOWN_MS, so it can't be used to
 * harass strangers or spam.
 */
import { findPublicUserById } from './auth';
import type { DB } from './db';
import type { Hub } from './realtime';
import { ChatError, type PublicUser } from './types';

export const PAGE_COOLDOWN_MS = 30_000;

/** When each (pager, paged) pair last paged successfully. In memory: one process (§1). */
export class PageLimiter {
	#last = new Map<string, number>();

	constructor(readonly cooldownMs = PAGE_COOLDOWN_MS) {}

	/** Milliseconds until `fromId` may page `toId` again (0 = now). */
	waitMs(fromId: number, toId: number, now = Date.now()): number {
		const last = this.#last.get(`${fromId}:${toId}`);
		return last === undefined ? 0 : Math.max(0, last + this.cooldownMs - now);
	}

	record(fromId: number, toId: number, now = Date.now()): void {
		this.#last.set(`${fromId}:${toId}`, now);
		// Forget pairs whose cooldown has passed, so the map can't grow without bound.
		if (this.#last.size > 10_000) {
			for (const [key, at] of this.#last) if (at + this.cooldownMs <= now) this.#last.delete(key);
		}
	}
}

/** True if the two users are both members of at least one group. */
export function shareAGroup(db: DB, a: number, b: number): boolean {
	return !!db
		.prepare(
			`SELECT 1 FROM group_members x JOIN group_members y ON y.group_id = x.group_id
			 WHERE x.user_id = ? AND y.user_id = ? LIMIT 1`
		)
		.get(a, b);
}

export interface PageResult {
	/** How many of their open tabs showed it. 0: no Semaphore tab open, so nobody saw it (and the cooldown isn't used up). */
	delivered: number;
	to: PublicUser;
}

/**
 * Page `toId` on behalf of `from`. Throws ChatError: 400 for yourself, 404 for someone you share
 * no group with (or who doesn't exist, which looks the same), 429 within the cooldown.
 */
export function pageUser(
	db: DB,
	hub: Hub,
	limiter: PageLimiter,
	from: PublicUser,
	toId: number,
	now = Date.now()
): PageResult {
	if (toId === from.id) throw new ChatError(400, "You can't page yourself.");
	const to = findPublicUserById(db, toId);
	if (!to || !shareAGroup(db, from.id, toId)) throw new ChatError(404, 'You can only page people in your groups.');
	const wait = limiter.waitMs(from.id, toId, now);
	if (wait > 0) {
		throw new ChatError(429, `You paged ${to.displayName} a moment ago. Try again in ${Math.ceil(wait / 1000)}s.`);
	}
	const delivered = hub.send([toId], {
		type: 'page',
		from: { id: from.id, handle: from.handle, displayName: from.displayName, avatar: from.avatar },
		at: now
	});
	if (delivered > 0) limiter.record(from.id, toId, now);
	return { delivered, to };
}

const LIMITER = Symbol.for('semaphore.paging.limiter');

/** The process-wide limiter. */
export function getPageLimiter(): PageLimiter {
	const g = globalThis as { [LIMITER]?: PageLimiter };
	return (g[LIMITER] ??= new PageLimiter());
}
