<script lang="ts">
	import '../app.css';
	import { onMount } from 'svelte';
	import { refreshAll } from '$app/navigation';
	import { page } from '$app/state';
	import Logo from '#lib/components/Logo.svelte';
	import NewGroupDialog from '#lib/components/NewGroupDialog.svelte';
	import type { LayoutProps } from './$types';

	let { data, children }: LayoutProps = $props();

	// Not scalable, by design: poll the server for new messages every few seconds.
	onMount(() => {
		const timer = setInterval(() => {
			if (data.user && document.visibilityState === 'visible') refreshAll();
		}, 3000);
		return () => clearInterval(timer);
	});

	const isActive = (href: string) =>
		page.url.pathname === href || page.url.pathname.startsWith(`${href}/`);
</script>

{#if data.user}
	<div class="app">
		<header class="topbar">
			<a href="/" class="brand" aria-label="Semaphore home"><Logo size={26} title={null} /><span>Semaphore</span></a>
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
