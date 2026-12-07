<script lang="ts">
	import { enhance } from '$app/forms';

	let { placeholder = 'Message', error }: { placeholder?: string; error?: string } = $props();

	let formEl: HTMLFormElement;
	function onkeydown(e: KeyboardEvent) {
		if (e.key === 'Enter' && !e.shiftKey) {
			e.preventDefault();
			formEl.requestSubmit();
		}
	}
</script>

<form method="POST" action="?/send" use:enhance bind:this={formEl} class="composer">
	<textarea name="body" rows="2" {placeholder} required maxlength="4000" {onkeydown}></textarea>
	<button>Send</button>
</form>
{#if error}<p class="error">{error}</p>{/if}
