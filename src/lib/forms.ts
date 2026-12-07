import type { ActionResult } from '$app/forms';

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
