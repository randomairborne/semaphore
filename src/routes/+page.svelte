<script lang="ts">
	import { enhance } from '$app/forms';
	import { refreshAll } from '$app/navigation';
	import { page } from '$app/state';
	import Avatar from '#lib/components/Avatar.svelte';
	import { isDeletedHandle } from '#lib/handle.ts';
	import { personContextMenu } from '#lib/context-menu.svelte.ts';
	import Landing from '#lib/components/Landing.svelte';
	import PointList from '#lib/components/PointList.svelte';
	import { FEATURES, INTRO, PRIVACY } from '#lib/about.ts';
	import { formatTime } from '#lib/format.ts';
	import { onRealtime } from '#lib/realtime-client.ts';
	import type { PageProps } from './$types';
	let { data, form }: PageProps = $props();
	const dmError = $derived(form?.action === 'startDm' ? form.error : null);

	// A new DM moves its conversation to the top and changes its preview: reload the list.
	$effect(() => {
		if (!data.user) return;
		return onRealtime((event) => {
			if (event.type === 'direct-message') refreshAll();
		});
	});
</script>

<svelte:head>
	<title>Semaphore</title>
	<meta name="description" content="Self-hosted team chat that runs privately on your own servers. No cloud, no telemetry." />
</svelte:head>

{#if !data.user}
	{#if page.url.searchParams.has('deleted')}
		<p class="account-deleted" role="status">Your account has been deleted.</p>
	{/if}
	<Landing organization={data.organization} />
{:else}
	<main class="padded">
		<h1>Welcome, {data.user.displayName}</h1>
		{#if data.groups.length}
			<p class="muted">Pick a group from the tabs <span class="label-long">above</span><span class="label-short">below</span>, or create or join one with the + button.</p>
		{:else}
			<p class="muted">You're not in any groups yet. Create one, join one with an invite link, or wait for an invite under <a href="/dm">Direct messages</a>.</p>
			<button commandfor="new-group-dialog" command="show-modal">Create or join a group</button>
		{/if}
		<!-- Only reached when JavaScript is off: the dialog's form then posts here directly. -->
		{#if form?.action === 'createGroup' && form.error}<p class="error" role="alert">{form.error}</p>{/if}

		<section aria-labelledby="dm-heading">
			<h2 id="dm-heading">Direct messages</h2>
			{#if data.conversations.length}
				<ul class="conversations">
					{#each data.conversations as convo (convo.user.id)}
						<li>
							<a href="/dm/{convo.user.id}" {@attach personContextMenu(convo.user, data.user?.id)}>
								<Avatar user={convo.user} size={36} />
								<span class="convo-text">
								<span class="convo-head">
									<strong>{convo.user.displayName}</strong>
									{#if !isDeletedHandle(convo.user.handle)}<span class="handle">@{convo.user.handle}</span>{/if}
									<time>{formatTime(convo.lastMessageAt)}</time>
								</span>
								<span class="convo-preview">{convo.lastMessage.fromMe && !convo.lastMessage.invite ? 'You: ' : ''}{convo.lastMessage.preview}</span>
								</span>
							</a>
						</li>
					{/each}
				</ul>
			{:else}
				<p class="muted">No conversations yet. Group invites arrive here too.</p>
			{/if}
			<form method="POST" action="?/startDm" use:enhance={() => ({ update }) => update({ reset: false })} class="row">
				<label for="dm-handle" class="visually-hidden">Direct message someone by @handle</label>
				<input
					id="dm-handle"
					name="handle"
					placeholder="@handle"
					required
					autocomplete="off"
					value={form?.action === 'startDm' ? form.handle : ''}
					aria-invalid={dmError ? 'true' : undefined}
					aria-describedby={dmError ? 'dm-handle-error' : undefined}
				/>
				<button>Direct message</button>
			</form>
			{#if dmError}<p id="dm-handle-error" class="error" role="alert">{dmError}</p>{/if}
		</section>

		<details class="about">
			<summary>About Semaphore</summary>
			<p>{INTRO}</p>
			<h3>Private by design</h3>
			<PointList points={PRIVACY} compact />
			<h3>Features</h3>
			<PointList points={FEATURES} compact />
		</details>
	</main>
{/if}
