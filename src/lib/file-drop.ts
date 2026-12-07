/**
 * Attaching files to a message by pasting or by dragging them onto the page. Pure helpers; the
 * message composer (MessageComposer.svelte) wires them to the browser events.
 */

/** Whether a drag carries files (rather than text, a link, or a group tab being reordered). */
export function dragHasFiles(types: readonly string[] | null | undefined): boolean {
	return !!types && types.includes('Files');
}

/**
 * Which files a paste should attach. Only a paste of files alone counts (an image or screenshot
 * copied to the clipboard): when it also carries text, as copying from a web page or document
 * does, the text is what people mean to paste, so nothing is attached.
 */
export function filesToAttachFromPaste(files: File[], plainText: string): File[] {
	return plainText.trim() === '' ? files : [];
}

/** Browsers name every pasted image "image.png"; that's the name to replace. */
const GENERIC_PASTE_NAME = /^image\.(png|jpe?g|gif|webp|avif|bmp|tiff?)$/i;

/**
 * A pasted image's name: the browser's generic "image.png" becomes "pasted-image-<time>.png" so
 * several pastes can be told apart. Real file names (files copied from a folder) are kept.
 */
export function pastedFileName(name: string, now: Date): string {
	const match = GENERIC_PASTE_NAME.exec(name);
	if (!match) return name;
	const pad = (n: number) => String(n).padStart(2, '0');
	const stamp =
		`${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-` +
		`${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
	return `pasted-image-${stamp}.${match[1].toLowerCase()}`;
}
