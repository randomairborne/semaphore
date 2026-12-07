<script lang="ts">
	import { fly } from 'svelte/transition';
	import { dismissToast, toasts } from '#lib/toasts.svelte.ts';
</script>

<!-- Announced to screen readers as they appear; each can be dismissed. -->
<div class="toasts" aria-live="assertive">
	{#each toasts.list as toast (toast.id)}
		<div class="toast {toast.kind}" role="alert" transition:fly={{ y: 12, duration: 180 }}>
			<svg class="toast-icon" viewBox="0 0 16 16" width="18" height="18" aria-hidden="true"
				><circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" stroke-width="1.4" /><path
					d="M8 4.6v4.2M8 11.1v.3"
					stroke="currentColor"
					stroke-width="1.6"
					stroke-linecap="round"
				/></svg
			>
			<p>{toast.message}</p>
			<button class="toast-close" aria-label="Dismiss" onclick={() => dismissToast(toast.id)}>×</button>
		</div>
	{/each}
</div>
