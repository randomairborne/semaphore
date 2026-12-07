<script lang="ts">
	import { HANDLE_INPUT_PATTERN } from '#lib/handle.ts';
	import Logo from '#lib/components/Logo.svelte';
	import type { PageProps } from './$types';
	let { data, form }: PageProps = $props();
	const query = $derived(data.invite ? `?invite=${data.invite.token}` : '');
</script>

<svelte:head><title>Register · Semaphore</title></svelte:head>

<main class="auth">
	<a href="/" class="auth-brand" title="About Semaphore"><Logo size={44} title={null} /><span>Semaphore</span></a>
	<h1>Create an account</h1>
	{#if data.invite?.preview}
		<p class="invite-banner">
			<strong>{data.invite.preview.inviter.displayName}</strong> invited you to join
			<strong>{data.invite.preview.groupName}</strong>. Create an account to join.
		</p>
	{:else if data.invite}
		<p class="invite-banner muted">That invite link is invalid or has expired. You can still sign up.</p>
	{/if}
	<form method="POST">
		{#if data.invite}<input type="hidden" name="invite" value={data.invite.token} />{/if}
		<label>
			Email <input name="email" type="email" autocomplete="email" required value={form?.email ?? ''} />
			<small class="muted">Only used to log in. Nobody else can see it.</small>
		</label>
		<label>
			Handle
			<input name="handle" required minlength="3" maxlength="21" pattern={HANDLE_INPUT_PATTERN} autocomplete="username" value={form?.handle ?? ''} />
			<small class="muted">How people find you, e.g. @ada_l. Letters, numbers and _.</small>
		</label>
		<label>Display name <input name="displayName" required maxlength="40" value={form?.displayName ?? ''} /></label>
		<label>Password <input name="password" type="password" autocomplete="new-password" minlength="8" required /></label>
		{#if form?.error}<p class="error">{form.error}</p>{/if}
		<button>Register</button>
	</form>
	<p>Have an account? <a href="/login{query}">Log in</a></p>
</main>
