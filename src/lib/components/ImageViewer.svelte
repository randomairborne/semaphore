<script lang="ts">
	import { afterNavigate } from '$app/navigation';
	import { formatBytes } from '#lib/files.ts';
	import { closeImage, viewer } from '#lib/image-viewer.svelte.ts';

	/**
	 * Shows an uploaded picture large, over the page. Closes with the × button, Escape, a click on
	 * the dimmed backdrop (the native dialog handles both), or navigating away.
	 */
	let dialog: HTMLDialogElement;

	$effect(() => {
		if (viewer.image && !dialog.open) dialog.showModal();
		else if (!viewer.image && dialog.open) dialog.close();
	});

	afterNavigate(closeImage);
</script>

<dialog bind:this={dialog} class="image-viewer" closedby="any" aria-label={viewer.image?.name ?? 'Image'} onclose={closeImage}>
	{#if viewer.image}
		{@const image = viewer.image}
		<figure>
			<img src={image.src} alt={image.name} />
			<figcaption>
				<span class="viewer-name">{image.name}</span>
				<span class="viewer-size">{formatBytes(image.size)}</span>
				<a href={image.src} download={image.name}>Download</a>
				<a href={image.src} target="_blank" rel="noopener">Open original</a>
				<button type="button" class="viewer-close" aria-label="Close" onclick={closeImage}>×</button>
			</figcaption>
		</figure>
	{/if}
</dialog>
