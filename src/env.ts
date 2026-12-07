import { defineEnvVars } from '@sveltejs/kit/env';

export const variables = defineEnvVars({
	DATABASE_PATH: {
		description: 'Path to the SQLite database file (created on first run).',
		schema: (value) => value || 'data/chat.db'
	}
});
