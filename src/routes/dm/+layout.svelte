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
				<li><a {href} class:active={page.url.pathname === href}>{convo.user.displayName}</a></li>
			{:else}
				<li class="muted">No conversations yet</li>
			{/each}
		</ul>
		<form method="GET" action="/dm" class="sidebar-form">
			<input name="email" type="email" placeholder="Message by email…" required />
		</form>
	</nav>
	<div class="main">{@render children()}</div>
</div>
