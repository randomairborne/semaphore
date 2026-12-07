<script lang="ts">
	import { enhance } from '$app/forms';
	import { page } from '$app/state';
	import Avatar from '#lib/components/Avatar.svelte';
	import MemberMenu from '#lib/components/MemberMenu.svelte';
	import { personContextMenu } from '#lib/context-menu.svelte.ts';
	import CopyButton from '#lib/components/CopyButton.svelte';
	import DrawerToggle from '#lib/components/DrawerToggle.svelte';
	import { confirmSubmit, leaveGroupMessage, removeMemberMessage } from '#lib/confirm.ts';
	import { formatTimeUntil } from '#lib/format.ts';
	import { DEFAULT_EXPIRY_MS, EXPIRY_CHOICES, MAX_USES_CHOICES, choiceValue } from '#lib/invite-options.ts';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
	const linkUrl = (token: string) => `${page.url.origin}/invite/${token}`;
	const newLinkId = $derived(form?.action === 'createLink' && 'newLinkId' in form ? form.newLinkId : null);
</script>

<svelte:head><title>{data.group.name} · Semaphore</title></svelte:head>

<main class="padded">
	<div class="page-head">
		<DrawerToggle name="channels" label="Channels" />
		<h1>{data.group.name}</h1>
	</div>
	<p class="muted"><span class="label-long">Pick a channel on the left to start chatting.</span><span class="label-short">Open <strong>Channels</strong> to pick one and start chatting.</span></p>

	<section>
		<h2>Invite someone</h2>
		<p class="muted">They'll get the invite as a direct message from you.</p>
		<form method="POST" action="?/invite" use:enhance class="row">
			<input name="handle" placeholder="@handle" required aria-label="Handle to invite" />
			<button>Invite</button>
		</form>
		{#if form?.action === 'invite'}
			{#if form.error}<p class="error">{form.error}</p>{/if}
			{#if 'invited' in form}<p class="success">Invite sent to {form.invited}.</p>{/if}
		{/if}
	</section>

	<section>
		<h2>Invite links</h2>
		<p class="muted">
			Anyone with a link can join until it expires or runs out of uses. People without an account are asked to
			sign up first.
		</p>
		<form method="POST" action="?/createLink" use:enhance={() => ({ update }) => update({ reset: false })} class="link-options">
			<label>
				Expire after
				<select name="expires">
					{#each EXPIRY_CHOICES as c (c.label)}
						<option value={choiceValue(c.ms)} selected={c.ms === DEFAULT_EXPIRY_MS}>{c.label}</option>
					{/each}
				</select>
			</label>
			<label>
				Max uses
				<select name="maxUses">
					{#each MAX_USES_CHOICES as c (c.label)}
						<option value={choiceValue(c.uses)}>{c.label}</option>
					{/each}
				</select>
			</label>
			<button>Create invite link</button>
		</form>
		{#if (form?.action === 'createLink' || form?.action === 'revokeLink') && form.error}
			<p class="error">{form.error}</p>
		{/if}
		{#if data.inviteLinks.length}
			<ul class="link-list">
				{#each data.inviteLinks as link (link.id)}
					<li class:fresh={link.id === newLinkId}>
						<div class="row">
							<input readonly value={linkUrl(link.token)} aria-label="Invite link" onfocus={(e) => e.currentTarget.select()} />
							<CopyButton text={linkUrl(link.token)} />
							{#if link.canRevoke}
								<form method="POST" action="?/revokeLink" use:enhance={confirmSubmit('Revoke this invite link? It will stop working immediately.')}>
									<input type="hidden" name="linkId" value={link.id} />
									<button class="secondary small">Revoke</button>
								</form>
							{/if}
						</div>
						<p class="muted small">
							By {link.creator.displayName} ·
							{link.expiresAt === null ? 'never expires' : `expires ${formatTimeUntil(link.expiresAt)}`} ·
							{link.maxUses === null
								? `used ${link.uses} ${link.uses === 1 ? 'time' : 'times'}`
								: `${link.uses} of ${link.maxUses} uses`}
						</p>
					</li>
				{/each}
			</ul>
		{/if}
	</section>

	<section>
		<h2>Members ({data.members.length})</h2>
		<ul class="member-list">
			{#each data.members as m (m.id)}
				<li {@attach personContextMenu(m, data.user?.id, true)}>
					<Avatar user={m} size={28} />
					<MemberMenu member={m} selfId={data.user?.id} />
					<span class="muted">@{m.handle}</span>
					{#if m.role === 'owner'}<span class="badge">creator</span>{/if}
					{#if data.isOwner && m.role !== 'owner'}
						<form
							method="POST"
							action="?/removeMember"
							class="push-right"
							use:enhance={confirmSubmit(removeMemberMessage(m, data.group.name))}
						>
							<input type="hidden" name="memberId" value={m.id} />
							<button class="secondary small" aria-label="Remove {m.displayName} from the group">Remove</button>
						</form>
					{/if}
				</li>
			{/each}
		</ul>
		{#if form?.action === 'removeMember' && form.error}<p class="error">{form.error}</p>{/if}
	</section>

	{#if data.isOwner}
		<section class="danger">
			<h2>Delete group</h2>
			<p class="muted">Permanently deletes every channel and message in {data.group.name}.</p>
			<form method="POST" action="?/deleteGroup" use:enhance={confirmSubmit(`Delete ${data.group.name} for everyone? This can't be undone.`)}>
				<button class="destructive">Delete group</button>
			</form>
			{#if form?.action === 'deleteGroup' && form.error}<p class="error">{form.error}</p>{/if}
		</section>
	{:else}
		<section class="danger">
			<h2>Leave group</h2>
			<p class="muted">
				You'll stop seeing {data.group.name} and its channels. Invite links you made for it stop working. To come
				back, you'll need a new invite.
			</p>
			<form method="POST" action="?/leaveGroup" use:enhance={confirmSubmit(leaveGroupMessage(data.group.name))}>
				<button class="destructive">Leave group</button>
			</form>
			{#if form?.action === 'leaveGroup' && form.error}<p class="error">{form.error}</p>{/if}
		</section>
	{/if}
</main>
