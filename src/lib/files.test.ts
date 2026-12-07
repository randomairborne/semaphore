import { describe, expect, it } from 'vitest';
import { MAX_FILES_PER_MESSAGE, checkSelectedFiles, formatBytes, tooLargeMessage } from './files';

const MB = 1024 * 1024;

describe('formatBytes', () => {
	it.each([
		[0, '0 B'],
		[512, '512 B'],
		[1024, '1 KB'],
		[1536, '1.5 KB'],
		[14_540, '14 KB'],
		[MB, '1 MB'],
		[2.25 * MB, '2.3 MB'],
		[250 * MB, '250 MB'],
		[3 * 1024 * MB, '3 GB']
	])('%i -> %s', (bytes, text) => expect(formatBytes(bytes)).toBe(text));
});

describe('tooLargeMessage', () => {
	it('states the limit in MB', () => {
		expect(tooLargeMessage(10 * MB)).toBe('Files can be at most 10 MB.');
		expect(tooLargeMessage(2.5 * MB)).toBe('Files can be at most 2.5 MB.');
	});
	it('states small limits in KB rather than "0.0 MB"', () => {
		expect(tooLargeMessage(500 * 1024)).toBe('Files can be at most 500 KB.');
	});
});

describe('checkSelectedFiles', () => {
	const max = 10 * MB;
	it('accepts files within the limits', () => {
		expect(checkSelectedFiles([{ name: 'a.png', size: 5 * MB }, { name: 'b.pdf', size: max }], max)).toBeNull();
		expect(checkSelectedFiles([], max)).toBeNull();
	});
	it('names the file that is too large', () => {
		expect(checkSelectedFiles([{ name: 'ok.txt', size: 1 }, { name: 'huge.mov', size: 12 * MB }], max)).toBe(
			'“huge.mov” is 12 MB. Files can be at most 10 MB.'
		);
	});
	it('rejects empty files', () => {
		expect(checkSelectedFiles([{ name: 'blank.txt', size: 0 }], max)).toBe('“blank.txt” is empty.');
	});
	it(`allows at most ${MAX_FILES_PER_MESSAGE} files`, () => {
		const files = Array.from({ length: MAX_FILES_PER_MESSAGE + 1 }, (_, i) => ({ name: `${i}`, size: 1 }));
		expect(checkSelectedFiles(files, max)).toMatch(/at most 10 files/);
	});
});
