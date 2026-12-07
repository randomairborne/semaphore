<script lang="ts">
	import { page } from '$app/state';
	import Avatar from '#lib/components/Avatar.svelte';
	import DrawerScrim from '#lib/components/DrawerScrim.svelte';
	import { DRAWER_IDS } from '#lib/drawer.ts';
	import { isDeletedHandle } from '#lib/handle.ts';
	import { personContextMenu } from '#lib/context-menu.svelte.ts';
	import { drawer } from '#lib/drawer.svelte.ts';
	import type { LayoutProps } from './$types';

	let { data, children }: LayoutProps = $props();
	// On narrow screens, /dm itself is just the list; inside a conversation it's a drawer from the right.
	const listOnly = $derived(page.url.pathname === '/dm');
</script>

<div class="split drawer-right" class:drawer-open={drawer.open === 'conversations'} class:list-only={listOnly}>
	<DrawerScrim />
	<nav class="sidebar" id={DRAWER_IDS.conversations} aria-label="Conversations">
		<h2>Direct messages</h2>
		<ul>
			{#each data.conversations as convo (convo.user.id)}
				{@const href = `/dm/${convo.user.id}`}
				<li>
					<a {href} class="with-avatar" class:active={page.url.pathname === href} {@attach personContextMenu(convo.user, page.data.user?.id)}
						><Avatar user={convo.user} size={22} /><span class="name">{convo.user.displayName} {#if !isDeletedHandle(convo.user.handle)}<span class="handle">@{convo.user.handle}</span>{/if}</span></a
					>
				</li>
			{:else}
				<li class="muted">No conversations yet</li>
			{/each}
		</ul>
		<form method="GET" action="/dm" class="sidebar-form">
			<div class="row">
				<input name="handle" placeholder="Direct message @handle…" required aria-label="Start a conversation by handle" />
				<button>Open</button>
			</div>
		</form>
	</nav>
	<div class="main">{@render children()}</div>
</div>
