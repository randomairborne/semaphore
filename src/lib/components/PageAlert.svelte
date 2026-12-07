<script lang="ts">
	import { goto } from '$app/navigation';
	import Avatar from '#lib/components/Avatar.svelte';
	import { formatTime } from '#lib/format.ts';
	import { dismissAllPages, dismissPage, pages } from '#lib/paging.svelte.ts';

	/**
	 * Full-screen alert for pages: someone needs this user. Escape or Dismiss closes it; a click
	 * on the backdrop deliberately doesn't (it's meant to be noticed). Several pages stack.
	 */
	let dialog: HTMLDialogElement;

	$effect(() => {
		if (pages.list.length > 0 && !dialog.open) dialog.showModal();
		else if (pages.list.length === 0 && dialog.open) dialog.close();
	});

	async function openConversation(userId: number) {
		dismissPage(userId);
		await goto(`/dm/${userId}`);
	}
</script>

<dialog bind:this={dialog} class="page-alert" role="alertdialog" aria-labelledby="page-alert-title" closedby="closerequest" onclose={dismissAllPages}>
	{#if pages.list.length}
		{@const first = pages.list[0]}
		<div class="page-alert-card">
			<p class="page-alert-eyebrow">You're being paged</p>
			<h2 id="page-alert-title">
				{pages.list.length === 1 ? `${first.from.displayName} needs you` : `${pages.list.length} people need you`}
			</h2>
			<ul>
				{#each pages.list as page (page.from.id)}
					<li>
						<Avatar user={page.from} size={44} />
						<span class="page-alert-who">
							<strong>{page.from.displayName}</strong>
							<span class="handle">@{page.from.handle} · {formatTime(page.at)}</span>
						</span>
						<button onclick={() => openConversation(page.from.id)}>Open conversation</button>
					</li>
				{/each}
			</ul>
			<button class="secondary" onclick={dismissAllPages}>Dismiss</button>
		</div>
	{/if}
</dialog>
