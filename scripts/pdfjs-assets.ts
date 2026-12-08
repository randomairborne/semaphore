import { readdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, extname, join } from 'node:path';
import type { Plugin } from 'vite';
import { PDFJS_ASSET_BASE, PDFJS_ASSET_DIRS } from '../src/lib/pdf-viewer.ts';

/**
 * PDF.js needs a few folders of data files at run time: CMaps (for CJK text), the standard
 * fonts (for PDFs that don't embed theirs), WebAssembly image decoders and an ICC profile. It
 * fetches them by name from a base URL, so they can't go through Vite's hashed asset pipeline.
 * This plugin serves them from node_modules under /pdfjs/ in `vite dev`, and copies them into
 * the client build for production. Nothing is ever loaded from a CDN (DESIGN.md §1).
 */

/** pdfjs-dist's own folder. */
export function pdfjsRoot(): string {
	return dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'));
}

/** Not shipped: the QuickJS build, which runs scripts inside PDFs. Semaphore never does that. */
export const isShipped = (file: string) => !file.startsWith('quickjs');

const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/**
 * The file on disk for a request path such as /pdfjs/cmaps/UniJIS-UCS2-H.bcmap, or null when the
 * path isn't one of ours. Only a known folder and a plain file name are accepted, so a request
 * can't climb out of pdfjs-dist.
 */
export function resolvePdfjsAsset(urlPath: string, root: string): string | null {
	if (!urlPath.startsWith(PDFJS_ASSET_BASE)) return null;
	const parts = urlPath.slice(PDFJS_ASSET_BASE.length).split('/');
	if (parts.length !== 2) return null;
	const [dir, file] = parts;
	if (!(PDFJS_ASSET_DIRS as readonly string[]).includes(dir)) return null;
	if (!FILE_NAME.test(file) || !isShipped(file)) return null;
	return join(root, dir, file);
}

const TYPES: Record<string, string> = {
	'.wasm': 'application/wasm',
	'.js': 'text/javascript',
	'.ttf': 'font/ttf'
};
/** The Content-Type to serve a PDF.js data file with; anything unlisted is opaque bytes. */
export const assetContentType = (file: string) => TYPES[extname(file)] ?? 'application/octet-stream';

/** Every shipped file, as [path under the client output, path on disk]. */
export function listPdfjsAssets(root: string): [string, string][] {
	const out: [string, string][] = [];
	for (const dir of PDFJS_ASSET_DIRS) {
		for (const file of readdirSync(join(root, dir)).sort()) {
			const path = join(root, dir, file);
			if (isShipped(file) && FILE_NAME.test(file) && statSync(path).isFile()) {
				out.push([`${PDFJS_ASSET_BASE.slice(1)}${dir}/${file}`, path]);
			}
		}
	}
	return out;
}

export function pdfjsAssets(): Plugin {
	const root = pdfjsRoot();
	return {
		name: 'semaphore-pdfjs-assets',
		configureServer(server) {
			server.middlewares.use((req, res, next) => {
				const path = resolvePdfjsAsset((req.url ?? '').split('?')[0], root);
				if (!path) return next();
				let body: Buffer;
				try {
					body = readFileSync(path);
				} catch {
					return next();
				}
				res.setHeader('content-type', assetContentType(path));
				res.end(body);
			});
		},
		generateBundle() {
			// Only the browser build gets the files; adapter-node serves them as static assets.
			if (this.environment.name !== 'client') return;
			for (const [fileName, path] of listPdfjsAssets(root)) {
				this.emitFile({ type: 'asset', fileName, source: readFileSync(path) });
			}
		}
	};
}
