<script lang="ts">
	import { enhance } from '$app/forms';
	import Attachments from '#lib/components/Attachments.svelte';
	import Avatar from '#lib/components/Avatar.svelte';
	import MessageComposer from '#lib/components/MessageComposer.svelte';
	import { formatTime } from '#lib/format.ts';
	import { onRealtime } from '#lib/realtime-client.ts';
	import { isDirectMessageWith, mergeById } from '#lib/realtime-events.ts';
	import { stickToBottom } from '#lib/stick-to-bottom.ts';
	import DrawerToggle from '#lib/components/DrawerToggle.svelte';
	import { isDeletedHandle } from '#lib/handle.ts';
	import { personContextMenu } from '#lib/context-menu.svelte.ts';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
	// Their messages stay readable after they delete their account, but nothing new can be sent.
	const otherDeleted = $derived(isDeletedHandle(data.other.handle));

	// Messages pushed over the socket since the page loaded, shown after the loaded ones.
	let live = $state<PageProps['data']['messages']>([]);
	const messages = $derived(mergeById(data.messages, live));
	$effect(() => {
		const otherId = data.other.id;
		live = [];
		return onRealtime((event) => {
			if (isDirectMessageWith(event, otherId)) live = [...live, event.message];
		});
	});
</script>

<svelte:head><title>{data.other.displayName} · Semaphore</title></svelte:head>

<div class="chat">
	<header class="chat-header">
		<span class="person" {@attach personContextMenu(data.other, data.user?.id)}><Avatar user={data.other} size={28} /></span>
		<h1 {@attach personContextMenu(data.other, data.user?.id)}>{data.other.displayName} {#if !otherDeleted}<span class="handle">@{data.other.handle}</span>{/if}</h1>
		<DrawerToggle name="conversations" label="Chats" />
	</header>

	<ol class="messages" {@attach stickToBottom(data.other.id)}>
		{#each messages as msg (msg.id)}
			{@const mine = msg.senderId !== data.other.id}
			{@const author = mine && data.user ? data.user : data.other}
			<li class="msg">
				<span class="person" {@attach personContextMenu(author, data.user?.id)}><Avatar user={author} size={36} /></span>
				<div class="msg-main">
				<div class="meta">
					<strong {@attach personContextMenu(author, data.user?.id)}>{author.displayName}</strong>
					<time>{formatTime(msg.createdAt)}</time>
				</div>
				{#if msg.invite}
					<div class="invite">
						<p>{mine ? 'You invited them' : 'Invited you'} to join <strong>{msg.invite.groupName}</strong></p>
						{#if msg.invite.status === 'pending' && !mine}
							<form method="POST" action="?/respond" use:enhance class="row">
								<input type="hidden" name="inviteId" value={msg.invite.id} />
								<button name="accept" value="true">Accept</button>
								<button name="accept" value="false" class="secondary">Decline</button>
							</form>
						{:else}
							<span class="status {msg.invite.status}">{msg.invite.status}</span>
						{/if}
					</div>
				{:else if msg.body}
					<p class="body">{msg.body}</p>
				{/if}
				<Attachments attachments={msg.attachments} />
				</div>
			</li>
		{:else}
			<li class="muted">No messages yet. Say hi!</li>
		{/each}
	</ol>

	{#if otherDeleted}
		<p class="muted conversation-closed">This account has been deleted, so it can’t receive messages.</p>
	{:else}
		<MessageComposer
			placeholder="Direct message {data.other.displayName}"
			error={form?.action === 'send' ? form.error : undefined}
			files={data.uploads.serverEnabled ? { maxBytes: data.uploads.maxFileBytes } : null}
		/>
	{/if}
	{#if form?.action === 'respond' && form.error}<p class="error composer-error">{form.error}</p>{/if}
</div>
