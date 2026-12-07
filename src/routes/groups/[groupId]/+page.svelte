<script lang="ts">
	import { enhance } from '$app/forms';
	import { confirmSubmit } from '#lib/confirm.ts';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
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
