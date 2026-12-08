<script lang="ts">
	// Self-hosted via Fontsource: the font files are bundled into the build, never fetched from a CDN.
	import '@fontsource-variable/atkinson-hyperlegible-next/wght.css';
	import '@fontsource-variable/atkinson-hyperlegible-next/wght-italic.css';
	import '../app.css';
	import { onMount } from 'svelte';
	import { goto, refreshAll } from '$app/navigation';
	import { page } from '$app/state';
	import Logo from '#lib/components/Logo.svelte';
	import Avatar from '#lib/components/Avatar.svelte';
	import { runBy } from '#lib/about.ts';
	import GroupTabs from '#lib/components/GroupTabs.svelte';
	import NewGroupDialog from '#lib/components/NewGroupDialog.svelte';
	import ImageViewer from '#lib/components/ImageViewer.svelte';
	import PdfViewer from '#lib/components/PdfViewer.svelte';
	import PageAlert from '#lib/components/PageAlert.svelte';
	import ContextMenu from '#lib/components/ContextMenu.svelte';
	import { receivePage } from '#lib/paging.svelte.ts';
	import { avatarUrl } from '#lib/avatars.ts';
	import Toasts from '#lib/components/Toasts.svelte';
	import {
		notificationPermission,
		requestNotificationPermission,
		syncNotificationPermission
	} from '#lib/notification-permission.svelte.ts';
	import {
		directMessageNotification,
		mentionNotification,
		shouldNotify,
		shouldNotifyDirectMessage,
		type IncomingDirectMessage,
		type MentionNotice
	} from '#lib/notifications.ts';
	import { connectRealtime, onRealtime } from '#lib/realtime-client.ts';
	import { loadLastChannels, recordVisit } from '#lib/last-channel.svelte.ts';
	import type { LayoutProps } from './$types';

	let { data, children }: LayoutProps = $props();

	onMount(syncNotificationPermission);

	// Live updates: one socket per tab while logged in (keyed on the id, so it isn't reopened
	// every time the layout's data reloads). Pages listen for their own messages; mentions are
	// handled here, in every tab, since that's when a notification matters.
	const userId = $derived(data.user?.id);

	// Remember the channel open in each group, so switching back to the group returns to it.
	$effect(() => {
		if (userId !== undefined) loadLastChannels(userId);
	});
	$effect(() => {
		recordVisit(page.url.pathname, page.error !== null);
	});
	$effect(() => {
		if (userId === undefined) return;
		const stopListening = onRealtime((event) => {
			if (event.type === 'mention') notify(event.notice);
			if (event.type === 'direct-message') notifyDirectMessage(event);
			if (event.type === 'page') {
				receivePage({ from: event.from, at: event.at });
				notifyPage(event.from);
			}
		});
		// After a drop, reload the page's data to pick up anything sent while disconnected.
		const disconnect = connectRealtime({ onReconnect: () => refreshAll() });
		return () => {
			stopListening();
			disconnect();
		};
	});

	function notify(mention: MentionNotice) {
		if (notificationPermission.value !== 'granted') return;
		const view = { visible: document.visibilityState === 'visible', pathname: page.url.pathname };
		if (!shouldNotify(mention, view)) return;
		const { title, body, icon, url, tag } = mentionNotification(mention);
		const n = new Notification(title, { body, tag, icon });
		n.onclick = () => {
			window.focus();
			goto(url);
			n.close();
		};
	}

	/** A direct message to you notifies like a mention, unless you're looking at that conversation. */
	function notifyDirectMessage(dm: IncomingDirectMessage) {
		if (notificationPermission.value !== 'granted' || !data.user) return;
		const view = { visible: document.visibilityState === 'visible', pathname: page.url.pathname };
		if (!shouldNotifyDirectMessage(dm, data.user.id, view)) return;
		const { title, body, icon, url, tag } = directMessageNotification(dm);
		const n = new Notification(title, { body, tag, icon });
		n.onclick = () => {
			window.focus();
			goto(url);
			n.close();
		};
	}

	/** A page also raises a browser notification when this tab isn't in view (the alert waits inside). */
	function notifyPage(from: { id: number; displayName: string; avatar: string | null }) {
		if (notificationPermission.value !== 'granted' || document.visibilityState === 'visible') return;
		const n = new Notification(`${from.displayName} needs you`, {
			body: 'You were paged in Semaphore.',
			tag: `semaphore-page-${from.id}`,
			icon: from.avatar ? avatarUrl(from.avatar) : '/favicon.svg',
			requireInteraction: true
		});
		n.onclick = () => {
			window.focus();
			n.close();
		};
	}

	const isActive = (href: string) =>
		page.url.pathname === href || page.url.pathname.startsWith(`${href}/`);
</script>

{#if data.user}
	<div class="app">
		<header class="topbar">
			<a href="/" class="brand" aria-label="Semaphore home"
				><Logo size={26} title={null} /><span>Semaphore</span
				>{#if data.organization}<span class="brand-org" title={runBy(data.organization)}>{data.organization}</span>{/if}</a
			>
			<div class="tab-strip">
			<!-- Phones only: DMs as the first "server" in the bottom bar, pinned while the groups scroll.
			     (Wide screens use the Direct messages link on the right instead.) -->
			<a
				href="/dm"
				class="tab dm-tab"
				class:active={isActive('/dm')}
				aria-current={isActive('/dm') ? 'page' : undefined}
				aria-label={data.pendingInvites > 0 ? `Direct messages, ${data.pendingInvites} pending invites` : 'Direct messages'}
				title="Direct messages"
			>
				<span class="dm-icon" aria-hidden="true">@</span>
				{#if data.pendingInvites > 0}<span class="badge" aria-hidden="true">{data.pendingInvites}</span>{/if}
			</a>
			<GroupTabs groups={data.groups} channelIds={data.channelIds} selfId={data.user.id} />
			<button class="add-group" commandfor="new-group-dialog" command="show-modal" title="Create or join a group" aria-label="Create or join a group">
				<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M8 3v10M3 8h10" stroke="currentColor" stroke-width="2" stroke-linecap="round" /></svg>
			</button>
			</div>
			<div class="topbar-right">
				{#if notificationPermission.value === 'default'}
					<button class="notify-prompt" onclick={requestNotificationPermission} title="Get a notification when someone @mentions or messages you">
						<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="M8 1.5a4 4 0 0 0-4 4v2.7L2.6 11h10.8L12 8.2V5.5a4 4 0 0 0-4-4ZM6.3 12.5a1.8 1.8 0 0 0 3.4 0" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" /></svg>
						<!-- On phones only the bell shows; the text stays for screen readers. -->
						<span class="collapse-label">Enable notifications</span>
					</button>
				{/if}
				<a href="/dm" class="tab dm-link" class:active={isActive('/dm')}>
					Direct messages
					{#if data.pendingInvites > 0}<span class="badge" title="Pending invites">{data.pendingInvites}</span>{/if}
				</a>
				<a href="/settings" class="who" class:active={isActive('/settings')} title="Profile settings">
					<Avatar user={data.user} size={24} /><span class="who-name">{data.user.displayName} <span class="handle">@{data.user.handle}</span></span>
				</a>
				<form method="POST" action="/logout"><button class="link">Log out</button></form>
			</div>
		</header>
		<div class="workspace">{@render children()}</div>
	</div>
	<NewGroupDialog />
	<ImageViewer />
	<PdfViewer />
	<PageAlert />
	<ContextMenu />
{:else}
	{@render children()}
{/if}
<Toasts />
