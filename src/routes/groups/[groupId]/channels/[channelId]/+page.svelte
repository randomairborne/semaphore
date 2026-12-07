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
	import { isChannelDisappearFor, isChannelMessageFor, isChannelPinFor, mergeById } from '#lib/realtime-events.ts';
	import { expiryClock } from '#lib/expiry-clock.svelte.ts';
	import { isExpired } from '#lib/disappearing.ts';
	import DisappearSetting from '#lib/components/DisappearSetting.svelte';
	import TimerIcon from '#lib/components/TimerIcon.svelte';
	import { stickToBottom } from '#lib/stick-to-bottom.ts';
	import { pinPreview } from '#lib/pins.ts';
	import { showInfo } from '#lib/toasts.svelte.ts';
	import DrawerToggle from '#lib/components/DrawerToggle.svelte';
	import { NARROW_SCREEN } from '#lib/drawer.ts';
	import { MediaQuery } from 'svelte/reactivity';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	/** A pushpin, drawn on a 16×16 grid. */
	const PIN_ICON = 'M6 1.5h4l-.6 4.2 2.6 2.3v1.3H4V8l2.6-2.3zM8 9.3v5.2';

	// Messages pushed over the socket since the page loaded, shown after the loaded ones.
	let live = $state<PageProps['data']['messages']>([]);
	const allMessages = $derived(mergeById(data.messages, live));
	// Disappearing messages drop out of the list the moment they expire.
	const clock = expiryClock(() => (pin ? [...allMessages, pin.message] : allMessages));
	const messages = $derived(clock.visible(allMessages));
	// How long new messages here last; follows the loaded data, overridden by live changes.
	let disappearAfter = $derived(data.channel.disappearAfter);
	// The channel's pinned message (shown in a yellow bar above the composer). It follows the loaded
	// data (so switching channels shows that channel's pin), and a pin change pushed over the socket
	// overrides it until the next load, so the bar updates for everyone without a reload.
	let pin = $derived(data.pin);
	$effect(() => {
		const groupId = data.group.id;
		const channelId = data.channel.id;
		live = [];
		return onRealtime((event) => {
			if (isChannelMessageFor(event, groupId, channelId)) live = [...live, event.message];
			if (isChannelPinFor(event, groupId, channelId)) pin = event.pin;
			if (isChannelDisappearFor(event, groupId, channelId)) disappearAfter = event.disappearAfter;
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
	/** Scroll the conversation to the pinned message and flash it, if it's among those loaded. */
	function showPinned(messageId: number) {
		const el = document.getElementById(`msg-${messageId}`);
		if (!el) {
			showInfo('The pinned message is further back than the messages shown here.');
			return;
		}
		el.scrollIntoView({ block: 'center', behavior: 'smooth' });
		el.classList.remove('flash');
		void el.offsetWidth; // restart the animation if it was already flashing
		el.classList.add('flash');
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
			<DisappearSetting value={disappearAfter} canEdit={data.isOwner} where="#{data.channel.name}" />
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
				{@const isPinned = pin?.messageId === msg.id}
				<li
					id="msg-{msg.id}"
					class="msg"
					class:pinned={isPinned}
					class:mentions-me={parts.some((p) => p.type === 'mention' && p.handle === myHandle)}
				>
					<span class="person" {@attach personContextMenu(msg.author, data.user?.id, true)}><Avatar user={msg.author} size={36} /></span>
					<div class="msg-main">
						<div class="meta">
							<strong {@attach personContextMenu(msg.author, data.user?.id, true)}>{msg.author.displayName}</strong>
							<time>{formatTime(msg.createdAt)}</time>
							{#if msg.expiresAt !== null}
								<span class="expires" title="Disappears at {formatTime(msg.expiresAt)}" aria-label="Disappears at {formatTime(msg.expiresAt)}" role="img"><TimerIcon size={12} /></span>
							{/if}
							{#if isPinned}<span class="pinned-tag">Pinned</span>{/if}
							{#if data.isOwner}
								<!-- The group creator pins a message (replacing the current pin), or unpins it. -->
								<form method="POST" action={isPinned ? '?/unpin' : '?/pin'} use:enhance class="msg-pin">
									<input type="hidden" name="messageId" value={msg.id} />
									<button
										class="icon"
										title={isPinned ? 'Unpin this message' : `Pin to the bottom of #${data.channel.name}`}
										aria-label={isPinned ? 'Unpin this message' : 'Pin this message'}
										aria-pressed={isPinned}
									>
										<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"
											><path d={PIN_ICON} fill={isPinned ? 'currentColor' : 'none'} stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" /></svg
										>
									</button>
								</form>
							{/if}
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

		{#if pin && !isExpired(pin.message, clock.now)}
			{@const pinned = pin}
			<!-- The pinned message, in a yellow bar that stays at the bottom of the chat above the composer. -->
			<section class="pinned-bar" aria-label="Pinned message">
				<button type="button" class="pinned-show" onclick={() => showPinned(pinned.messageId)} title="Show it in the conversation">
					<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"
						><path d={PIN_ICON} fill="currentColor" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" /></svg
					>
					<span class="pinned-text">
						<span class="pinned-label">Pinned · <strong>{pinned.message.author.displayName}</strong> · {formatTime(pinned.message.createdAt)}</span>
						<span class="pinned-body">{pinPreview(pinned.message)}</span>
					</span>
				</button>
				{#if data.isOwner}
					<form method="POST" action="?/unpin" use:enhance>
						<button class="icon pinned-unpin" title="Unpin" aria-label="Unpin this message">×</button>
					</form>
				{/if}
			</section>
		{/if}

		<MessageComposer
			placeholder="Message #{data.channel.name}"
			error={sendError}
			files={uploadsOn ? { maxBytes: data.uploads.maxFileBytes } : null}
			filesOffReason={data.uploads.serverEnabled && !data.channel.uploadsEnabled
				? `File uploads are turned off in #${data.channel.name}`
				: null}
		/>
		{#if (form?.action === 'setUploads' || form?.action === 'setDisappear' || form?.action === 'pin' || form?.action === 'unpin') && form.error}<p class="error composer-error">{form.error}</p>{/if}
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
