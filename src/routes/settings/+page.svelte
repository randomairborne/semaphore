<script lang="ts">
	import { HANDLE_INPUT_PATTERN } from '#lib/handle.ts';
	import { enhance } from '$app/forms';
	import {
		notificationPermission,
		requestNotificationPermission
	} from '#lib/notification-permission.svelte.ts';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
	const user = $derived(data.user!);
</script>

<svelte:head><title>Settings · Semaphore</title></svelte:head>

<main class="padded">
	<h1>Your profile</h1>
	<form method="POST" use:enhance={() => ({ update }) => update({ reset: false })} class="stack">
		<label>
			Handle
			<input
				name="handle"
				required
				minlength="3"
				maxlength="21"
				pattern={HANDLE_INPUT_PATTERN}
				value={form && 'handle' in form ? form.handle : user.handle}
			/>
			<small class="muted">How people invite and message you. Letters, numbers and _.</small>
		</label>
		<label>
			Display name
			<input name="displayName" required maxlength="40" value={form && 'displayName' in form ? form.displayName : user.displayName} />
		</label>
		<div class="row">
			<button>Save</button>
			{#if form?.error}<span class="error">{form.error}</span>{/if}
			{#if form && 'saved' in form}<span class="success">Saved.</span>{/if}
		</div>
	</form>

	<h2>Notifications</h2>
	{#if notificationPermission.value === 'granted'}
		<p>On. You'll get a browser notification when someone @mentions you.</p>
	{:else if notificationPermission.value === 'default'}
		<p class="muted">Get a browser notification when someone @mentions you in a channel.</p>
		<button onclick={requestNotificationPermission}>Enable notifications</button>
	{:else if notificationPermission.value === 'denied'}
		<p class="muted">
			Notifications are blocked for this site. To turn them on, allow notifications in your browser's site
			settings, then reload.
		</p>
	{:else}
		<p class="muted">This browser doesn't support notifications here. They need a secure (https) connection.</p>
	{/if}

	<h2>Email</h2>
	<p>{user.email}</p>
	<p class="muted">Used only to log in. It's never shown to anyone else.</p>
</main>
