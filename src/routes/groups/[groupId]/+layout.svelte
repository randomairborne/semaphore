<script lang="ts">
	import { page } from '$app/state';
	import type { LayoutProps } from './$types';

	let { data, children }: LayoutProps = $props();
</script>

<div class="group">
	<nav class="channels">
		<h2><a href="/groups/{data.group.id}">{data.group.name}</a></h2>
		<ul>
			{#each data.channels as channel (channel.id)}
				{@const href = `/groups/${data.group.id}/channels/${channel.id}`}
				<li><a {href} class:active={page.url.pathname === href}># {channel.name}</a></li>
			{/each}
		</ul>
	</nav>
	<div class="group-content">{@render children()}</div>
</div>
