import type { Attachment } from 'svelte/attachments';
import { personMenu, type MenuItem } from './context-menu';
import { sendPage } from './paging.svelte';

/** The open right-click menu, if any (one at a time; rendered by ContextMenu.svelte). Browser only. */
export const contextMenu = $state<{ open: { x: number; y: number; label: string; items: MenuItem[] } | null }>({ open: null });

/**
 * Open a menu for a right-click (or the keyboard's menu key / Shift+F10). With no items, the
 * browser's own menu is left alone.
 */
export function openContextMenu(event: MouseEvent, label: string, items: MenuItem[]): void {
	if (items.length === 0) return;
	event.preventDefault();
	let { clientX: x, clientY: y } = event;
	// From the keyboard there's no pointer position: open at the element instead.
	if (x === 0 && y === 0 && event.currentTarget instanceof Element) {
		const box = (event.currentTarget.firstElementChild ?? event.currentTarget).getBoundingClientRect();
		x = box.left;
		y = box.bottom;
	}
	contextMenu.open = { x, y, label, items };
}

export function closeContextMenu(): void {
	contextMenu.open = null;
}

/**
 * Right-clicking a person (their picture or name): message them, and page them where you share a
 * group (`canPage`, e.g. in a channel or member list).
 */
export function personContextMenu(
	person: { id: number; displayName: string; handle?: string },
	selfId: number | undefined,
	canPage = false
): Attachment<HTMLElement> {
	return withContextMenu(person.displayName, () => personMenu(person, selfId, { canPage, page: sendPage }));
}

/** Give an element a right-click menu: `<span {@attach withContextMenu('Bob', () => items)}>`. */
export function withContextMenu(label: string, items: () => MenuItem[]): Attachment<HTMLElement> {
	return (element) => {
		const oncontextmenu = (event: MouseEvent) => openContextMenu(event, label, items());
		element.addEventListener('contextmenu', oncontextmenu);
		return () => element.removeEventListener('contextmenu', oncontextmenu);
	};
}
