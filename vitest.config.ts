import { defineConfig } from 'vitest/config';

// Unit tests target the plain-TS server modules, so the SvelteKit plugin isn't needed.
export default defineConfig({
	test: {
		include: ['src/**/*.test.ts', 'scripts/**/*.test.ts'],
		environment: 'node'
	}
});
