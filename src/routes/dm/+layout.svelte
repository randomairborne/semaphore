<script lang="ts">
	import { page } from '$app/state';
	import type { LayoutProps } from './$types';

	let { data, children }: LayoutProps = $props();
</script>

<div class="split">
	<nav class="sidebar" aria-label="Conversations">
		<h2>Direct messages</h2>
		<ul>
			{#each data.conversations as convo (convo.user.id)}
				{@const href = `/dm/${convo.user.id}`}
				<li><a {href} class:active={page.url.pathname === href}>{convo.user.displayName} <span class="handle">@{convo.user.handle}</span></a></li>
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
