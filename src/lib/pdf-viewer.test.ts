import { describe, expect, it } from 'vitest';
import {
	MAX_CANVAS_PIXELS,
	PDFJS_ASSET_BASE,
	PDFJS_ASSET_DIRS,
	ZOOM_STEPS,
	canvasSize,
	clampPage,
	currentPageAt,
	describePdfError,
	documentOptions,
	fitWidthScale,
	zoomIn,
	zoomLabel,
	zoomOut
} from './pdf-viewer';

describe('documentOptions', () => {
	const options = documentOptions('/files/7');

	it('loads the file from where it is served', () => {
		expect(options.url).toBe('/files/7');
	});
	it('never lets PDF.js compile code from a PDF (CVE-2024-4367) or run XFA forms', () => {
		expect(options.isEvalSupported).toBe(false);
		expect(options.enableXfa).toBe(false);
	});
	it('fetches every data file from this server, in a folder the build ships', () => {
		const urls = [options.cMapUrl, options.standardFontDataUrl, options.wasmUrl, options.iccUrl];
		for (const url of urls) {
			expect(url.startsWith(PDFJS_ASSET_BASE)).toBe(true);
			expect(url.endsWith('/')).toBe(true); // PDF.js appends file names
			expect(PDFJS_ASSET_DIRS).toContain(url.slice(PDFJS_ASSET_BASE.length, -1));
		}
		expect(PDFJS_ASSET_BASE).toMatch(/^\/[^/]/); // a path on this site, not a protocol-relative URL
	});
});

describe('zoom', () => {
	it('steps up and down through the zoom levels', () => {
		expect(zoomIn(1)).toBe(1.25);
		expect(zoomOut(1)).toBe(0.75);
		expect(zoomIn(0.5)).toBe(0.75);
		expect(zoomOut(2)).toBe(1.5);
	});
	it('stays at either end', () => {
		expect(zoomIn(ZOOM_STEPS[ZOOM_STEPS.length - 1])).toBe(ZOOM_STEPS[ZOOM_STEPS.length - 1]);
		expect(zoomOut(ZOOM_STEPS[0])).toBe(ZOOM_STEPS[0]);
	});
	it('goes to the nearest step from a value between steps', () => {
		expect(zoomIn(1.1)).toBe(1.25);
		expect(zoomOut(1.1)).toBe(1);
	});
	it('includes "fit to width" itself', () => {
		expect(ZOOM_STEPS).toContain(1);
	});
	it('labels the zoom as a percentage', () => {
		expect(zoomLabel(1)).toBe('100%');
		expect(zoomLabel(1.25)).toBe('125%');
		expect(zoomLabel(0.75)).toBe('75%');
	});
});

describe('fitWidthScale', () => {
	it('scales a page to fill the available width', () => {
		expect(fitWidthScale(612, 918)).toBe(1.5); // US Letter is 612pt wide
		expect(fitWidthScale(612, 306)).toBe(0.5);
	});
	it('does not blow a small page up past twice its size', () => {
		expect(fitWidthScale(100, 1000)).toBe(2);
	});
	it('falls back to 1 before the viewer is measured, or for a page with no width', () => {
		expect(fitWidthScale(612, 0)).toBe(1);
		expect(fitWidthScale(612, -32)).toBe(1);
		expect(fitWidthScale(0, 800)).toBe(1);
		expect(fitWidthScale(Number.NaN, 800)).toBe(1);
	});
});

describe('canvasSize', () => {
	it('uses one canvas pixel per device pixel', () => {
		expect(canvasSize(600, 800, 2)).toEqual({ width: 1200, height: 1600, outputScale: 2 });
		expect(canvasSize(600, 800, 1)).toEqual({ width: 600, height: 800, outputScale: 1 });
	});
	it('treats a missing device pixel ratio as 1', () => {
		expect(canvasSize(10, 10, 0).outputScale).toBe(1);
	});
	it('stays within the browser canvas limit for huge pages, keeping the shape', () => {
		const { width, height, outputScale } = canvasSize(4000, 6000, 3);
		expect(width * height).toBeLessThanOrEqual(MAX_CANVAS_PIXELS);
		expect(outputScale).toBeLessThan(3);
		expect(width / height).toBeCloseTo(4000 / 6000, 2);
	});
	it('never makes an empty canvas', () => {
		expect(canvasSize(0.2, 0.2, 1)).toEqual({ width: 1, height: 1, outputScale: 1 });
	});
});

describe('clampPage', () => {
	it('accepts a page in range', () => {
		expect(clampPage('3', 10)).toBe(3);
		expect(clampPage(10, 10)).toBe(10);
	});
	it('keeps a page within the document', () => {
		expect(clampPage('0', 10)).toBe(1);
		expect(clampPage('-4', 10)).toBe(1);
		expect(clampPage('99', 10)).toBe(10);
		expect(clampPage(2.6, 10)).toBe(3);
	});
	it('ignores something that is not a number, or an empty document', () => {
		expect(clampPage('', 10)).toBeNull();
		expect(clampPage('abc', 10)).toBeNull();
		expect(clampPage('1', 0)).toBeNull();
	});
});

describe('currentPageAt', () => {
	const tops = [16, 1016, 2016, 3016]; // 1000px pages

	it('is the page crossing the middle of the view', () => {
		expect(currentPageAt(tops, 0, 800)).toBe(1);
		expect(currentPageAt(tops, 700, 800)).toBe(2); // middle at 1100
		expect(currentPageAt(tops, 2900, 800)).toBe(4);
	});
	it('is page 1 for an empty or unscrolled list', () => {
		expect(currentPageAt([], 500, 800)).toBe(1);
		expect(currentPageAt(tops, 0, 0)).toBe(1);
	});
});

describe('describePdfError', () => {
	const err = (name: string, extra: object = {}) => Object.assign(new Error('x'), { name }, extra);

	it('explains a password-protected PDF', () => {
		expect(describePdfError(err('PasswordException'))).toMatch(/password-protected/);
	});
	it('explains a file that is not really a PDF', () => {
		expect(describePdfError(err('InvalidPDFException'))).toMatch(/couldn’t be read as a PDF/);
	});
	it('explains a file that has gone', () => {
		expect(describePdfError(err('ResponseException', { status: 404 }))).toMatch(/no longer available/);
	});
	it('falls back to a general message for anything else', () => {
		for (const e of [err('ResponseException', { status: 500 }), new TypeError('Failed to fetch'), 'boom', null, undefined]) {
			expect(describePdfError(e)).toMatch(/couldn’t be shown/);
		}
	});
});
