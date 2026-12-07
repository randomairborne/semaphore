import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, join, normalize, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The Docker runtime image doesn't contain the whole source tree: only build/ (the bundled app)
 * plus the handful of TypeScript files Node runs directly, server.ts and scripts/backup.ts, and
 * whatever they import. Those are copied one by one in the Dockerfile, so a new import there is
 * easy to forget, and the container then dies at startup with ERR_MODULE_NOT_FOUND (this
 * happened with src/lib/files.ts). This test follows the imports and checks every file is copied.
 */
const ENTRY_POINTS = ['server.ts', 'scripts/backup.ts'];

/** Relative modules a file loads at runtime (type-only imports are erased, so they don't count). */
function runtimeImports(file: string): string[] {
	const source = readFileSync(file, 'utf8');
	const specifiers = [
		...source.matchAll(/^\s*import\s+(?!type\b)(?:[^'"]*?\s+from\s+)?['"](\.{1,2}\/[^'"]+)['"]/gm),
		...source.matchAll(/^\s*export\s+(?!type\b)[^'"]*?\s+from\s+['"](\.{1,2}\/[^'"]+)['"]/gm)
	].map((m) => m[1]);
	return specifiers.map((s) => normalize(join(dirname(file), s)));
}

/** Every source file Node loads when starting from the entry points. */
function neededFiles(): string[] {
	const seen = new Set<string>();
	const queue = [...ENTRY_POINTS];
	while (queue.length) {
		const file = queue.shift()!;
		if (seen.has(file)) continue;
		seen.add(file);
		queue.push(...runtimeImports(file));
	}
	return [...seen].sort();
}

/** Where the runtime stage's `COPY --from=build` lines put files, relative to WORKDIR /app. */
function copiedFiles(): Set<string> {
	const runtimeStage = readFileSync('Dockerfile', 'utf8').split(/^FROM /m).at(-1)!;
	const copied = new Set<string>();
	for (const line of runtimeStage.split('\n')) {
		const tokens = line.trim().split(/\s+/);
		if (tokens[0] !== 'COPY' || !tokens.includes('--from=build')) continue;
		const paths = tokens.slice(1).filter((t) => !t.startsWith('--'));
		const dest = paths.pop()!;
		for (const source of paths) {
			const inApp = relative('/app', source);
			copied.add(dest.endsWith('/') ? normalize(join(dest, basename(inApp))) : normalize(dest));
		}
	}
	return copied;
}

describe('Docker runtime image', () => {
	it('copies every source file that server.ts and scripts/backup.ts load', () => {
		const needed = neededFiles();
		expect(needed).toContain('src/lib/server/config.ts'); // sanity: the walk follows imports
		for (const file of needed) expect(existsSync(file), `${file} is imported but doesn't exist`).toBe(true);
		const copied = copiedFiles();
		expect(needed.filter((file) => !copied.has(file))).toEqual([]);
	});
});
