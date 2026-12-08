/**
 * The PDF viewer: clicking an uploaded PDF shows it over the page, drawn by PDF.js, instead of
 * downloading it. Pure helpers and settings; the shared state is in pdf-viewer.svelte.ts and the
 * drawing in PdfViewer.svelte.
 *
 * This module is also imported by scripts/pdfjs-assets.ts (run by Vite), so it has no imports.
 */

export interface ViewedPdf {
	/** Where the file is served (/files/<id>). */
	src: string;
	name: string;
	size: number;
}

/** Where PDF.js's data files are served from: our own server, never a CDN. */
export const PDFJS_ASSET_BASE = '/pdfjs/';
/** The pdfjs-dist folders served there (scripts/pdfjs-assets.ts). */
export const PDFJS_ASSET_DIRS = ['cmaps', 'standard_fonts', 'wasm', 'iccs'] as const;

/**
 * The options passed to PDF.js's getDocument for a file. Uploaded PDFs are untrusted, so:
 * - `isEvalSupported: false`: fonts are never compiled with `new Function`, the path used by
 *   CVE-2024-4367 (script execution from a crafted font);
 * - XFA forms are off, and no annotation layer is drawn, so a PDF can't add links or forms;
 * - PDF scripts never run (that needs PDF.js's scripting sandbox, which isn't loaded or shipped).
 * Every data URL is on this server.
 */
export function documentOptions(src: string) {
	return {
		url: src,
		cMapUrl: `${PDFJS_ASSET_BASE}cmaps/`,
		cMapPacked: true,
		standardFontDataUrl: `${PDFJS_ASSET_BASE}standard_fonts/`,
		wasmUrl: `${PDFJS_ASSET_BASE}wasm/`,
		iccUrl: `${PDFJS_ASSET_BASE}iccs/`,
		isEvalSupported: false,
		enableXfa: false
	};
}

/** Zoom levels, as multiples of "fit to width". */
export const ZOOM_STEPS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4] as const;
const MIN_ZOOM = ZOOM_STEPS[0];
const MAX_ZOOM = ZOOM_STEPS[ZOOM_STEPS.length - 1];

/** The next zoom step above `zoom` (staying at the largest). */
export const zoomIn = (zoom: number) => ZOOM_STEPS.find((z) => z > zoom + 1e-9) ?? MAX_ZOOM;
/** The next zoom step below `zoom` (staying at the smallest). */
export const zoomOut = (zoom: number) => [...ZOOM_STEPS].reverse().find((z) => z < zoom - 1e-9) ?? MIN_ZOOM;

/**
 * The PDF.js scale that makes a page `pageWidth` units wide (at scale 1) fill `available` CSS
 * pixels. Small pages aren't blown up past twice their size, and a hidden or not yet measured
 * viewer (width 0) still gets a usable scale.
 */
export function fitWidthScale(pageWidth: number, available: number): number {
	if (!(pageWidth > 0) || !(available > 0)) return 1;
	return Math.min(available / pageWidth, 2);
}

/** Browsers refuse canvases much larger than this (iOS Safari: 16.7 megapixels). */
export const MAX_CANVAS_PIXELS = 16_777_216;

/**
 * The canvas to draw a page shown at `cssWidth` × `cssHeight` CSS pixels into: sharp on high-DPI
 * screens (one canvas pixel per device pixel), but scaled down when that would exceed the
 * browser's canvas limit. `outputScale` is the canvas pixels per CSS pixel.
 */
export function canvasSize(
	cssWidth: number,
	cssHeight: number,
	devicePixelRatio: number,
	maxPixels = MAX_CANVAS_PIXELS
): { width: number; height: number; outputScale: number } {
	let outputScale = devicePixelRatio > 0 ? devicePixelRatio : 1;
	const area = cssWidth * cssHeight * outputScale * outputScale;
	if (area > maxPixels) outputScale *= Math.sqrt(maxPixels / area);
	return {
		width: Math.max(1, Math.floor(cssWidth * outputScale)),
		height: Math.max(1, Math.floor(cssHeight * outputScale)),
		outputScale
	};
}

/** A page number typed into the "Page" box, kept within the document; null if it isn't a number. */
export function clampPage(value: string | number, pageCount: number): number | null {
	const n = typeof value === 'number' ? value : Number.parseInt(value, 10);
	if (!Number.isFinite(n) || pageCount < 1) return null;
	return Math.min(Math.max(Math.round(n), 1), pageCount);
}

/**
 * The page being read: the last one whose top edge has scrolled above the middle of the view.
 * `pageTops` are each page's offset from the top of the scrolling area, in order.
 */
export function currentPageAt(pageTops: number[], scrollTop: number, viewHeight: number): number {
	const line = scrollTop + viewHeight / 2;
	let page = 1;
	for (let i = 0; i < pageTops.length; i++) {
		if (pageTops[i] <= line) page = i + 1;
		else break;
	}
	return page;
}

/** What to tell someone when a PDF can't be shown, from the error PDF.js gave. */
export function describePdfError(error: unknown): string {
	const { name, status } = (typeof error === 'object' && error !== null ? error : {}) as { name?: unknown; status?: unknown };
	if (name === 'PasswordException') return 'This PDF is password-protected, so it can’t be shown here. Download it to open it.';
	if (name === 'InvalidPDFException') return 'This file couldn’t be read as a PDF. You can still download it.';
	if (name === 'ResponseException' && status === 404) return 'This file is no longer available.';
	return 'The PDF couldn’t be shown. Check your connection, or download it instead.';
}

/** The zoom shown on the button between − and +, e.g. "125%". */
export const zoomLabel = (zoom: number) => `${Math.round(zoom * 100)}%`;
