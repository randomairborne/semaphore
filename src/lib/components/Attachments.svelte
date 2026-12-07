<script lang="ts">
	import { formatBytes } from '#lib/files.ts';

	interface Attachment {
		id: number;
		name: string;
		size: number;
		isImage: boolean;
	}
	let { attachments }: { attachments: Attachment[] } = $props();
</script>

{#if attachments.length}
	<ul class="attachments">
		{#each attachments as a (a.id)}
			<li>
				{#if a.isImage}
					<a href="/files/{a.id}" target="_blank" rel="noopener" class="image-attachment" title="{a.name} ({formatBytes(a.size)})">
						<img src="/files/{a.id}" alt={a.name} loading="lazy" />
					</a>
				{:else}
					<a href="/files/{a.id}" download={a.name} class="file-attachment">
						<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"
							><path d="M4 1.5h5L12.5 5v9.5h-8.5z M9 1.5V5h3.5" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" /></svg
						>
						<span class="file-name">{a.name}</span>
						<span class="file-size">{formatBytes(a.size)}</span>
					</a>
				{/if}
			</li>
		{/each}
	</ul>
{/if}
