<script lang="ts">
	import { enhance } from '$app/forms';
	import { page } from '$app/state';
	import { confirmSubmit, removeMemberMessage } from '#lib/confirm.ts';
	import Attachments from '#lib/components/Attachments.svelte';
	import Avatar from '#lib/components/Avatar.svelte';
	import MemberMenu from '#lib/components/MemberMenu.svelte';
	import { personContextMenu } from '#lib/context-menu.svelte.ts';
	import MessageComposer from '#lib/components/MessageComposer.svelte';
	import { formatTime } from '#lib/format.ts';
	import { splitMentions } from '#lib/mentions.ts';
	import { onRealtime } from '#lib/realtime-client.ts';
	import { isChannelMessageFor, mergeById } from '#lib/realtime-events.ts';
	import { stickToBottom } from '#lib/stick-to-bottom.ts';
	import DrawerToggle from '#lib/components/DrawerToggle.svelte';
	import { NARROW_SCREEN } from '#lib/drawer.ts';
	import { MediaQuery } from 'svelte/reactivity';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	// Messages pushed over the socket since the page loaded, shown after the loaded ones.
	let live = $state<PageProps['data']['messages']>([]);
	const messages = $derived(mergeById(data.messages, live));
	$effect(() => {
		const groupId = data.group.id;
		const channelId = data.channel.id;
		live = [];
		return onRealtime((event) => {
			if (isChannelMessageFor(event, groupId, channelId)) live = [...live, event.message];
		});
	});

	// The members panel starts open beside the chat on wide screens, but closed on narrow ones,
	// where it covers the chat. Each keeps its own state, and CSS shows the one for the current
	// width (classes below), so a phone never flashes the panel before the script has loaded.
	const narrow = new MediaQuery(NARROW_SCREEN, false);
	let membersWide = $state(true);
	let membersNarrow = $state(false);
	const showMembers = $derived(narrow.current ? membersNarrow : membersWide);
	function toggleMembers() {
		if (narrow.current) membersNarrow = !membersNarrow;
		else membersWide = !membersWide;
	}
	const myHandle = $derived(data.user?.handle);
	const uploadsOn = $derived(data.uploads.serverEnabled && data.channel.uploadsEnabled);
	const sendError = $derived(form?.action === 'send' ? form.error : undefined);
</script>

<svelte:head><title>#{data.channel.name} · {data.group.name} · Semaphore</title></svelte:head>

<div class="channel-view">
	<div class="chat">
		<header class="chat-header">
			<DrawerToggle name="channels" label="Channels" />
			<h1># {data.channel.name}</h1>
			{#if data.isOwner && data.uploads.serverEnabled}
				<!-- Channel setting for the group creator: allow or forbid file uploads here. -->
				<form method="POST" action="?/setUploads" use:enhance class="channel-setting">
					<input type="hidden" name="enabled" value={String(!data.channel.uploadsEnabled)} />
					<button
						class="secondary small"
						role="switch"
						aria-checked={data.channel.uploadsEnabled}
						title={data.channel.uploadsEnabled ? 'Members can attach files here. Click to turn off.' : 'File uploads are off here. Click to turn on.'}
					>
						<span class="label-long">File uploads:</span><span class="label-short">Files:</span>
						{data.channel.uploadsEnabled ? 'On' : 'Off'}
					</button>
				</form>
			{/if}
			<button
				class="secondary small members-toggle"
				aria-expanded={showMembers}
				aria-controls="members-panel"
				onclick={toggleMembers}
			>
				Members ({data.members.length})
			</button>
		</header>

		<ol class="messages" {@attach stickToBottom(data.channel.id)}>
			{#each messages as msg (msg.id)}
				{@const parts = splitMentions(msg.body)}
				<li class="msg" class:mentions-me={parts.some((p) => p.type === 'mention' && p.handle === myHandle)}>
					<span class="person" {@attach personContextMenu(msg.author, data.user?.id, true)}><Avatar user={msg.author} size={36} /></span>
					<div class="msg-main">
						<div class="meta">
							<strong {@attach personContextMenu(msg.author, data.user?.id, true)}>{msg.author.displayName}</strong>
							<time>{formatTime(msg.createdAt)}</time>
						</div>
						{#if msg.body}
							<p class="body">
								{#each parts as part, i (i)}{#if part.type === 'mention'}<span class="mention" class:me={part.handle === myHandle}>{part.text}</span>{:else}{part.text}{/if}{/each}
							</p>
						{/if}
						<Attachments attachments={msg.attachments} />
					</div>
				</li>
			{:else}
				<li class="muted">No messages in #{data.channel.name} yet.</li>
			{/each}
		</ol>

		<MessageComposer
			placeholder="Message #{data.channel.name}"
			error={sendError}
			files={uploadsOn ? { maxBytes: data.uploads.maxFileBytes } : null}
			filesOffReason={data.uploads.serverEnabled && !data.channel.uploadsEnabled
				? `File uploads are turned off in #${data.channel.name}`
				: null}
		/>
		{#if form?.action === 'setUploads' && form.error}<p class="error composer-error">{form.error}</p>{/if}
	</div>

	<aside
		id="members-panel"
		class="members-panel"
		class:wide-open={membersWide}
		class:narrow-open={membersNarrow}
		aria-label="People in #{data.channel.name}"
	>
			<div class="members-head">
			<h2>Members — {data.members.length}</h2>
			<button type="button" class="icon members-close" aria-label="Close members" onclick={() => (membersNarrow = false)}>×</button>
		</div>
		<ul>
			{#each data.members as m (m.id)}
				<li {@attach personContextMenu(m, data.user?.id, true)}>
					<Avatar user={m} size={22} />
					<MemberMenu member={m} selfId={data.user?.id} />
					{#if m.role === 'owner'}<span class="badge">creator</span>{/if}
					{#if data.isOwner && m.role !== 'owner'}
						<!-- The group creator can remove people from here too (same action as the group page). -->
						<form
							method="POST"
							action="/groups/{data.group.id}?/removeMember"
							class="member-remove"
							use:enhance={confirmSubmit(removeMemberMessage(m, data.group.name), undefined, { stay: true })}
						>
							<input type="hidden" name="memberId" value={m.id} />
							<button class="icon" title="Remove {m.displayName} from {data.group.name}" aria-label="Remove {m.displayName} from the group">×</button>
						</form>
					{/if}
				</li>
			{/each}
		</ul>
		{#if page.form?.action === 'removeMember' && page.form.error}<p class="error small" role="alert">{page.form.error}</p>{/if}
	</aside>
</div>
