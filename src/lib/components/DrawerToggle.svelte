<script lang="ts">
	import { DRAWER_IDS, type DrawerName } from '#lib/drawer.ts';
	import { drawer, toggleDrawer } from '#lib/drawer.svelte.ts';

	/** Opens a drawer on narrow screens; hidden on wide ones, where the list is always shown. */
	let { name, label }: { name: DrawerName; label: string } = $props();
</script>

<button
	type="button"
	class="drawer-toggle secondary small"
	aria-controls={DRAWER_IDS[name]}
	aria-expanded={drawer.open === name}
	onclick={() => toggleDrawer(name)}
>
	<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"
		><path d="M2.5 4h11M2.5 8h11M2.5 12h11" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" /></svg
	>
	<span>{label}</span>
</button>
