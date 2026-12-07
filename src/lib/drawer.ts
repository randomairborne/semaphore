/**
 * The slide-out panels used on narrow screens: the channel list (from the left) and the
 * direct-message list (from the right). At most one is open at a time.
 */
/** Below this width, side panels become drawers. Must match the `max-width: 760px` blocks in app.css (tested). */
export const NARROW_SCREEN = '(max-width: 760px)';

export type DrawerName = 'channels' | 'conversations';

/** The open drawer after pressing `name`'s toggle: opens it, or closes it if it was open. */
export function toggled(current: DrawerName | null, name: DrawerName): DrawerName | null {
	return current === name ? null : name;
}

/** Element id of each drawer, for the toggles' aria-controls. */
export const DRAWER_IDS: Record<DrawerName, string> = {
	channels: 'channel-drawer',
	conversations: 'conversation-drawer'
};
