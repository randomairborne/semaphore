<script lang="ts">
	// Self-hosted via Fontsource: the font files are bundled into the build, never fetched from a CDN.
	import '@fontsource-variable/atkinson-hyperlegible-next/wght.css';
	import '@fontsource-variable/atkinson-hyperlegible-next/wght-italic.css';
	import '../app.css';
	import { onMount } from 'svelte';
	import { goto, refreshAll } from '$app/navigation';
	import { page } from '$app/state';
	import Logo from '#lib/components/Logo.svelte';
	import { runBy } from '#lib/about.ts';
	import NewGroupDialog from '#lib/components/NewGroupDialog.svelte';
	import Toasts from '#lib/components/Toasts.svelte';
	import {
		notificationPermission,
		requestNotificationPermission,
		syncNotificationPermission
	} from '#lib/notification-permission.svelte.ts';
	import {
		cursorKey,
		mentionNotification,
		nextCursor,
		parseCursor,
		shouldNotify,
		type MentionNotice
	} from '#lib/notifications.ts';
	import type { LayoutProps } from './$types';

	let { data, children }: LayoutProps = $props();

	// Not scalable, by design: poll the server for new messages every few seconds.
	onMount(() => {
		syncNotificationPermission();
		const timer = setInterval(() => {
			if (!data.user) return;
			if (document.visibilityState === 'visible') refreshAll();
			// Mentions are checked even in background tabs: that's when a notification matters.
			// (Browsers throttle background timers, so these may arrive up to a minute late.)
			checkMentions();
		}, 3000);
		checkMentions();
		return () => clearInterval(timer);
	});

	let checking = false;
	async function checkMentions() {
		if (!data.user || checking) return;
		checking = true;
		const key = cursorKey(data.user.id);
		try {
			const cursor = parseCursor(localStorage.getItem(key));
			const res = await fetch(cursor === null ? '/api/mentions' : `/api/mentions?after=${cursor}`);
			if (!res.ok) return;
			const result: { latest: number; mentions: MentionNotice[] } = await res.json();
			// Another tab may have handled some of these while we waited.
			const handled = parseCursor(localStorage.getItem(key)) ?? -1;
			if (cursor !== null) {
				for (const mention of result.mentions) if (mention.id > handled) notify(mention);
			}
			localStorage.setItem(key, String(Math.max(handled, nextCursor(cursor, result))));
		} catch {
			// Offline or server restarting: try again on the next tick.
		} finally {
			checking = false;
		}
	}

	function notify(mention: MentionNotice) {
		if (notificationPermission.value !== 'granted') return;
		const view = { visible: document.visibilityState === 'visible', pathname: page.url.pathname };
		if (!shouldNotify(mention, view)) return;
		const { title, body, url, tag } = mentionNotification(mention);
		const n = new Notification(title, { body, tag, icon: '/favicon.svg' });
		n.onclick = () => {
			window.focus();
			goto(url);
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
			<nav class="tabs" aria-label="Groups">
				{#each data.groups as group (group.id)}
					{@const href = `/groups/${group.id}`}
					<a {href} class="tab" class:active={isActive(href)} aria-current={isActive(href) ? 'page' : undefined}>
						{group.name}
					</a>
				{/each}
			</nav>
			<button class="add-group" commandfor="new-group-dialog" command="show-modal" title="Create a group" aria-label="Create a group">
				<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M8 3v10M3 8h10" stroke="currentColor" stroke-width="2" stroke-linecap="round" /></svg>
			</button>
			</div>
			<div class="topbar-right">
				{#if notificationPermission.value === 'default'}
					<button class="notify-prompt" onclick={requestNotificationPermission} title="Get a notification when someone @mentions you">
						<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="M8 1.5a4 4 0 0 0-4 4v2.7L2.6 11h10.8L12 8.2V5.5a4 4 0 0 0-4-4ZM6.3 12.5a1.8 1.8 0 0 0 3.4 0" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" /></svg>
						Enable notifications
					</button>
				{/if}
				<a href="/dm" class="tab" class:active={isActive('/dm')}>
					Messages
					{#if data.pendingInvites > 0}<span class="badge" title="Pending invites">{data.pendingInvites}</span>{/if}
				</a>
				<a href="/settings" class="who" class:active={isActive('/settings')} title="Profile settings">
					{data.user.displayName} <span class="handle">@{data.user.handle}</span>
				</a>
				<form method="POST" action="/logout"><button class="link">Log out</button></form>
			</div>
		</header>
		<div class="workspace">{@render children()}</div>
	</div>
	<NewGroupDialog />
{:else}
	{@render children()}
{/if}
<Toasts />
