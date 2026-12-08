<script lang="ts">
	import { formatBytes } from '#lib/files.ts';
	import { opensInViewer } from '#lib/image-viewer.ts';
	import { openImage } from '#lib/image-viewer.svelte.ts';
	import { openPdf } from '#lib/pdf-viewer.svelte.ts';

	interface Attachment {
		id: number;
		name: string;
		size: number;
		isImage: boolean;
		isAudio: boolean;
		isPdf: boolean;
	}
	let { attachments }: { attachments: Attachment[] } = $props();
</script>

{#snippet fileIcon()}
	<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"
		><path d="M4 1.5h5L12.5 5v9.5h-8.5z M9 1.5V5h3.5" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" /></svg
	>
{/snippet}

{#if attachments.length}
	<ul class="attachments">
		{#each attachments as a (a.id)}
			<li>
				{#if a.isImage}
					<!-- A plain click opens the viewer; modifier/middle clicks (and no JavaScript) still open a tab. -->
					<a
						href="/files/{a.id}"
						target="_blank"
						rel="noopener"
						class="image-attachment"
						title="{a.name} ({formatBytes(a.size)})"
						onclick={(event) => {
							if (!opensInViewer(event)) return;
							event.preventDefault();
							openImage({ src: `/files/${a.id}`, name: a.name, size: a.size });
						}}
					>
						<img src="/files/{a.id}" alt={a.name} loading="lazy" />
					</a>
				{:else if a.isAudio}
					<!-- Played in place with the browser's own controls; the name doubles as a download link. -->
					<figure class="audio-attachment">
						<figcaption>
							<a href="/files/{a.id}" download={a.name} title="Download {a.name}"
								>{@render fileIcon()}<span class="file-name">{a.name}</span></a
							>
							<span class="file-size">{formatBytes(a.size)}</span>
						</figcaption>
						<audio controls preload="metadata" src="/files/{a.id}" aria-label="Play {a.name}"></audio>
					</figure>
				{:else if a.isPdf}
					<!-- A plain click opens the PDF viewer; modifier/middle clicks (and no JavaScript) download it. -->
					<a
						href="/files/{a.id}"
						download={a.name}
						class="file-attachment pdf-attachment"
						title="View {a.name}"
						onclick={(event) => {
							if (!opensInViewer(event)) return;
							event.preventDefault();
							openPdf({ src: `/files/${a.id}`, name: a.name, size: a.size });
						}}
					>
						<span class="file-kind" aria-hidden="true">PDF</span>
						<span class="file-name">{a.name}</span>
						<span class="file-size">{formatBytes(a.size)}</span>
					</a>
				{:else}
					<a href="/files/{a.id}" download={a.name} class="file-attachment">
						{@render fileIcon()}
						<span class="file-name">{a.name}</span>
						<span class="file-size">{formatBytes(a.size)}</span>
					</a>
				{/if}
			</li>
		{/each}
	</ul>
{/if}
