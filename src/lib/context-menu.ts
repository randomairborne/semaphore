/**
 * Right-click menus: on group tabs (open, leave) and on people (message, page). Pure helpers;
 * the shared state is in context-menu.svelte.ts and the menu itself in ContextMenu.svelte.
 */
import { isDeletedHandle } from './handle';

export interface MenuItem {
	label: string;
	/** A link (opens like any link) … */
	href?: string;
	/** … or an action. */
	onselect?: () => unknown;
	/** Shown in red: leaves or removes something. */
	danger?: boolean;
	/** Shown but not selectable (e.g. explaining why an action isn't available). */
	disabled?: boolean;
}

/**
 * Where to put a menu of the given size so it opens at (x, y) but stays fully on screen: it
 * flips to the left of / above the pointer when there's no room, and is kept `margin` px in.
 */
export function menuPosition(
	x: number,
	y: number,
	size: { width: number; height: number },
	viewport: { width: number; height: number },
	margin = 8
): { left: number; top: number } {
	let left = x + size.width + margin > viewport.width ? x - size.width : x;
	let top = y + size.height + margin > viewport.height ? y - size.height : y;
	left = Math.max(margin, Math.min(left, viewport.width - size.width - margin));
	top = Math.max(margin, Math.min(top, viewport.height - size.height - margin));
	return { left, top };
}

/**
 * The menu for a person: message them, and page them where you share a group. Nothing for
 * yourself or a deleted account (the browser's own menu shows instead).
 */
export function personMenu(
	person: { id: number; displayName: string; handle?: string },
	selfId: number | undefined,
	options: { canPage: boolean; page: (person: { id: number; displayName: string }) => unknown }
): MenuItem[] {
	if (person.id === selfId || (person.handle !== undefined && isDeletedHandle(person.handle))) return [];
	const items: MenuItem[] = [{ label: `Message ${person.displayName}`, href: `/dm/${person.id}` }];
	if (options.canPage) items.push({ label: `Page ${person.displayName}`, onselect: () => options.page(person) });
	return items;
}
