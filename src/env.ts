import { defineEnvVars } from '@sveltejs/kit/env';

export const variables = defineEnvVars({
	SEMAPHORE_CONFIG: {
		description: 'Path to the config.toml file. Defaults to ./config.toml; see config.example.toml.',
		schema: (value) => value || 'config.toml'
	}
});
