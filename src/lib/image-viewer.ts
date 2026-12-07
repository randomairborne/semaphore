/**
 * The image viewer: clicking an uploaded picture shows it large over the page instead of opening
 * a new tab. Pure helpers; the shared state is in image-viewer.svelte.ts.
 */

export interface ViewedImage {
	/** Where the image is served (/files/<id>). */
	src: string;
	name: string;
	size: number;
}

/**
 * Whether a click on an image link should open the viewer. Only a plain left click does:
 * Ctrl/⌘/Shift/Alt-clicks and middle clicks keep the browser's own behaviour (new tab, new
 * window, download), as people expect from a link.
 */
export function opensInViewer(click: {
	button: number;
	ctrlKey: boolean;
	metaKey: boolean;
	shiftKey: boolean;
	altKey: boolean;
	defaultPrevented?: boolean;
}): boolean {
	return click.button === 0 && !click.ctrlKey && !click.metaKey && !click.shiftKey && !click.altKey && !click.defaultPrevented;
}
