import { describe, expect, it } from 'vitest';
import { dragHasFiles, filesToAttachFromPaste, pastedFileName } from './file-drop';

describe('dragHasFiles', () => {
	it('is true when files are being dragged in from outside the browser', () => {
		expect(dragHasFiles(['Files'])).toBe(true);
		expect(dragHasFiles(['text/uri-list', 'Files'])).toBe(true);
	});
	it('is false for text, links, and group tabs being reordered', () => {
		expect(dragHasFiles(['text/plain'])).toBe(false);
		expect(dragHasFiles(['text/uri-list', 'text/html'])).toBe(false);
		expect(dragHasFiles([])).toBe(false);
		expect(dragHasFiles(null)).toBe(false);
	});
});

describe('filesToAttachFromPaste', () => {
	const image = new File(['x'], 'image.png', { type: 'image/png' });
	it('attaches a pasted image or screenshot', () => {
		expect(filesToAttachFromPaste([image], '')).toEqual([image]);
		expect(filesToAttachFromPaste([image], '  \n')).toEqual([image]);
	});
	it('leaves pastes with text alone (copying from a page or document)', () => {
		expect(filesToAttachFromPaste([image], 'some words')).toEqual([]);
	});
	it('does nothing for a plain text paste', () => {
		expect(filesToAttachFromPaste([], 'hello')).toEqual([]);
	});
});

describe('pastedFileName', () => {
	const when = new Date(2026, 11, 7, 9, 5, 3); // 7 Dec 2026, 09:05:03 local time
	it.each([
		['image.png', 'pasted-image-20261207-090503.png'],
		['image.jpeg', 'pasted-image-20261207-090503.jpeg'],
		['IMAGE.PNG', 'pasted-image-20261207-090503.png'],
		['image.gif', 'pasted-image-20261207-090503.gif']
	])('renames the browser’s generic %s', (name, expected) => {
		expect(pastedFileName(name, when)).toBe(expected);
	});
	it.each([['holiday.png'], ['image-of-cat.png'], ['report.pdf'], ['image.txt']])('keeps a real file name: %s', (name) => {
		expect(pastedFileName(name, when)).toBe(name);
	});
});
