<script lang="ts">
	import { tick } from 'svelte';
	import { page } from '$app/state';
	import { dropIndex, moveAnnouncement, moveItem } from '#lib/reorder.ts';
	import { groupLink } from '#lib/last-channel.ts';
	import { lastChannels } from '#lib/last-channel.svelte.ts';
	import { showError, showInfo } from '#lib/toasts.svelte.ts';
	import { deserialize, type ActionResult } from '$app/forms';
	import { goto, refreshAll } from '$app/navigation';
	import { leaveGroupMessage } from '#lib/confirm.ts';
	import type { MenuItem } from '#lib/context-menu.ts';
	import { withContextMenu } from '#lib/context-menu.svelte.ts';
	import { resultError } from '#lib/forms.ts';

	interface Group {
		id: number;
		name: string;
		ownerId: number;
	}
	let {
		groups: serverGroups,
		channelIds,
		selfId
	}: {
		groups: Group[];
		/** Each group's channel ids, to check a remembered channel still exists. */
		channelIds?: Record<string, number[]>;
		/** The logged-in user, to know which groups they created (and so can't leave). */
		selfId?: number;
	} = $props();

	/** Right-click a tab: open it, or leave the group (its creator can't). */
	const tabMenu = (group: Group): MenuItem[] => [
		{ label: `Open ${group.name}`, href: tabHref(group.id) },
		group.ownerId === selfId
			? { label: 'You created this group, so you can’t leave it', disabled: true }
			: { label: 'Leave group…', danger: true, onselect: () => leave(group) }
	];

	/** Leave a group from its tab, without visiting it. */
	async function leave(group: Group) {
		if (!window.confirm(leaveGroupMessage(group.name))) return;
		let result: ActionResult;
		try {
			const res = await fetch(`/groups/${group.id}?/leaveGroup`, {
				method: 'POST',
				headers: { 'x-sveltekit-action': 'true' },
				body: new FormData()
			});
			result = deserialize(await res.text());
		} catch {
			showError(`Couldn't leave ${group.name}. Please try again.`);
			return;
		}
		if (result.type !== 'redirect') {
			showError(resultError(result) ?? `Couldn't leave ${group.name}. Please try again.`);
			return;
		}
		showInfo(`You left ${group.name}.`);
		// If you were in it, there's nothing left to look at: go home. Either way, refresh the tabs.
		if (page.url.pathname.startsWith(`/groups/${group.id}/`) || page.url.pathname === `/groups/${group.id}`) await goto('/');
		await refreshAll();
	}

	/** A tab returns to the channel last open in that group (if it still exists), else the group page. */
	const tabHref = (groupId: number) => groupLink(groupId, lastChannels.map, channelIds);

	/** The order shown: the server's, overridden locally the moment a tab is moved. */
	let groups = $derived(serverGroups);
	let dragIndex = $state<number | null>(null);
	let dropTarget = $state<{ index: number; side: 'before' | 'after' } | null>(null);
	let announcement = $state('');
	let nav: HTMLElement;

	const isActive = (href: string) => page.url.pathname === href || page.url.pathname.startsWith(`${href}/`);

	/** Show the new order straight away; put the old one back if it can't be saved. */
	async function save(next: Group[], previous: Group[]) {
		groups = next;
		try {
			const res = await fetch('/api/group-order', {
				method: 'PUT',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ groupIds: next.map((g) => g.id) })
			});
			if (!res.ok) throw new Error(`HTTP ${res.status}`);
		} catch {
			groups = previous;
			showError("Couldn't save the new tab order. Please try again.");
		}
	}

	async function move(from: number, to: number, refocus = false) {
		if (to < 0 || to >= groups.length || from === to) return;
		const previous = groups;
		const next = moveItem(groups, from, to);
		announcement = moveAnnouncement(next[to].name, to, next.length);
		const saving = save(next, previous);
		if (refocus) {
			// Keep keyboard focus on the tab that moved.
			await tick();
			nav.querySelector<HTMLElement>(`[data-group-id="${next[to].id}"]`)?.focus();
		}
		await saving;
	}

	function ondragstart(e: DragEvent, index: number) {
		dragIndex = index;
		if (e.dataTransfer) {
			e.dataTransfer.effectAllowed = 'move';
			e.dataTransfer.setData('text/plain', groups[index].name);
		}
	}

	function ondragover(e: DragEvent, index: number) {
		if (dragIndex === null) return; // something else is being dragged over the tabs
		e.preventDefault();
		if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
		const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
		dropTarget = { index, side: e.clientX < box.left + box.width / 2 ? 'before' : 'after' };
	}

	function ondrop(e: DragEvent) {
		e.preventDefault();
		if (dragIndex !== null && dropTarget) {
			void move(dragIndex, dropIndex(dragIndex, dropTarget.index, dropTarget.side));
		}
		endDrag();
	}

	function endDrag() {
		dragIndex = null;
		dropTarget = null;
	}

	/** Alt+← / Alt+→ moves the focused tab. */
	function onkeydown(e: KeyboardEvent, index: number) {
		if (!e.altKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
		e.preventDefault();
		void move(index, e.key === 'ArrowLeft' ? index - 1 : index + 1, true);
	}

	const showsDrop = (i: number, side: 'before' | 'after') =>
		dragIndex !== null && dropTarget?.index === i && dropTarget.side === side && dragIndex !== i;
</script>

<nav class="tabs" aria-label="Groups" aria-describedby="group-tabs-help" bind:this={nav}>
	{#each groups as group, i (group.id)}
		{@const base = `/groups/${group.id}`}
		<a
			href={tabHref(group.id)}
			{@attach withContextMenu(group.name, () => tabMenu(group))}
			class="tab"
			class:active={isActive(base)}
			class:dragging={dragIndex === i}
			class:drop-before={showsDrop(i, 'before')}
			class:drop-after={showsDrop(i, 'after')}
			aria-current={isActive(base) ? 'page' : undefined}
			data-group-id={group.id}
			draggable="true"
			title="Drag to reorder (or Alt+← / Alt+→)"
			ondragstart={(e) => ondragstart(e, i)}
			ondragover={(e) => ondragover(e, i)}
			ondrop={ondrop}
			ondragend={endDrag}
			onkeydown={(e) => onkeydown(e, i)}
		>
			{group.name}
		</a>
	{/each}
</nav>
<span id="group-tabs-help" class="visually-hidden">Press Alt with the left or right arrow key to move a group tab.</span>
<span class="visually-hidden" aria-live="polite">{announcement}</span>
