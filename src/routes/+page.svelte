<script lang="ts">
	import { enhance } from '$app/forms';
	import type { PageProps } from './$types';
	let { data, form }: PageProps = $props();
</script>

<svelte:head><title>Chat</title></svelte:head>

<main class="padded">
	<h1>Welcome, {data.user?.displayName}</h1>
	<p>Pick a group or conversation from the sidebar, or start a new group.</p>

	<h2>Create a group</h2>
	<form method="POST" action="?/createGroup" use:enhance class="row">
		<input name="name" placeholder="Group name" maxlength="50" required value={form?.name ?? ''} />
		<button>Create</button>
	</form>
	{#if form?.error}<p class="error">{form.error}</p>{/if}
</main>
