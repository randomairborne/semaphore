import { describe, expect, it } from 'vitest';
import { closePdf, openPdf, pdfViewer } from './pdf-viewer.svelte';

describe('pdf viewer state', () => {
	it('starts closed, opens a PDF and closes again', () => {
		expect(pdfViewer.pdf).toBeNull();
		openPdf({ src: '/files/3', name: 'plan.pdf', size: 2048 });
		expect(pdfViewer.pdf).toEqual({ src: '/files/3', name: 'plan.pdf', size: 2048 });
		openPdf({ src: '/files/4', name: 'other.pdf', size: 1 });
		expect(pdfViewer.pdf?.src).toBe('/files/4');
		closePdf();
		expect(pdfViewer.pdf).toBeNull();
	});
});
