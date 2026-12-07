<script lang="ts">
	import '../app.css';
	import { onMount } from 'svelte';
	import { refreshAll } from '$app/navigation';
	import { page } from '$app/state';
	import type { LayoutProps } from './$types';

	let { data, children }: LayoutProps = $props();

	// Not scalable, by design: poll the server for new messages every few seconds.
	onMount(() => {
		const timer = setInterval(() => {
			if (data.user && document.visibilityState === 'visible') refreshAll();
		}, 3000);
		return () => clearInterval(timer);
	});

	const isActive = (href: string) => page.url.pathname.startsWith(href);
</script>

{#if data.user}
	<div class="app">
		<nav class="sidebar">
			<header>
				<strong>{data.user.displayName}</strong>
				<form method="POST" action="/logout"><button class="link">Log out</button></form>
			</header>

			<section>
				<h2>Groups</h2>
				<ul>
					{#each data.groups as group (group.id)}
						<li><a href="/groups/{group.id}" class:active={isActive(`/groups/${group.id}`)}>{group.name}</a></li>
					{:else}
						<li class="muted">No groups yet</li>
					{/each}
				</ul>
				<a href="/" class="small">+ New group</a>
			</section>

			<section>
				<h2>
					Direct messages
					{#if data.pendingInvites > 0}<span class="badge" title="Pending invites">{data.pendingInvites}</span>{/if}
				</h2>
				<ul>
					{#each data.conversations as convo (convo.user.id)}
						<li><a href="/dm/{convo.user.id}" class:active={isActive(`/dm/${convo.user.id}`)}>{convo.user.displayName}</a></li>
					{:else}
						<li class="muted">No conversations</li>
					{/each}
				</ul>
				<form method="GET" action="/dm" class="inline">
					<input name="email" type="email" placeholder="Message by email…" required />
				</form>
			</section>
		</nav>
		<div class="content">{@render children()}</div>
	</div>
{:else}
	{@render children()}
{/if}
