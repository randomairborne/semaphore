<script lang="ts">
	import MessageComposer from '#lib/components/MessageComposer.svelte';
	import { formatTime } from '#lib/format.ts';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
</script>

<svelte:head><title>#{data.channel.name} · {data.group.name}</title></svelte:head>

<div class="chat">
	<header class="chat-header"><h1># {data.channel.name}</h1></header>

	<ol class="messages">
		{#each data.messages as msg (msg.id)}
			<li>
				<div class="meta">
					<strong>{msg.author.displayName}</strong>
					<time>{formatTime(msg.createdAt)}</time>
				</div>
				<p class="body">{msg.body}</p>
			</li>
		{:else}
			<li class="muted">No messages in #{data.channel.name} yet.</li>
		{/each}
	</ol>

	<MessageComposer placeholder="Message #{data.channel.name}" error={form?.error} />
</div>
