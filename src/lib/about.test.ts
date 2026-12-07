import { describe, expect, it } from 'vitest';
import { DEPLOYMENT, FEATURES, INTRO, PRIVACY, RUN_RECIPES } from './about';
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
	it('names the password hash the code actually uses', () => {
		const credentials = PRIVACY.find((p) => p.title === 'Careful with credentials')!;
		expect(credentials.body).toMatch(/Argon2id/);
		expect(readFileSync('src/lib/server/auth.ts', 'utf8')).toMatch(/argon2Sync\('argon2id'/);
	});
	it('run recipes match the Dockerfile and config the app actually uses', () => {
		const [docker, source] = RUN_RECIPES;
		const dockerfile = readFileSync('Dockerfile', 'utf8');
		const containerConfig = readFileSync('docker/config.toml', 'utf8');
		expect(docker.code).toContain('ghcr.io/randomairborne/semaphore');
		for (const volume of ['/data', '/backups']) {
			expect(docker.code).toContain(`:${volume}`);
			expect(dockerfile).toContain(`"${volume}"`);
			expect(containerConfig).toContain(`"${volume}`);
		}
		expect(dockerfile).toMatch(/EXPOSE 3000/);
		expect(source.code).toContain('cp config.example.toml config.toml');
		expect(source.code).toContain('node build');
	});
});
