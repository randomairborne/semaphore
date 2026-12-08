import { sveltekit } from '@sveltejs/kit/vite';
import adapter from '@sveltejs/adapter-node';
import { defineConfig, type Plugin } from 'vite';
import { forwardUpgrades } from './src/lib/server/realtime-bridge.ts';
import { pdfjsAssets } from './scripts/pdfjs-assets.ts';

/** `npm run dev`: serve the app's /realtime WebSocket from Vite's server, as server.ts does in production. */
const realtime: Plugin = {
	name: 'semaphore-realtime',
	configureServer(server) {
		// 'ignore' leaves other upgrades (Vite's own hot-reload socket) alone.
		if (server.httpServer) forwardUpgrades(server.httpServer as import('node:http').Server, 'ignore');
	}
};

export default defineConfig({
	plugins: [sveltekit({ adapter: adapter() }), realtime, pdfjsAssets()]
});
