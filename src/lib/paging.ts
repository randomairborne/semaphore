/**
 * Paging, browser side: sending a page, and the list of pages being shown to this user.
 * Pure helpers; the state is in paging.svelte.ts and the alert in PageAlert.svelte.
 */
import type { PublicUser } from './server/types';

/** A page this user received: who wants them, and when. */
export interface ReceivedPage {
	from: PublicUser;
	at: number;
}

/**
 * Add a page to those showing. A repeat from the same person replaces their earlier one
 * (with the new time); the most recent comes first.
 */
export function addPage(list: readonly ReceivedPage[], page: ReceivedPage): ReceivedPage[] {
	return [page, ...list.filter((p) => p.from.id !== page.from.id)];
}

/**
 * What to tell the pager after `POST /api/page`: an info line when it went through or when
 * they're not around, otherwise the server's explanation as an error.
 */
export function pageOutcome(
	name: string,
	status: number,
	body: { delivered?: number; error?: string } | null
): { kind: 'info' | 'error'; message: string } {
	if (status === 200 && body && typeof body.delivered === 'number') {
		return body.delivered > 0
			? { kind: 'info', message: `Paged ${name}. They'll see an alert to come and find you.` }
			: { kind: 'info', message: `${name} doesn't have Semaphore open, so they weren't paged. Try sending a message.` };
	}
	return { kind: 'error', message: body?.error ?? `Couldn't page ${name}. Please try again.` };
}
