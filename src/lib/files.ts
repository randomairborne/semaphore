/** File-upload rules and wording shared by the browser (early checks) and the server (the real ones). */

export const MAX_FILES_PER_MESSAGE = 10;
const MB = 1024 * 1024;

/** "512 B", "14.2 KB", "3 MB" */
export function formatBytes(bytes: number): string {
	if (bytes < 1024) return `${bytes} B`;
	const [value, unit] = bytes < MB ? [bytes / 1024, 'KB'] : bytes < 1024 * MB ? [bytes / MB, 'MB'] : [bytes / (1024 * MB), 'GB'];
	return `${value >= 10 || Number.isInteger(value) ? Math.round(value) : value.toFixed(1)} ${unit}`;
}

/** "Files can be at most 10 MB." */
export function tooLargeMessage(maxBytes: number): string {
	const mb = maxBytes / MB;
	return `Files can be at most ${Number.isInteger(mb) ? mb : mb.toFixed(1)} MB.`;
}

/**
 * Check files chosen in the browser before uploading them, so people find out immediately
 * rather than after a long upload. Returns the problem to show, or null if they're fine.
 */
export function checkSelectedFiles(files: { name: string; size: number }[], maxBytes: number): string | null {
	if (files.length > MAX_FILES_PER_MESSAGE) return `You can attach at most ${MAX_FILES_PER_MESSAGE} files to a message.`;
	const tooBig = files.find((f) => f.size > maxBytes);
	if (tooBig) return `“${tooBig.name}” is ${formatBytes(tooBig.size)}. ${tooLargeMessage(maxBytes)}`;
	const empty = files.find((f) => f.size === 0);
	if (empty) return `“${empty.name}” is empty.`;
	return null;
}
