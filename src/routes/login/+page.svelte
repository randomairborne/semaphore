<script lang="ts">
	import type { PageProps } from './$types';
	let { form }: PageProps = $props();
</script>

<svelte:head><title>Log in</title></svelte:head>

<main class="auth">
	<h1>Log in</h1>
	<form method="POST">
		<label>Email <input name="email" type="email" autocomplete="email" required value={form?.email ?? ''} /></label>
		<label>Password <input name="password" type="password" autocomplete="current-password" required /></label>
		{#if form?.error}<p class="error">{form.error}</p>{/if}
		<button>Log in</button>
	</form>
	<p>No account? <a href="/register">Register</a></p>
</main>
