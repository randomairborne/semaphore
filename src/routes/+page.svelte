<script lang="ts">
	import type { PageProps } from './$types';
	let { data, form }: PageProps = $props();
</script>

<svelte:head><title>Semaphore</title></svelte:head>

<main class="padded">
	<h1>Welcome, {data.user?.displayName}</h1>
	{#if data.groups.length}
		<p class="muted">Pick a group from the tabs above, or create a new one with the + button.</p>
	{:else}
		<p class="muted">You're not in any groups yet. Create one, or wait for an invite under <a href="/dm">Messages</a>.</p>
		<button commandfor="new-group-dialog" command="show-modal">Create a group</button>
	{/if}
	<!-- Only reached when JavaScript is off: the dialog's form then posts here directly. -->
	{#if form?.error}<p class="error" role="alert">{form.error}</p>{/if}
</main>
