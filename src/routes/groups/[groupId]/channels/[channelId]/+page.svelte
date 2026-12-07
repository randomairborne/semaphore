<script lang="ts">
	import MessageComposer from '#lib/components/MessageComposer.svelte';
	import { formatTime } from '#lib/format.ts';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
	let showMembers = $state(true);
</script>

<svelte:head><title>#{data.channel.name} · {data.group.name} · Semaphore</title></svelte:head>

<div class="channel-view">
	<div class="chat">
		<header class="chat-header">
			<h1># {data.channel.name}</h1>
			<button
				class="secondary small members-toggle"
				aria-expanded={showMembers}
				aria-controls="members-panel"
				onclick={() => (showMembers = !showMembers)}
			>
				Members ({data.members.length})
			</button>
		</header>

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

	{#if showMembers}
		<aside id="members-panel" class="members-panel" aria-label="People in #{data.channel.name}">
			<h2>Members — {data.members.length}</h2>
			<ul>
				{#each data.members as m (m.id)}
					<li>
						<a href="/dm/{m.id}" title="@{m.handle}">{m.displayName}</a>
						{#if m.role === 'owner'}<span class="badge">creator</span>{/if}
					</li>
				{/each}
			</ul>
		</aside>
	{/if}
</div>
