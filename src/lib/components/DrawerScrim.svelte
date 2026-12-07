<script lang="ts">
	import { afterNavigate } from '$app/navigation';
	import { closeDrawer, drawer } from '#lib/drawer.svelte.ts';

	/**
	 * Closes the open drawer: by tapping the dimmed page behind it, pressing Escape, or
	 * navigating (picking a channel or conversation in the drawer).
	 */
	afterNavigate(closeDrawer);

	function onkeydown(event: KeyboardEvent) {
		if (event.key === 'Escape' && drawer.open) closeDrawer();
	}
</script>

<svelte:window {onkeydown} />

{#if drawer.open}
	<!-- Pointer-only: keyboard users close with Escape, so this isn't a tab stop. -->
	<button type="button" class="drawer-scrim" tabindex="-1" aria-label="Close menu" onclick={closeDrawer}></button>
{/if}
