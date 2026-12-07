<script lang="ts">
	let { text, label = 'Copy' }: { text: string; label?: string } = $props();
	let copied = $state(false);
	let timer: ReturnType<typeof setTimeout> | undefined;

	async function copy() {
		try {
			await navigator.clipboard.writeText(text);
			copied = true;
			clearTimeout(timer);
			timer = setTimeout(() => (copied = false), 2000);
		} catch {
			// Clipboard unavailable (e.g. insecure context): leave the text selectable instead.
			copied = false;
		}
	}
</script>

<button type="button" class="secondary small" onclick={copy} aria-live="polite">{copied ? 'Copied!' : label}</button>
