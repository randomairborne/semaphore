<script lang="ts">
	import { onMount } from 'svelte';
	import { enhance } from '$app/forms';
	import Logo from '#lib/components/Logo.svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	let joinForm = $state<HTMLFormElement>();
	// Logged-in visitors join straight away; the button is the no-JS fallback.
	onMount(() => {
		if (data.preview && data.user) joinForm?.requestSubmit();
	});
</script>

<svelte:head>
	<title>{data.preview ? `Join ${data.preview.groupName}` : 'Invite not found'} · Semaphore</title>
</svelte:head>

{#if !data.preview}
	<main class={data.user ? 'padded' : 'auth'}>
		{#if !data.user}<a href="/" class="auth-brand" title="About Semaphore"><Logo size={44} title={null} /><span>Semaphore</span></a>{/if}
		<h1>Invite not found</h1>
		<p class="muted">This invite link is invalid, has expired or was revoked. Ask whoever sent it for a new one.</p>
		<a href="/">Go to Semaphore</a>
	</main>
{:else if !data.user}
	<main class="auth">
		<a href="/" class="auth-brand" title="About Semaphore"><Logo size={44} title={null} /><span>Semaphore</span></a>
		<h1>Join {data.preview.groupName}</h1>
		<p>
			<strong>{data.preview.inviter.displayName}</strong>
			<span class="muted">@{data.preview.inviter.handle}</span>
			invited you to join <strong>{data.preview.groupName}</strong>.
		</p>
		<a class="button" href="/register?invite={data.token}">Create an account to join</a>
		<p class="muted">Already have an account? <a href="/login?invite={data.token}">Log in</a></p>
	</main>
{:else}
	<main class="padded">
		<h1>Joining {data.preview.groupName}…</h1>
		<p class="muted">Invited by {data.preview.inviter.displayName} <span>@{data.preview.inviter.handle}</span></p>
		<form method="POST" action="?/join" use:enhance bind:this={joinForm}>
			<button>Join {data.preview.groupName}</button>
		</form>
		{#if form?.error}<p class="error" role="alert">{form.error}</p>{/if}
	</main>
{/if}
