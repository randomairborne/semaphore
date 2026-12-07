import { randomBytes } from 'node:crypto';
import { mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { DB } from './db';
import { ChatError } from './types';
import { tooLargeMessage } from '../files';

/**
 * Uploaded files live in one folder, each under a random 32-hex-character name: what the
 * uploader called the file never touches the filesystem. Their metadata is in the
 * `attachments` table, and they're only ever served through /files/<id> to group members.
 */

/** A saved upload, ready to attach to a message. */
export interface StoredUpload {
	storedName: string;
	originalName: string;
	mimeType: string;
	size: number;
}

const STORED_NAME_RE = /^[0-9a-f]{32}$/;
const PARTIAL_SUFFIX = '.partial';

/** Image types shown inline. Anything else, SVG included, is only ever offered as a download. */
const IMAGE_SIGNATURES: { mime: string; test: (b: Uint8Array) => boolean }[] = [
	{ mime: 'image/png', test: (b) => startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) },
	{ mime: 'image/jpeg', test: (b) => startsWith(b, [0xff, 0xd8, 0xff]) },
	{ mime: 'image/gif', test: (b) => ascii(b, 0, 6) === 'GIF87a' || ascii(b, 0, 6) === 'GIF89a' },
	{ mime: 'image/webp', test: (b) => ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 12) === 'WEBP' },
	{ mime: 'image/avif', test: (b) => ascii(b, 4, 8) === 'ftyp' && ['avif', 'avis'].includes(ascii(b, 8, 12)) }
];

const startsWith = (b: Uint8Array, sig: number[]) => sig.every((byte, i) => b[i] === byte);
const ascii = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.subarray(from, to));

/**
 * The MIME type to record for a file, decided from its first bytes, never from the
 * client's claim: a known image type, or application/octet-stream for everything else.
 */
export function sniffMimeType(bytes: Uint8Array): string {
	return IMAGE_SIGNATURES.find((s) => s.test(bytes))?.mime ?? 'application/octet-stream';
}

export const isInlineImage = (mimeType: string) => IMAGE_SIGNATURES.some((s) => s.mime === mimeType);

/**
 * Make an uploader's filename safe to store and show: drop any path, control characters
 * and characters that are trouble in filenames, and cap the length (keeping the extension).
 */
export function sanitizeFileName(name: string): string {
	const base = name.split(/[\\/]/).pop() ?? '';
	const cleaned = base
		// eslint-disable-next-line no-control-regex
		.replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '')
		.replace(/\s+/g, ' ')
		.trim()
		.replace(/^\.+/, '');
	if (!cleaned) return 'file';
	if (cleaned.length <= 120) return cleaned;
	const dot = cleaned.lastIndexOf('.');
	const ext = dot > 0 && cleaned.length - dot <= 10 ? cleaned.slice(dot) : '';
	return cleaned.slice(0, 120 - ext.length) + ext;
}

export { tooLargeMessage };

/**
 * Validate and write an uploaded file into `dir` under a fresh random name. It's written as
 * `<name>.partial` and renamed when complete, so a crash never leaves a half file under a
 * real name. Returns what to record in the attachments table.
 */
export async function saveUpload(
	dir: string,
	file: { name: string; bytes: Uint8Array },
	maxBytes: number
): Promise<StoredUpload> {
	if (file.bytes.byteLength === 0) throw new ChatError(400, 'That file is empty.');
	if (file.bytes.byteLength > maxBytes) throw new ChatError(413, tooLargeMessage(maxBytes));
	mkdirSync(dir, { recursive: true });
	const storedName = randomBytes(16).toString('hex');
	const finalPath = join(dir, storedName);
	const partialPath = finalPath + PARTIAL_SUFFIX;
	try {
		await writeFile(partialPath, file.bytes, { flag: 'wx', mode: 0o640 });
		renameSync(partialPath, finalPath);
	} catch (err) {
		rmSync(partialPath, { force: true });
		throw err;
	}
	return {
		storedName,
		originalName: sanitizeFileName(file.name),
		mimeType: sniffMimeType(file.bytes),
		size: file.bytes.byteLength
	};
}

/** Remove stored files (e.g. after their channel or group was deleted). Missing files are fine. */
export function removeStoredFiles(dir: string, storedNames: Iterable<string>): void {
	for (const name of storedNames) {
		if (STORED_NAME_RE.test(name)) rmSync(join(dir, name), { force: true });
	}
}

/**
 * Delete files in `dir` that no attachment refers to: leftovers from crashes or interrupted
 * uploads. Only files that look like ours are considered, and only once they're older than
 * `minAgeMs`, so an upload that's still being saved is never swept away.
 */
export function sweepOrphanUploads(db: DB, dir: string, minAgeMs = 60 * 60 * 1000, now = Date.now()): string[] {
	let names: string[];
	try {
		names = readdirSync(dir);
	} catch {
		return [];
	}
	const known = db.prepare('SELECT 1 FROM attachments WHERE stored_name = ?');
	const removed: string[] = [];
	for (const name of names) {
		const stored = name.endsWith(PARTIAL_SUFFIX) ? name.slice(0, -PARTIAL_SUFFIX.length) : name;
		if (!STORED_NAME_RE.test(stored)) continue;
		const path = join(dir, name);
		if (now - statSync(path).mtimeMs < minAgeMs) continue;
		if (name === stored && known.get(stored)) continue;
		rmSync(path, { force: true });
		removed.push(name);
	}
	return removed;
}

/**
 * Response headers for serving an attachment. Images are shown inline; everything else is
 * forced to download. Either way the browser must not sniff a different type or run
 * anything in it, so an uploaded HTML or SVG file can't execute in Semaphore's origin.
 */
export function attachmentHeaders(a: { originalName: string; mimeType: string; size: number }): Record<string, string> {
	const inline = isInlineImage(a.mimeType);
	const asciiName = a.originalName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
	return {
		'content-type': inline ? a.mimeType : 'application/octet-stream',
		'content-length': String(a.size),
		'content-disposition': `${inline ? 'inline' : 'attachment'}; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(a.originalName)}`,
		'x-content-type-options': 'nosniff',
		'content-security-policy': "default-src 'none'; sandbox",
		'cache-control': 'private, max-age=3600'
	};
}
