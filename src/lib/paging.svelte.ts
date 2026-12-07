import { addPage, pageOutcome, type ReceivedPage } from './paging';
import { showError, showInfo } from './toasts.svelte';

/** Pages received and not yet dismissed (shown full screen by PageAlert.svelte). Browser only. */
export const pages = $state<{ list: ReceivedPage[] }>({ list: [] });

export function receivePage(page: ReceivedPage): void {
	pages.list = addPage(pages.list, page);
}

export function dismissPage(userId: number): void {
	pages.list = pages.list.filter((p) => p.from.id !== userId);
}

export function dismissAllPages(): void {
	pages.list = [];
}

/** Page someone, and say how it went in a popup. */
export async function sendPage(user: { id: number; displayName: string }, fetcher: typeof fetch = fetch): Promise<void> {
	let status = 0;
	let body: { delivered?: number; error?: string } | null = null;
	try {
		const res = await fetcher('/api/page', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ userId: user.id })
		});
		status = res.status;
		body = await res.json().catch(() => null);
	} catch {
		// offline: falls through to the generic error
	}
	const outcome = pageOutcome(user.displayName, status, body);
	(outcome.kind === 'info' ? showInfo : showError)(outcome.message);
}
