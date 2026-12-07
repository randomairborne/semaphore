import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
	attachmentHeaders,
	isInlineImage,
	removeStoredFiles,
	sanitizeFileName,
	saveUpload,
	sniffMimeType,
	sweepOrphanUploads,
	tooLargeMessage
} from './uploads';
import { testDb } from './test-utils';

const bytes = (...b: number[]) => new Uint8Array(b);
const text = (s: string) => new TextEncoder().encode(s);
const PNG = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13);

let dir: string | undefined;
afterEach(() => {
	if (dir) rmSync(dir, { recursive: true, force: true });
	dir = undefined;
});
const tempDir = () => (dir = mkdtempSync(join(tmpdir(), 'uploads-')));

describe('sniffMimeType', () => {
	it.each([
		['png', PNG, 'image/png'],
		['jpeg', bytes(0xff, 0xd8, 0xff, 0xe0, 0, 0), 'image/jpeg'],
		['gif', text('GIF89a....'), 'image/gif'],
		['webp', text('RIFF\0\0\0\0WEBPVP8 '), 'image/webp'],
		['avif', text('\0\0\0\x1cftypavif'), 'image/avif']
	])('recognises %s from its bytes', (_, b, mime) => {
		expect(sniffMimeType(b)).toBe(mime);
		expect(isInlineImage(mime)).toBe(true);
	});
	it.each([
		['SVG (can carry scripts)', text('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')],
		['HTML', text('<!doctype html><script>alert(1)</script>')],
		['PDF', text('%PDF-1.7')],
		['plain text', text('hello')],
		['too short to tell', bytes(0x89)]
	])('treats %s as a plain download', (_, b) => {
		expect(sniffMimeType(b)).toBe('application/octet-stream');
	});
	it('ignores what the file is called', () => {
		// sniffMimeType only sees bytes, so "photo.png" containing HTML stays a download.
		expect(sniffMimeType(text('<html>'))).toBe('application/octet-stream');
	});
});

describe('sanitizeFileName', () => {
	it.each([
		['report.pdf', 'report.pdf'],
		['../../etc/passwd', 'passwd'],
		['C:\\Users\\me\\photo.png', 'photo.png'],
		['bad\u0000name\n.txt', 'badname.txt'],
		['a<b>c:d"e|f?g*h.txt', 'abcdefgh.txt'],
		['  spaced   out .txt ', 'spaced out .txt'],
		['.hidden', 'hidden'],
		['', 'file'],
		['...', 'file'],
		['日本語のファイル.png', '日本語のファイル.png']
	])('%j -> %j', (input, expected) => expect(sanitizeFileName(input)).toBe(expected));
	it('caps long names but keeps the extension', () => {
		const out = sanitizeFileName(`${'x'.repeat(300)}.jpeg`);
		expect(out).toHaveLength(120);
		expect(out.endsWith('.jpeg')).toBe(true);
	});
});

describe('saveUpload', () => {
	it('stores the bytes under a random name, recording the sanitized name and sniffed type', async () => {
		const d = tempDir();
		const saved = await saveUpload(d, { name: '../evil/cat.png', bytes: PNG }, 1024);
		expect(saved).toMatchObject({ originalName: 'cat.png', mimeType: 'image/png', size: PNG.byteLength });
		expect(saved.storedName).toMatch(/^[0-9a-f]{32}$/);
		expect(readdirSync(d)).toEqual([saved.storedName]); // no .partial left, no user-chosen name
		expect(new Uint8Array(readFileSync(join(d, saved.storedName)))).toEqual(PNG);
	});
	it('gives every upload its own name', async () => {
		const d = tempDir();
		const a = await saveUpload(d, { name: 'same.txt', bytes: text('a') }, 1024);
		const b = await saveUpload(d, { name: 'same.txt', bytes: text('b') }, 1024);
		expect(a.storedName).not.toBe(b.storedName);
	});
	it('rejects files over the limit with 413, writing nothing', async () => {
		const d = tempDir();
		await expect(saveUpload(d, { name: 'big.bin', bytes: new Uint8Array(1025) }, 1024)).rejects.toMatchObject({
			status: 413
		});
		expect(readdirSync(d)).toEqual([]);
	});
	it('accepts a file exactly at the limit', async () => {
		const d = tempDir();
		await expect(saveUpload(d, { name: 'ok.bin', bytes: new Uint8Array(1024) }, 1024)).resolves.toBeDefined();
	});
	it('rejects empty files', async () => {
		const d = tempDir();
		await expect(saveUpload(d, { name: 'empty', bytes: new Uint8Array(0) }, 1024)).rejects.toMatchObject({
			status: 400
		});
	});
	it('creates the uploads folder if needed', async () => {
		const d = join(tempDir(), 'nested', 'uploads');
		await saveUpload(d, { name: 'x.txt', bytes: text('x') }, 1024);
		expect(readdirSync(d)).toHaveLength(1);
	});
});

