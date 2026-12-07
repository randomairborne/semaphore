<script lang="ts">
	import '../app.css';
	import { onMount } from 'svelte';
	import { refreshAll } from '$app/navigation';
	import { page } from '$app/state';
	import Logo from '#lib/components/Logo.svelte';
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
			<nav class="tabs" aria-label="Groups">
				{#each data.groups as group (group.id)}
					{@const href = `/groups/${group.id}`}
					<a {href} class="tab" class:active={isActive(href)} aria-current={isActive(href) ? 'page' : undefined}>
						{group.name}
					</a>
				{/each}
				<a href="/" class="tab new" class:active={page.url.pathname === '/'} title="Create a group">+ New group</a>
			</nav>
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
{:else}
	{@render children()}
{/if}
