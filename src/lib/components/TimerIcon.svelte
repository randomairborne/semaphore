<!-- A stopwatch: marks disappearing messages and their setting. Decorative (aria-hidden). -->
<script lang="ts">
	let { size = 14 }: { size?: number } = $props();
</script>

<svg class="timer-icon" viewBox="0 0 16 16" width={size} height={size} aria-hidden="true"
	><circle cx="8" cy="9" r="5.5" fill="none" stroke="currentColor" stroke-width="1.4" /><path
		d="M8 6v3.2l2 1.3M6.3 1.8h3.4"
		fill="none"
		stroke="currentColor"
		stroke-width="1.4"
		stroke-linecap="round"
	/></svg
>
