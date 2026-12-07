import type { ActionResult } from '$app/forms';
import { tooLargeMessage } from './files';

/**
 * A friendly explanation of why sending a message failed, for the error popup.
 * - Refusals from Semaphore itself (`failure`) already carry a clear message.
 * - A request cut off for its size before Semaphore saw it (the server's or a proxy's
 *   "Payload Too Large") is explained in terms of the file limit.
 * - A lost connection, or anything else, gets a plain "try again".
 */
export function describeSendFailure(result: ActionResult, maxFileBytes?: number): string | null {
	if (result.type === 'failure') {
		const message = result.data?.error;
		return typeof message === 'string' && message ? message : "Your message couldn't be sent. Please try again.";
	}
	if (result.type !== 'error') return null;
	const status = (result as { status?: number }).status ?? (result.error as { status?: number } | undefined)?.status;
	const message = String((result.error as { message?: unknown } | undefined)?.message ?? '');
	if (status === 413 || /too large|payload/i.test(message)) {
		return maxFileBytes ? `That upload is too large. ${tooLargeMessage(maxFileBytes)}` : 'That upload is too large.';
	}
	if (/failed to fetch|networkerror|load failed|network/i.test(message)) {
		return "Couldn't reach Semaphore. Check your connection and try again.";
	}
	return "Your message couldn't be sent. Please try again.";
}

/** The message to show for a form-action result, or null if it succeeded / redirected. */
export function resultError(result: ActionResult): string | null {
	if (result.type === 'failure') {
		const message = result.data?.error;
		return typeof message === 'string' && message ? message : 'Something went wrong.';
	}
	if (result.type === 'error') {
		const message = (result.error as { message?: unknown } | undefined)?.message;
		return typeof message === 'string' && message ? message : 'Something went wrong.';
	}
	return null;
}
