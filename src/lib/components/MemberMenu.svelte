<script lang="ts">
	import { sendPage } from '#lib/paging.svelte.ts';

	/**
	 * A member's name that opens a small menu: send them a message, or page them (a full-screen
	 * alert on their screen). Your own name is plain text. A native <details>, so it opens and
	 * closes with the keyboard too; clicking elsewhere or pressing Escape closes it.
	 */
	let { member, selfId }: { member: { id: number; displayName: string; handle: string }; selfId: number | undefined } = $props();

	let menu = $state<HTMLDetailsElement>();
	let paging = $state(false);

	const close = () => menu && (menu.open = false);

	async function page() {
		paging = true;
		await sendPage(member);
		paging = false;
		close();
	}

	function onclick(e: MouseEvent) {
		if (menu?.open && !menu.contains(e.target as Node)) close();
	}
	function onkeydown(e: KeyboardEvent) {
		if (e.key === 'Escape' && menu?.open) {
			close();
			menu.querySelector('summary')?.focus();
		}
	}
</script>

<svelte:window {onclick} {onkeydown} />

{#if member.id === selfId}
	<span class="member-self" title="@{member.handle}">{member.displayName}</span>
{:else}
	<details class="member-menu" bind:this={menu}>
		<summary title="@{member.handle}">{member.displayName}</summary>
		<div class="member-menu-list">
			<a href="/dm/{member.id}" onclick={close}>Send a message</a>
			<button type="button" onclick={page} disabled={paging}>{paging ? 'Paging…' : 'Page'}</button>
		</div>
	</details>
{/if}
