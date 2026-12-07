<script lang="ts">
	import type { PageProps } from './$types';
	let { form }: PageProps = $props();
</script>

<svelte:head><title>Register</title></svelte:head>

<main class="auth">
	<h1>Create an account</h1>
	<form method="POST">
		<label>Email <input name="email" type="email" autocomplete="email" required value={form?.email ?? ''} /></label>
		<label>Display name <input name="displayName" required maxlength="40" value={form?.displayName ?? ''} /></label>
		<label>Password <input name="password" type="password" autocomplete="new-password" minlength="8" required /></label>
		{#if form?.error}<p class="error">{form.error}</p>{/if}
		<button>Register</button>
	</form>
	<p>Have an account? <a href="/login">Log in</a></p>
</main>