describe('tooLargeMessage', () => {
	it('states the limit in MB', () => {
		expect(tooLargeMessage(10 * 1024 * 1024)).toBe('Files can be at most 10 MB.');
		expect(tooLargeMessage(2.5 * 1024 * 1024)).toBe('Files can be at most 2.5 MB.');
	});
});

describe('removeStoredFiles / sweepOrphanUploads', () => {
	const HOUR = 60 * 60 * 1000;
	const name = (c: string) => c.repeat(32);
	const age = (path: string, ms: number) => {
		const t = (Date.now() - ms) / 1000;
		utimesSync(path, t, t);
	};

	it('removes the named stored files only', () => {
		const d = tempDir();
		for (const n of [name('a'), name('b'), 'notes.txt']) writeFileSync(join(d, n), 'x');
		removeStoredFiles(d, [name('a'), '../notes.txt', 'notes.txt', name('c')]);
		expect(readdirSync(d).sort()).toEqual([name('b'), 'notes.txt'].sort());
	});

	it('deletes old unreferenced files, keeping referenced, recent and unrelated ones', () => {
		const d = tempDir();
		const db = testDb();
		db.exec(`
			INSERT INTO users (id, email, handle, display_name, password_hash) VALUES (1, 'a@b.co', 'a', 'A', 'x');
			INSERT INTO groups (id, name, owner_id) VALUES (1, 'G', 1);
			INSERT INTO channels (id, group_id, name) VALUES (1, 1, 'general');
			INSERT INTO messages (id, channel_id, user_id, body) VALUES (1, 1, 1, '');
			INSERT INTO attachments (message_id, stored_name, original_name, mime_type, size)
				VALUES (1, '${name('a')}', 'kept.txt', 'application/octet-stream', 1);
		`);
		const files = {
			referenced: name('a'),
			orphan: name('b'),
			recentOrphan: name('c'),
			oldPartial: `${name('d')}.partial`,
			unrelated: 'README.txt'
		};
		for (const f of Object.values(files)) writeFileSync(join(d, f), 'x');
		for (const f of [files.referenced, files.orphan, files.oldPartial, files.unrelated]) age(join(d, f), 2 * HOUR);

		const removed = sweepOrphanUploads(db, d, HOUR);
		expect(removed.sort()).toEqual([files.orphan, files.oldPartial].sort());
		expect(readdirSync(d).sort()).toEqual([files.referenced, files.recentOrphan, files.unrelated].sort());
	});

	it('copes with a missing folder', () => {
		expect(sweepOrphanUploads(testDb(), join(tmpdir(), 'does-not-exist-semaphore'))).toEqual([]);
		expect(existsSync(join(tmpdir(), 'does-not-exist-semaphore'))).toBe(false);
	});
});

describe('attachmentHeaders', () => {
	it('shows images inline with their type', () => {
		const h = attachmentHeaders({ originalName: 'cat.png', mimeType: 'image/png', size: 12 });
		expect(h['content-type']).toBe('image/png');
		expect(h['content-disposition']).toMatch(/^inline; filename="cat.png"/);
		expect(h['content-length']).toBe('12');
	});
	it('forces everything else to download as an opaque type', () => {
		const h = attachmentHeaders({ originalName: 'page.html', mimeType: 'application/octet-stream', size: 5 });
		expect(h['content-type']).toBe('application/octet-stream');
		expect(h['content-disposition']).toMatch(/^attachment; /);
	});
	it('always forbids sniffing and script execution', () => {
		for (const mimeType of ['image/png', 'application/octet-stream']) {
			const h = attachmentHeaders({ originalName: 'x', mimeType, size: 1 });
			expect(h['x-content-type-options']).toBe('nosniff');
			expect(h['content-security-policy']).toBe("default-src 'none'; sandbox");
		}
	});
	it('encodes non-ASCII names and neutralises quotes', () => {
		const h = attachmentHeaders({ originalName: 'naïve "plan".pdf', mimeType: 'application/octet-stream', size: 1 });
		expect(h['content-disposition']).toBe(
			`attachment; filename="na_ve _plan_.pdf"; filename*=UTF-8''na%C3%AFve%20%22plan%22.pdf`
		);
	});
});
