import { TOAST_DURATION_MS, addToast, removeToast, type Toast } from './toasts';

/**
 * The popups currently showing. Only ever changed in the browser, in response to the
 * person's own actions, so module-level state is safe here.
 */
export const toasts = $state<{ list: Toast[] }>({ list: [] });

let nextId = 1;

export function dismissToast(id: number): void {
	toasts.list = removeToast(toasts.list, id);
}

/** Show an error popup that dismisses itself after a while (or when closed). */
export function showError(message: string): void {
	const id = nextId++;
	toasts.list = addToast(toasts.list, { id, message, kind: 'error' });
	setTimeout(() => dismissToast(id), TOAST_DURATION_MS);
}
