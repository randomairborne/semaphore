import { readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { DB } from './db';
import { tooLargeMessage } from '../files';

/**
 * Uploaded files live in one folder, each under a random 32-hex-character name: what the
 * uploader called the file never touches the filesystem. They're received by
 * multipart.ts (streamed to disk), recorded in the `attachments` table, and only ever
 * served through /files/<id> to people allowed to see them.
 */

/** A stored upload, ready to attach to a message. */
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
 * An MP3: an ID3v2 tag ("ID3", major version 2–4), or a bare MPEG audio Layer III frame header
 * (11 sync bits; a valid version, bitrate and sample rate). Other MPEG layers and AAC don't match.
 */
function isMp3(b: Uint8Array): boolean {
	if (ascii(b, 0, 3) === 'ID3') return b[3] >= 2 && b[3] <= 4 && b[4] !== 0xff;
	if (b[0] !== 0xff || (b[1] & 0xe0) !== 0xe0) return false;
	const version = (b[1] >> 3) & 0b11; // 01 is reserved
	const layer = (b[1] >> 1) & 0b11; // 01 = Layer III
	const bitrate = b[2] >> 4; // 1111 is invalid
	const sampleRate = (b[2] >> 2) & 0b11; // 11 is reserved
	return version !== 0b01 && layer === 0b01 && bitrate !== 0b1111 && sampleRate !== 0b11;
}

/** Audio types played inline (with the browser's own player). Anything else is a download. */
const AUDIO_SIGNATURES: { mime: string; test: (b: Uint8Array) => boolean }[] = [{ mime: 'audio/mpeg', test: isMp3 }];

/**
 * A PDF: the "%PDF-" header followed by a version digit. The format lets the header sit anywhere
 * in the first 1024 bytes, but only 16 are sniffed and real files start with it.
 */
const isPdf = (b: Uint8Array) => ascii(b, 0, 5) === '%PDF-' && b[5] >= 0x30 && b[5] <= 0x39;

export const PDF_MIME = 'application/pdf';

/**
 * The MIME type to record for a file, decided from its first bytes, never from the client's
 * claim: a known image or audio type, a PDF, or application/octet-stream for everything else.
 */
export function sniffMimeType(bytes: Uint8Array): string {
	return (
		IMAGE_SIGNATURES.find((s) => s.test(bytes))?.mime ??
		AUDIO_SIGNATURES.find((s) => s.test(bytes))?.mime ??
		(isPdf(bytes) ? PDF_MIME : 'application/octet-stream')
	);
}

export const isInlineImage = (mimeType: string) => IMAGE_SIGNATURES.some((s) => s.mime === mimeType);
export const isInlineAudio = (mimeType: string) => AUDIO_SIGNATURES.some((s) => s.mime === mimeType);
/**
 * PDFs are shown in the app's own viewer (PDF.js, which fetches the bytes), never by the browser:
 * the file itself is still served as an opaque download, like any other non-image.
 */
export const isViewablePdf = (mimeType: string) => mimeType === PDF_MIME;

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

/** Remove stored files (e.g. after their channel or group was deleted). Missing files are fine. */
export function removeStoredFiles(dir: string, storedNames: Iterable<string>): void {
	for (const name of storedNames) {
		if (STORED_NAME_RE.test(name)) rmSync(join(dir, name), { force: true });
	}
}

/**
 * Delete files in `dir` that no attachment or profile picture refers to: leftovers from crashes
 * or interrupted uploads. Only files that look like ours are considered, and only once they're
 * older than `minAgeMs`, so an upload that's still being saved is never swept away.
 */
export function sweepOrphanUploads(db: DB, dir: string, minAgeMs = 60 * 60 * 1000, now = Date.now()): string[] {
	let names: string[];
	try {
		names = readdirSync(dir);
	} catch {
		return [];
	}
	const knownQuery = db.prepare(
		'SELECT 1 FROM attachments WHERE stored_name = ? UNION ALL SELECT 1 FROM users WHERE avatar_name = ?'
	);
	const known = { get: (name: string) => knownQuery.get(name, name) };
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
 * Response headers for serving an attachment. Images and audio are served inline (shown, or
 * played); everything else is forced to download. Either way the browser must not sniff a
 * different type or run anything in it, so an uploaded HTML or SVG file can't execute in
 * Semaphore's origin. Byte ranges are offered so audio can seek (Safari won't play without them).
 */
export function attachmentHeaders(a: { originalName: string; mimeType: string; size: number }): Record<string, string> {
	const inline = isInlineImage(a.mimeType) || isInlineAudio(a.mimeType);
	const asciiName = a.originalName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
	return {
		'content-type': inline ? a.mimeType : 'application/octet-stream',
		'content-length': String(a.size),
		'content-disposition': `${inline ? 'inline' : 'attachment'}; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(a.originalName)}`,
		'accept-ranges': 'bytes',
		'x-content-type-options': 'nosniff',
		'content-security-policy': "default-src 'none'; sandbox",
		'cache-control': 'private, max-age=3600'
	};
}

/**
 * The byte range a `Range` header asks for, for a file of `size` bytes: `{ start, end }`
 * (inclusive), null to send the whole file (no header, or one we don't serve: several ranges,
 * other units, garbage), or 'unsatisfiable' when it lies wholly outside the file (answer 416).
 */
export function parseRange(header: string | null, size: number): { start: number; end: number } | null | 'unsatisfiable' {
	if (!header) return null;
	const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
	if (!match || (match[1] === '' && match[2] === '')) return null;
	let start: number;
	let end: number;
	if (match[1] === '') {
		// "-N": the last N bytes.
		const suffix = Number(match[2]);
		if (suffix === 0) return 'unsatisfiable';
		start = Math.max(0, size - suffix);
		end = size - 1;
	} else {
		start = Number(match[1]);
		const requestedEnd = match[2] === '' ? Infinity : Number(match[2]);
		if (requestedEnd < start) return null; // backwards, so malformed: ignore it
		end = Math.min(requestedEnd, size - 1);
	}
	if (start >= size || size === 0) return 'unsatisfiable';
	return { start, end };
}
