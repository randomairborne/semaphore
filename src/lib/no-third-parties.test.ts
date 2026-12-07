import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The landing page promises Semaphore never contacts outside services (no CDNs, fonts,
 * analytics or telemetry). Keep that true: app code may not reference external URLs.
 */
const ALLOWED = [
	/^http:\/\/www\.w3\.org\//, // XML namespaces (SVG)
	/^https?:\/\/localhost[:/]/,
	/^https?:\/\/[a-z0-9.-]*example\.(com|internal)\b/, // documentation examples
	/^https:\/\/\.\.\.$/ // placeholder in a comment
];

function files(dir: string): string[] {
	return readdirSync(dir).flatMap((name) => {
		const path = join(dir, name);
		if (statSync(path).isDirectory()) return files(path);
		return /\.(svelte|ts|js|html|css|svg)$/.test(name) && !/\.test\.ts$/.test(name) ? [path] : [];
	});
}

describe('no third-party requests', () => {
	it('app code and static assets reference no external hosts', () => {
		const offenders = files('src')
			.concat(files('static'))
			.flatMap((path) =>
				[...readFileSync(path, 'utf8').matchAll(/https?:\/\/[^\s"'`)<>]+/g)]
					.map((m) => m[0])
					.filter((url) => !ALLOWED.some((re) => re.test(url)))
					.map((url) => `${path}: ${url}`)
			);
		expect(offenders).toEqual([]);
	});
});
