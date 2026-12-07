import { describe, expect, it } from 'vitest';
import { DEPLOYMENT, FEATURES, INTRO, PRIVACY, RUN_RECIPES, eyebrow, footer, runBy } from './about';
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
	it('says who runs the server only when an organization is configured', () => {
		expect(eyebrow(null)).toBe('Self-hosted team chat');
		expect(eyebrow('Acme Corp')).toBe('Acme Corp · Self-hosted team chat');
		expect(runBy(null)).toBeNull();
		expect(runBy('Acme Corp')).toBe('This Semaphore server is run by Acme Corp.');
		expect(footer(null)).toMatch(/someone in your organization runs it/);
		expect(footer('Acme Corp')).toMatch(/^This Semaphore server is run by Acme Corp\. .*no cloud version/);
	});
	it('does not claim all data is in one file now that uploads live in a folder', () => {
		expect(JSON.stringify([PRIVACY, DEPLOYMENT])).not.toMatch(/data is one file|single database file on your server\./);
		expect(JSON.stringify(DEPLOYMENT)).toMatch(/back up the uploads folder/);
	});
	it('names the password hash the code actually uses', () => {
		const credentials = PRIVACY.find((p) => p.title === 'Careful with credentials')!;
		expect(credentials.body).toMatch(/Argon2id/);
		expect(readFileSync('src/lib/server/auth.ts', 'utf8')).toMatch(/argon2\('argon2id'/);
	});
	it('run recipes match the Dockerfile and config the app actually uses', () => {
		const [docker, source] = RUN_RECIPES;
		const dockerfile = readFileSync('Dockerfile', 'utf8');
		const containerConfig = readFileSync('docker/config.example.toml', 'utf8');
		expect(docker.code).toContain('ghcr.io/randomairborne/semaphore');
		for (const volume of ['/data', '/backups']) {
			expect(docker.code).toContain(`:${volume}`);
			expect(dockerfile).toContain(`"${volume}"`);
			expect(containerConfig).toContain(`"${volume}`);
		}
		expect(dockerfile).toMatch(/EXPOSE 3000/);
		expect(docker.code).toContain(':/etc/semaphore/config.toml');
		expect(dockerfile).toMatch(/CMD \["node", "server\.ts"\]/);
		// The image ships no config of its own: admins must mount one.
		expect(dockerfile).not.toMatch(/COPY[^\n]*config[^\n]*\/etc\/semaphore/);
		expect(docker.code).toMatch(/cp docker\/config\.example\.toml config\.toml/);
		expect(source.code).toContain('cp config.example.toml config.toml');
		expect(source.code).toContain('node server.ts');
	});
	it('never tells admins to configure Semaphore with environment variables', () => {
		const docs = [
			...RUN_RECIPES.map((r) => r.code),
			readFileSync('README.md', 'utf8'),
			readFileSync('config.example.toml', 'utf8'),
			readFileSync('docker/config.example.toml', 'utf8')
		].join('\n');
		expect(docs).not.toMatch(/(^|\s)-e\s|--env\b/m); // docker run -e / --env
		expect(docs).not.toMatch(/\b(ORIGIN|ADDRESS_HEADER|XFF_DEPTH|SEMAPHORE_CONFIG|DATABASE_PATH|PORT|HOST)=/);
		expect(readFileSync('Dockerfile', 'utf8')).not.toMatch(/^\s*ENV\s/m);
	});
});
