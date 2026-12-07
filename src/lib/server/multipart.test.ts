import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { receiveUpload, type ReceiveOptions } from './multipart';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 1, 2, 3, 4, 5, 6]);
const KB = 1024;

let dir: string | undefined;
afterEach(() => {
	if (dir) rmSync(dir, { recursive: true, force: true });
	dir = undefined;
});

function setup(options: Partial<ReceiveOptions> = {}) {
	const root = (dir = mkdtempSync(join(tmpdir(), 'multipart-')));
	const opts: ReceiveOptions = { dir: join(root, 'uploads'), maxFileBytes: 64 * KB, filesRefused: null, ...options };
	const receive = (form: FormData | URLSearchParams | string, headers?: Record<string, string>) =>
		receiveUpload(new Request('http://localhost/', { method: 'POST', body: form, headers }), opts);
	const stored = () => {
		try {
			return readdirSync(opts.dir);
		} catch {
			return [];
		}
	};
	return { opts, receive, stored };
}

const form = (body: string, ...files: File[]) => {
	const f = new FormData();
	f.set('body', body);
	for (const file of files) f.append('files', file);
	return f;
};

describe('receiveUpload', () => {
	it('streams files to disk under random names, returning text fields and file details', async () => {
		const { opts, receive, stored } = setup();
		const result = await receive(
			form('hello', new File([PNG], '../cat.png'), new File(['meeting notes'], 'notes.txt'))
		);
		expect(result.fields).toEqual({ body: 'hello' });
		expect(result.files.map(({ originalName, mimeType, size }) => ({ originalName, mimeType, size }))).toEqual([
			{ originalName: 'cat.png', mimeType: 'image/png', size: PNG.byteLength },
			{ originalName: 'notes.txt', mimeType: 'application/octet-stream', size: 13 }
		]);
		expect(stored().sort()).toEqual(result.files.map((f) => f.storedName).sort());
		expect(readFileSync(join(opts.dir, result.files[1].storedName), 'utf8')).toBe('meeting notes');
	});

	it('keeps files in the order they were attached, however fast each is written', async () => {
		const { receive } = setup({ maxFileBytes: 4 * 1024 * KB });
		const big = new File([new Uint8Array(2 * 1024 * KB)], 'first-big.bin');
		const tiny = new File(['x'], 'second-tiny.txt');
		const { files } = await receive(form('', big, tiny));
		expect(files.map((f) => f.originalName)).toEqual(['first-big.bin', 'second-tiny.txt']);
	});

	it('handles a file bigger than a single stream chunk byte-for-byte', async () => {
		const { opts, receive } = setup({ maxFileBytes: 4 * 1024 * KB });
		const big = new Uint8Array(3 * 1024 * KB).map((_, i) => i % 251);
		const { files } = await receive(form('', new File([big], 'big.bin')));
		expect(files[0].size).toBe(big.byteLength);
		expect(new Uint8Array(readFileSync(join(opts.dir, files[0].storedName)))).toEqual(big);
	});

	it('ignores an empty file input', async () => {
		const { receive, stored } = setup();
		const f = form('just text');
		f.append('files', new File([], ''));
		expect(await receive(f)).toEqual({ fields: { body: 'just text' }, files: [] });
		expect(stored()).toEqual([]);
	});

	it('rejects a file over the limit with 413 and leaves nothing on disk', async () => {
		const { receive, stored } = setup({ maxFileBytes: 10 * KB });
		await expect(
			receive(form('x', new File(['ok'], 'small.txt'), new File([new Uint8Array(11 * KB)], 'big.bin')))
		).rejects.toMatchObject({ status: 413, message: 'Files can be at most 10 KB.' });
		expect(stored()).toEqual([]);
	});

	it('accepts a file exactly at the limit', async () => {
		const { receive } = setup({ maxFileBytes: 10 * KB });
		await expect(receive(form('x', new File([new Uint8Array(10 * KB)], 'exact.bin')))).resolves.toMatchObject({
			files: [{ size: 10 * KB }]
		});
	});

	it('rejects too many files, writing nothing', async () => {
		const { receive, stored } = setup({ maxFiles: 2 });
		const files = [1, 2, 3].map((i) => new File([`file ${i}`], `${i}.txt`));
		await expect(receive(form('x', ...files))).rejects.toMatchObject({ status: 400, message: /at most 2 files/ });
		expect(stored()).toEqual([]);
	});

	it('refuses files where uploads are off, before storing anything', async () => {
		const { receive, stored } = setup({ filesRefused: 'File uploads are turned off in #general.' });
		await expect(receive(form('x', new File([PNG], 'cat.png')))).rejects.toMatchObject({
			status: 403,
			message: 'File uploads are turned off in #general.'
		});
		expect(stored()).toEqual([]);
	});

	it('still accepts text-only messages where uploads are off', async () => {
		const { receive } = setup({ filesRefused: 'off' });
		expect(await receive(form('hi'))).toEqual({ fields: { body: 'hi' }, files: [] });
	});

	it('rejects empty files by name', async () => {
		const { receive, stored } = setup();
		await expect(receive(form('x', new File([], 'blank.txt')))).rejects.toMatchObject({
			status: 400,
			message: '“blank.txt” is empty.'
		});
		expect(stored()).toEqual([]);
	});

	it('rejects oversized text fields', async () => {
		const { receive } = setup({ maxFieldBytes: 100 });
		await expect(receive(form('x'.repeat(101)))).rejects.toMatchObject({ status: 400, message: /too long/ });
	});

	it('only stores parts from the file input', async () => {
		const { receive, stored } = setup();
		const f = form('x');
		f.append('other', new File(['sneaky'], 'other.txt'));
		expect((await receive(f)).files).toEqual([]);
		expect(stored()).toEqual([]);
	});

	it('reads url-encoded forms as plain fields', async () => {
		const { receive } = setup();
		expect(await receive(new URLSearchParams({ body: 'plain' }))).toEqual({ fields: { body: 'plain' }, files: [] });
	});

	it('rejects a malformed multipart body', async () => {
		const { receive, stored } = setup();
		await expect(
			receive('--nope\r\nContent-Disposition: form-data; name="files"; filename="x.txt"\r\n\r\npartial', {
				'content-type': 'multipart/form-data; boundary=nope'
			})
		).rejects.toMatchObject({ status: 400 });
		expect(stored()).toEqual([]);
	});

	it('turns a request cut off by the server-wide size limit into a 413', async () => {
		const { opts, stored } = setup({ maxFileBytes: 10 * KB });
		const encoded = new Request('http://localhost/', { method: 'POST', body: form('x', new File([PNG], 'cat.png')) });
		const bytes = new Uint8Array(await encoded.arrayBuffer());
		let sent = false;
		const body = new ReadableStream<Uint8Array>({
			pull(controller) {
				if (!sent) {
					controller.enqueue(bytes.subarray(0, 120));
					sent = true;
				} else {
					controller.error(Object.assign(new Error('Payload Too Large'), { status: 413 }));
				}
			}
		});
		const request = new Request('http://localhost/', {
			method: 'POST',
			body,
			headers: { 'content-type': encoded.headers.get('content-type')! },
			duplex: 'half'
		} as RequestInit);
		await expect(receiveUpload(request, opts)).rejects.toMatchObject({ status: 413 });
		expect(stored()).toEqual([]);
	});
});
