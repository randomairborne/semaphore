<script lang="ts">
	import Logo from '#lib/components/Logo.svelte';
	import type { PageProps } from './$types';
	let { data, form }: PageProps = $props();
	const query = $derived(data.invite ? `?invite=${data.invite.token}` : '');
</script>

<svelte:head><title>Log in · Semaphore</title></svelte:head>

<main class="auth">
	<a href="/" class="auth-brand" title="About Semaphore"><Logo size={44} title={null} /><span>Semaphore</span></a>
	<h1>Log in</h1>
	{#if data.invite?.preview}
		<p class="invite-banner">
			<strong>{data.invite.preview.inviter.displayName}</strong> invited you to join
			<strong>{data.invite.preview.groupName}</strong>. Log in to accept.
		</p>
	{:else if data.invite}
		<p class="invite-banner muted">That invite link is invalid or has expired. You can still log in.</p>
	{/if}
	<form method="POST">
		{#if data.invite}<input type="hidden" name="invite" value={data.invite.token} />{/if}
		<label>Email <input name="email" type="email" autocomplete="email" required value={form?.email ?? ''} /></label>
		<label>Password <input name="password" type="password" autocomplete="current-password" required /></label>
		{#if form?.error}<p class="error">{form.error}</p>{/if}
		<button>Log in</button>
	</form>
	<p>No account? <a href="/register{query}">Create an account</a></p>
</main>
