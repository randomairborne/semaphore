<script lang="ts">
	import { enhance } from '$app/forms';
	import { page } from '$app/state';
	import CopyButton from '#lib/components/CopyButton.svelte';
	import { confirmSubmit } from '#lib/confirm.ts';
	import { formatTimeUntil } from '#lib/format.ts';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
	const linkUrl = (token: string) => `${page.url.origin}/invite/${token}`;
	const newLinkId = $derived(form?.action === 'createLink' && 'newLinkId' in form ? form.newLinkId : null);
</script>

<svelte:head><title>{data.group.name} · Semaphore</title></svelte:head>

<main class="padded">
	<h1>{data.group.name}</h1>
	<p class="muted">Pick a channel on the left to start chatting.</p>

	<section>
		<h2>Invite someone</h2>
		<p class="muted">They'll get the invite as a direct message from you.</p>
		<form method="POST" action="?/invite" use:enhance class="row">
			<input name="handle" placeholder="@handle" required aria-label="Handle to invite" />
			<button>Invite</button>
		</form>
		{#if form?.action === 'invite'}
			{#if form.error}<p class="error">{form.error}</p>{/if}
			{#if 'invited' in form}<p class="success">Invite sent to {form.invited}.</p>{/if}
		{/if}
	</section>

	<section>
		<h2>Invite links</h2>
		<p class="muted">
			Anyone with a link can join for the next 7 days. People without an account are asked to sign up first.
		</p>
		<form method="POST" action="?/createLink" use:enhance={() => ({ update }) => update({ reset: false })}>
			<button>Create invite link</button>
		</form>
		{#if (form?.action === 'createLink' || form?.action === 'revokeLink') && form.error}
			<p class="error">{form.error}</p>
		{/if}
		{#if data.inviteLinks.length}
			<ul class="link-list">
				{#each data.inviteLinks as link (link.id)}
					<li class:fresh={link.id === newLinkId}>
						<div class="row">
							<input readonly value={linkUrl(link.token)} aria-label="Invite link" onfocus={(e) => e.currentTarget.select()} />
							<CopyButton text={linkUrl(link.token)} />
							{#if link.canRevoke}
								<form method="POST" action="?/revokeLink" use:enhance={confirmSubmit('Revoke this invite link? It will stop working immediately.')}>
									<input type="hidden" name="linkId" value={link.id} />
									<button class="secondary small">Revoke</button>
								</form>
							{/if}
						</div>
						<p class="muted small">
							By {link.creator.displayName} · expires {formatTimeUntil(link.expiresAt)} · used {link.uses}
							{link.uses === 1 ? 'time' : 'times'}
						</p>
					</li>
				{/each}
			</ul>
		{/if}
	</section>

	<section>
		<h2>Members ({data.members.length})</h2>
		<ul class="member-list">
			{#each data.members as m (m.id)}
				<li>
					<a href="/dm/{m.id}">{m.displayName}</a>
					<span class="muted">@{m.handle}</span>
					{#if m.role === 'owner'}<span class="badge">creator</span>{/if}
				</li>
			{/each}
		</ul>
	</section>

	{#if data.isOwner}
		<section class="danger">
			<h2>Delete group</h2>
			<p class="muted">Permanently deletes every channel and message in {data.group.name}.</p>
			<form method="POST" action="?/deleteGroup" use:enhance={confirmSubmit(`Delete ${data.group.name} for everyone? This can't be undone.`)}>
				<button class="destructive">Delete group</button>
			</form>
			{#if form?.action === 'deleteGroup' && form.error}<p class="error">{form.error}</p>{/if}
		</section>
	{/if}
</main>
