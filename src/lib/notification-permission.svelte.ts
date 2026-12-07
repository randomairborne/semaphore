/**
 * Reactive view of the browser's notification permission. Only ever changed in the browser
 * (the server always sees 'unsupported'), so sharing it at module level is safe.
 */
export type PermissionState = NotificationPermission | 'unsupported';

export const notificationPermission = $state<{ value: PermissionState }>({ value: 'unsupported' });

export function syncNotificationPermission(): void {
	notificationPermission.value = typeof Notification === 'undefined' ? 'unsupported' : Notification.permission;
}

/** Must be called from a click: browsers ignore permission prompts that aren't user-initiated. */
export async function requestNotificationPermission(): Promise<void> {
	if (typeof Notification === 'undefined') return;
	notificationPermission.value = await Notification.requestPermission();
}
