import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PDFJS_ASSET_DIRS, documentOptions } from '../src/lib/pdf-viewer.ts';
import { assetContentType, isShipped, listPdfjsAssets, pdfjsRoot, resolvePdfjsAsset } from './pdfjs-assets.ts';

const root = pdfjsRoot();

describe('resolvePdfjsAsset', () => {
	it('maps a request for a data file to pdfjs-dist', () => {
		expect(resolvePdfjsAsset('/pdfjs/cmaps/UniJIS-UCS2-H.bcmap', root)).toBe(join(root, 'cmaps', 'UniJIS-UCS2-H.bcmap'));
		expect(resolvePdfjsAsset('/pdfjs/wasm/openjpeg.wasm', root)).toBe(join(root, 'wasm', 'openjpeg.wasm'));
	});
	it.each([
		['another path', '/files/1'],
		['an unknown folder', '/pdfjs/build/pdf.mjs'],
		['the folder itself', '/pdfjs/cmaps/'],
		['a climb out of the folder', '/pdfjs/cmaps/../package.json'],
		['an encoded climb', '/pdfjs/cmaps/..%2Fpackage.json'],
		['a hidden file', '/pdfjs/cmaps/.env'],
		['a nested path', '/pdfjs/cmaps/a/b'],
		['the PDF scripting engine', '/pdfjs/wasm/quickjs-eval.wasm']
	])('refuses %s', (_, path) => {
		expect(resolvePdfjsAsset(path, root)).toBeNull();
	});
});

describe('listPdfjsAssets', () => {
	const assets = listPdfjsAssets(root);
	const names = assets.map(([name]) => name);

	it('ships every folder PDF.js is pointed at, from real files', () => {
		for (const dir of PDFJS_ASSET_DIRS) expect(names.some((n) => n.startsWith(`pdfjs/${dir}/`))).toBe(true);
		for (const [, path] of assets) expect(existsSync(path)).toBe(true);
	});
	it('includes the files PDF.js asks for by name', () => {
		const opts = documentOptions('/files/1');
		for (const needed of [
			`${opts.cMapUrl}UniJIS-UCS2-H.bcmap`,
			`${opts.standardFontDataUrl}FoxitSerif.pfb`,
			`${opts.standardFontDataUrl}LiberationSans-Regular.ttf`,
			`${opts.wasmUrl}openjpeg.wasm`
		]) {
			expect(names).toContain(needed.slice(1));
		}
	});
	it('serves exactly what it ships', () => {
		for (const [name, path] of assets) expect(resolvePdfjsAsset(`/${name}`, root)).toBe(path);
	});
	it('leaves out the PDF scripting engine', () => {
		expect(names.some((n) => n.includes('quickjs'))).toBe(false);
		expect(isShipped('quickjs-eval.js')).toBe(false);
		expect(isShipped('openjpeg.wasm')).toBe(true);
	});
});

describe('assetContentType', () => {
	it('labels WebAssembly, scripts and fonts; everything else is bytes', () => {
		expect(assetContentType('openjpeg.wasm')).toBe('application/wasm');
		expect(assetContentType('openjpeg_nowasm_fallback.js')).toBe('text/javascript');
		expect(assetContentType('LiberationSans-Regular.ttf')).toBe('font/ttf');
		expect(assetContentType('Identity-H.bcmap')).toBe('application/octet-stream');
		expect(assetContentType('FoxitSerif.pfb')).toBe('application/octet-stream');
	});
});
