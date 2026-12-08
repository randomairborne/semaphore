import type { ViewedPdf } from './pdf-viewer';

/**
 * The PDF showing in the viewer, if any. One viewer for the whole page (in the root layout);
 * attachments open it. Only changed in the browser, so it's never shared between requests.
 */
export const pdfViewer = $state<{ pdf: ViewedPdf | null }>({ pdf: null });

export function openPdf(pdf: ViewedPdf): void {
	pdfViewer.pdf = pdf;
}

export function closePdf(): void {
	pdfViewer.pdf = null;
}
