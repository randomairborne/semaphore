<script lang="ts">
	import { enhance } from '$app/forms';
	import Landing from '#lib/components/Landing.svelte';
	import PointList from '#lib/components/PointList.svelte';
	import { FEATURES, INTRO, PRIVACY } from '#lib/about.ts';
	import type { PageProps } from './$types';
	let { data, form }: PageProps = $props();
	const dmError = $derived(form?.action === 'startDm' ? form.error : null);
</script>

<svelte:head>
	<title>Semaphore</title>
	<meta name="description" content="Self-hosted team chat that runs privately on your own servers. No cloud, no telemetry." />
</svelte:head>

{#if !data.user}
	<Landing organization={data.organization} />
{:else}
	<main class="padded">
		<h1>Welcome, {data.user.displayName}</h1>
		{#if data.groups.length}
			<p class="muted">Pick a group from the tabs above, or create a new one with the + button.</p>
		{:else}
			<p class="muted">You're not in any groups yet. Create one, or wait for an invite under <a href="/dm">Direct messages</a>.</p>
			<button commandfor="new-group-dialog" command="show-modal">Create a group</button>
		{/if}
		<!-- Only reached when JavaScript is off: the dialog's form then posts here directly. -->
		{#if form?.action === 'createGroup' && form.error}<p class="error" role="alert">{form.error}</p>{/if}

		<section>
			<h2><label for="dm-handle">Direct message someone</label></h2>
			<form method="POST" action="?/startDm" use:enhance={() => ({ update }) => update({ reset: false })} class="row">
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
