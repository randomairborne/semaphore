/**
 * Pinned messages, browser side: the one-line text shown in the yellow pinned bar at the bottom
 * of a channel. (Pinning itself is server/pins.ts.)
 */

export const PIN_PREVIEW_LENGTH = 200;

/**
 * What the pinned bar says about the message: its text on one line (shortened if long), or, for a
 * message that's only files, what it carried.
 */
export function pinPreview(message: { body: string; attachments: { name: string }[] }): string {
	const text = message.body.replace(/\s+/g, ' ').trim();
	if (text) return text.length > PIN_PREVIEW_LENGTH ? `${text.slice(0, PIN_PREVIEW_LENGTH - 1)}…` : text;
	const files = message.attachments;
	if (files.length === 1) return files[0].name;
	if (files.length > 1) return `${files[0].name} and ${files.length - 1} more file${files.length === 2 ? '' : 's'}`;
	return '';
}
