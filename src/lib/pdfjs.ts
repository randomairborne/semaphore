/**
 * Loads PDF.js on first use, in the browser only, so pages without a PDF open never download it.
 * The library and its worker are bundled by Vite and served from this server.
 */
type PdfJs = typeof import('pdfjs-dist');

let loading: Promise<PdfJs> | undefined;

export function loadPdfJs(): Promise<PdfJs> {
	loading ??= Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]).then(
		([pdfjs, worker]) => {
			pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
			return pdfjs;
		},
		(error: unknown) => {
			loading = undefined; // e.g. offline: let the next attempt try again
			throw error;
		}
	);
	return loading;
}
