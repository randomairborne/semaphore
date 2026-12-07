<script lang="ts">
	import { afterNavigate } from '$app/navigation';
	import { menuPosition } from '#lib/context-menu.ts';
	import { closeContextMenu, contextMenu } from '#lib/context-menu.svelte.ts';
	import { tick } from 'svelte';

	/**
	 * The right-click menu (one for the page). Opens at the pointer, kept on screen; ↑/↓ move
	 * between items, Enter picks one, and Escape, a click elsewhere, scrolling or navigating closes it.
	 */
	let menuEl = $state<HTMLElement>();
	let position = $state({ left: 0, top: 0 });

	$effect(() => {
		const open = contextMenu.open;
		if (!open || !menuEl) return;
		const box = menuEl.getBoundingClientRect();
		position = menuPosition(open.x, open.y, box, { width: innerWidth, height: innerHeight });
		void tick().then(() => menuEl?.querySelector<HTMLElement>('[role=menuitem]:not([aria-disabled=true])')?.focus());
	});

	afterNavigate(closeContextMenu);

	function onpointerdown(e: PointerEvent) {
		if (contextMenu.open && menuEl && !menuEl.contains(e.target as Node)) closeContextMenu();
	}
	function onkeydown(e: KeyboardEvent) {
		if (!contextMenu.open || !menuEl) return;
		if (e.key === 'Escape') {
			e.preventDefault();
			closeContextMenu();
			return;
		}
		if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
		e.preventDefault();
		const items = [...menuEl.querySelectorAll<HTMLElement>('[role=menuitem]:not([aria-disabled=true])')];
		const at = items.indexOf(document.activeElement as HTMLElement);
		const next = e.key === 'ArrowDown' ? (at + 1) % items.length : (at - 1 + items.length) % items.length;
		items[next]?.focus();
	}

	async function select(onselect: (() => unknown) | undefined) {
		closeContextMenu();
		await onselect?.();
	}
</script>

<svelte:window {onpointerdown} {onkeydown} onscroll={closeContextMenu} onresize={closeContextMenu} onblur={closeContextMenu} />

{#if contextMenu.open}
	<div
		bind:this={menuEl}
		class="context-menu"
		role="menu"
		aria-label={contextMenu.open.label}
		style:left="{position.left}px"
		style:top="{position.top}px"
		tabindex="-1"
	>
		{#each contextMenu.open.items as item, i (i)}
			{#if item.disabled}
				<span role="menuitem" aria-disabled="true" class="context-menu-note">{item.label}</span>
			{:else if item.href}
				<a role="menuitem" href={item.href} class:menu-danger={item.danger} onclick={closeContextMenu}>{item.label}</a>
			{:else}
				<button type="button" role="menuitem" class:menu-danger={item.danger} onclick={() => select(item.onselect)}>{item.label}</button>
			{/if}
		{/each}
	</div>
{/if}
