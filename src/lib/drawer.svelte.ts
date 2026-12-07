import { toggled, type DrawerName } from './drawer';

/**
 * Which drawer is open (narrow screens only). Shared so a toggle in a page's header can open
 * the drawer its layout renders. Only ever changed in the browser, so it's never shared
 * between server requests.
 */
export const drawer = $state<{ open: DrawerName | null }>({ open: null });

export function toggleDrawer(name: DrawerName): void {
	drawer.open = toggled(drawer.open, name);
}

export function closeDrawer(): void {
	drawer.open = null;
}
