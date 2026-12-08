import { existsSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
	attachmentHeaders,
	isInlineAudio,
	isInlineImage,
	isViewablePdf,
	parseRange,
	removeStoredFiles,
	sanitizeFileName,
	sniffMimeType,
	sweepOrphanUploads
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

describe('PDF sniffing', () => {
	it.each([
		['PDF 1.7', text('%PDF-1.7\n%âãÏÓ')],
		['PDF 2.0', text('%PDF-2.0\n')],
		['PDF 1.4', text('%PDF-1.4')]
	])('recognises %s as application/pdf', (_, b) => {
		expect(sniffMimeType(b)).toBe('application/pdf');
		expect(isViewablePdf('application/pdf')).toBe(true);
		expect(isInlineImage('application/pdf')).toBe(false);
		expect(isInlineAudio('application/pdf')).toBe(false);
	});
	it.each([
		['text mentioning %PDF- later on', text('notes: %PDF-1.7')],
		['a header with no version', text('%PDF-')],
		['a header with a non-digit version', text('%PDF-x.y')],
		['a PostScript file', text('%!PS-Adobe-3.0')],
		['lowercase', text('%pdf-1.7')]
	])('does not mistake %s for a PDF', (_, b) => {
		expect(sniffMimeType(b)).toBe('application/octet-stream');
	});
	it('only calls the recorded PDF type viewable', () => {
		for (const mime of ['application/octet-stream', 'image/png', 'audio/mpeg', 'application/x-pdf']) {
			expect(isViewablePdf(mime)).toBe(false);
		}
	});
});

describe('MP3 sniffing', () => {
	it.each([
		['an ID3v2.3 tag', bytes(0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0x1f, 0x76)],
		['an ID3v2.4 tag', bytes(0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 10)],
		['an MPEG-1 Layer III frame (128 kbps, 44.1 kHz)', bytes(0xff, 0xfb, 0x90, 0x64, 0, 0)],
		['an MPEG-2 Layer III frame', bytes(0xff, 0xf3, 0x64, 0xc4, 0, 0)],
		['an MPEG-2.5 Layer III frame', bytes(0xff, 0xe3, 0x18, 0xc4, 0, 0)]
	])('recognises %s as audio/mpeg', (_, b) => {
		expect(sniffMimeType(b)).toBe('audio/mpeg');
		expect(isInlineAudio('audio/mpeg')).toBe(true);
		expect(isInlineImage('audio/mpeg')).toBe(false);
	});
	it.each([
		['AAC (ADTS)', bytes(0xff, 0xf1, 0x50, 0x80, 0, 0)],
		['MPEG Layer II', bytes(0xff, 0xfd, 0x90, 0x64, 0, 0)],
		['a reserved MPEG version', bytes(0xff, 0xeb, 0x90, 0x64, 0, 0)],
		['an invalid bitrate', bytes(0xff, 0xfb, 0xf0, 0x64, 0, 0)],
		['a reserved sample rate', bytes(0xff, 0xfb, 0x9c, 0x64, 0, 0)],
		['a malformed ID3 version', bytes(0x49, 0x44, 0x33, 9, 0, 0, 0, 0, 0, 0)],
		['text that starts "ID3"', text('ID3 notes about tags')],
		['too short to tell', bytes(0xff)]
	])('does not mistake %s for an MP3', (_, b) => {
		expect(sniffMimeType(b)).toBe('application/octet-stream');
	});
	it('still recognises a JPEG (which also starts with 0xFF)', () => {
		expect(sniffMimeType(bytes(0xff, 0xd8, 0xff, 0xe0, 0, 0))).toBe('image/jpeg');
	});
});

describe('parseRange', () => {
	it.each([
		['bytes=0-1', 100, { start: 0, end: 1 }],
		['bytes=10-', 100, { start: 10, end: 99 }],
		['bytes=-10', 100, { start: 90, end: 99 }],
		['bytes=-500', 100, { start: 0, end: 99 }],
		['bytes=50-5000', 100, { start: 50, end: 99 }],
		[' bytes=0-0 ', 100, { start: 0, end: 0 }]
	])('%j of %i bytes → %j', (header, size, expected) => {
		expect(parseRange(header, size)).toEqual(expected);
	});
	it.each([[null], [''], ['bytes=0-1,5-9'], ['items=0-1'], ['bytes=-'], ['bytes=abc'], ['bytes=9-3']])(
		'%j means the whole file',
		(header) => {
			expect(parseRange(header, 100)).toBeNull();
		}
	);
	it.each([['bytes=100-'], ['bytes=200-300'], ['bytes=-0']])('%j is unsatisfiable for 100 bytes', (header) => {
		expect(parseRange(header, 100)).toBe('unsatisfiable');
	});
	it('any range is unsatisfiable for an empty file', () => {
		expect(parseRange('bytes=0-', 0)).toBe('unsatisfiable');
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
	it('serves MP3s inline with their type, so they play in place, and offers byte ranges', () => {
		const h = attachmentHeaders({ originalName: 'song.mp3', mimeType: 'audio/mpeg', size: 12 });
		expect(h['content-type']).toBe('audio/mpeg');
		expect(h['content-disposition']).toMatch(/^inline; filename="song.mp3"/);
		expect(h['accept-ranges']).toBe('bytes');
		expect(h['x-content-type-options']).toBe('nosniff');
		expect(h['content-security-policy']).toBe("default-src 'none'; sandbox");
	});
	it('still forces PDFs to download as an opaque type: only the in-app viewer shows them', () => {
		const h = attachmentHeaders({ originalName: 'plan.pdf', mimeType: 'application/pdf', size: 5 });
		expect(h['content-type']).toBe('application/octet-stream');
		expect(h['content-disposition']).toMatch(/^attachment; filename="plan.pdf"/);
		expect(h['accept-ranges']).toBe('bytes'); // PDF.js fetches large files in ranges
		expect(h['content-security-policy']).toBe("default-src 'none'; sandbox");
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
