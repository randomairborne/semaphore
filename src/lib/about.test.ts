import { describe, expect, it } from 'vitest';
import { DEPLOYMENT, FEATURES, INTRO, PRIVACY, RUN_COMMANDS } from './about';
import { readFileSync } from 'node:fs';

describe('landing page copy', () => {
	it('every point has a title and body', () => {
		for (const p of [...PRIVACY, ...FEATURES, ...DEPLOYMENT]) {
			expect(p.title.trim()).not.toBe('');
			expect(p.body.trim()).not.toBe('');
		}
	});
	it('states there is no cloud offering', () => {
		expect(INTRO).toMatch(/no Semaphore cloud and no hosted version/);
	});
	it('does not claim encryption Semaphore does not provide', () => {
		const all = JSON.stringify([INTRO, PRIVACY, FEATURES]);
		expect(all).not.toMatch(/end-to-end|encrypted at rest|zero-knowledge/i);
	});
	it('documents the env vars the app actually reads', () => {
		expect(RUN_COMMANDS).toContain('DATABASE_PATH=');
		expect(readFileSync('src/env.ts', 'utf8')).toContain('DATABASE_PATH');
		expect(RUN_COMMANDS).toContain('node build');
	});
});
