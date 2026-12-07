<script lang="ts">
	import { enhance } from '$app/forms';
	import { page } from '$app/state';
	import { confirmSubmit } from '#lib/confirm.ts';
	import type { LayoutProps } from './$types';

	let { data, children }: LayoutProps = $props();

	const groupHref = $derived(`/groups/${data.group.id}`);
	// Errors from the sidebar forms come back on whichever page they were submitted from.
	const sidebarError = $derived(
		page.form?.action === 'createChannel' || page.form?.action === 'deleteChannel' ? page.form.error : null
	);
</script>

<div class="split">
	<nav class="sidebar" aria-label="Channels">
		<h2><a href={groupHref} class:active={page.url.pathname === groupHref}>{data.group.name}</a></h2>
		<ul>
			{#each data.channels as channel (channel.id)}
				{@const href = `${groupHref}/channels/${channel.id}`}
				<li class="channel-item">
					<a {href} class:active={page.url.pathname === href}># {channel.name}</a>
					{#if data.isOwner && data.channels.length > 1}
						<form
							method="POST"
							action="{groupHref}?/deleteChannel"
							use:enhance={confirmSubmit(`Delete #${channel.name} and all its messages?`)}
						>
							<input type="hidden" name="channelId" value={channel.id} />
							<input type="hidden" name="redirectTo" value={page.url.pathname === href ? groupHref : page.url.pathname} />
							<button class="icon" title="Delete #{channel.name}" aria-label="Delete #{channel.name}">×</button>
						</form>
					{/if}
				</li>
			{/each}
		</ul>

		{#if sidebarError && page.form?.action === 'deleteChannel'}<p class="error small">{sidebarError}</p>{/if}

		{#if data.isOwner}
			<form method="POST" action="{groupHref}?/createChannel" use:enhance class="sidebar-footer">
				<label for="new-channel-name">New channel</label>
				<div class="row">
					<input id="new-channel-name" name="name" placeholder="e.g. off-topic" maxlength="32" required />
					<button>Add</button>
				</div>
				{#if sidebarError && page.form?.action === 'createChannel'}<p class="error small" role="alert">{sidebarError}</p>{/if}
			</form>
		{/if}
	</nav>
	<div class="main">{@render children()}</div>
</div>
