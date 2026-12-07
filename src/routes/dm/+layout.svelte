<script lang="ts">
	import { enhance, type SubmitFunction } from '$app/forms';
	import { page } from '$app/state';
	import { resultError } from '#lib/forms.ts';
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

	// Opening a conversation by handle: an unknown handle shows a small error under the box and
	// keeps what was typed, wherever you are, instead of going to an error page.
	let error = $state<string | null>(null);
	let opening = $state(false);
	/** Without JavaScript the form posts to /dm, and the error comes back as that page's form result. */
	const noJsError = $derived(page.form?.action === 'openDm' ? (page.form.error as string) : null);
	const openError = $derived(error ?? noJsError);

	const openConversation: SubmitFunction = ({ formElement }) => {
		opening = true;
		error = null;
		return async ({ result, update }) => {
			opening = false;
			if (result.type === 'redirect') {
				formElement.reset(); // the sidebar stays on screen, so empty the box for next time
				await update(); // to the conversation
				return;
			}
			error = resultError(result);
		};
	};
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
		<form method="POST" action="/dm?/open" class="sidebar-form" use:enhance={openConversation}>
			<div class="row">
				<input
					name="handle"
					placeholder="Direct message @handle…"
					required
					autocomplete="off"
					aria-label="Start a conversation by handle"
					aria-invalid={openError ? 'true' : undefined}
					aria-describedby={openError ? 'dm-open-error' : undefined}
					value={noJsError ? page.form?.handle : undefined}
					oninput={() => (error = null)}
				/>
				<button disabled={opening}>Open</button>
			</div>
			{#if openError}<p id="dm-open-error" class="error small" role="alert">{openError}</p>{/if}
		</form>
	</nav>
	<div class="main">{@render children()}</div>
</div>
