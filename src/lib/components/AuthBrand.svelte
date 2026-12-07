<script lang="ts">
	import { page } from '$app/state';
	import Logo from './Logo.svelte';
	import { runBy } from '#lib/about.ts';

	/** [organization] name from config.toml, provided to every page by the root layout. */
	const organization = $derived((page.data.organization as string | null | undefined) ?? null);
</script>

<a href="/" class="auth-brand" title="About Semaphore"><Logo size={44} title={null} /><span>Semaphore</span></a>
{#if organization}<p class="run-by">{runBy(organization)}</p>{/if}
