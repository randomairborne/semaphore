<script lang="ts">
	import { enhance } from '$app/forms';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
</script>

<svelte:head><title>{data.group.name}</title></svelte:head>

<main class="padded">
	<h1>{data.group.name}</h1>

	<section>
		<h2>New channel</h2>
		<form method="POST" action="?/createChannel" use:enhance class="row">
			<input name="name" placeholder="e.g. off-topic" maxlength="32" required />
			<button>Create</button>
		</form>
		{#if form?.action === 'createChannel' && form.error}<p class="error">{form.error}</p>{/if}
	</section>

	<section>
		<h2>Invite someone</h2>
		<p class="muted">They'll get the invite as a direct message from you.</p>
		<form method="POST" action="?/invite" use:enhance class="row">
			<input name="email" type="email" placeholder="friend@example.com" required />
			<button>Invite</button>
		</form>
		{#if form?.action === 'invite'}
			{#if form.error}<p class="error">{form.error}</p>{/if}
			{#if 'invited' in form}<p class="success">Invite sent to {form.invited}.</p>{/if}
		{/if}
	</section>

	<section>
		<h2>Members ({data.members.length})</h2>
		<ul class="members">
			{#each data.members as m (m.id)}
				<li>
					<a href="/dm/{m.id}">{m.displayName}</a>
					<span class="muted">{m.email}</span>
					{#if m.role === 'owner'}<span class="badge">owner</span>{/if}
				</li>
			{/each}
		</ul>
	</section>
</main>
