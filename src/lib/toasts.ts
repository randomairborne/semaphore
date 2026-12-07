/** Pure logic for the popup notifications (rendered by Toasts.svelte). */

export interface Toast {
	id: number;
	message: string;
	kind: 'error' | 'info';
}

/** At most this many are shown at once; the oldest make way for new ones. */
export const MAX_TOASTS = 3;
/** How long a popup stays up before dismissing itself. */
export const TOAST_DURATION_MS = 8000;

/**
 * Add a popup. Repeating a message that's already showing moves it to the end instead of
 * stacking duplicates, so retrying a failing action doesn't fill the screen.
 */
export function addToast(list: readonly Toast[], toast: Toast): Toast[] {
	const others = list.filter((t) => t.message !== toast.message);
	return [...others, toast].slice(-MAX_TOASTS);
}

export function removeToast(list: readonly Toast[], id: number): Toast[] {
	return list.filter((t) => t.id !== id);
}
