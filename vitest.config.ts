import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vitest/config';

// Unit tests target plain-TS modules, so the full SvelteKit plugin isn't needed. The Svelte
// plugin compiles runes in `.svelte.ts` modules (toasts, drawers, notification permission).
// Route handlers and hooks are tested by importing them directly (see route-test-utils.ts);
// tests that reach `$app/env` mock it with vi.mock.
export default defineConfig({
	plugins: [svelte()],
	test: {
		include: ['src/**/*.test.ts', 'scripts/**/*.test.ts'],
		environment: 'node',
		// `npm run test:coverage`: which lines the unit tests reach (report in coverage/).
		coverage: {
			provider: 'v8',
			include: ['src/**/*.ts', 'scripts/**/*.ts', 'server.ts'],
			exclude: [
				'**/*.test.ts',
				'src/**/*.d.ts',
				'src/lib/server/test-utils.ts',
				'src/lib/server/test-instance.ts',
				'src/lib/server/route-test-utils.ts'
			],
			reporter: ['text-summary', 'text', 'html']
		}
	}
});
