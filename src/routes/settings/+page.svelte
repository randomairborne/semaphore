<script lang="ts">
	import { HANDLE_INPUT_PATTERN } from '#lib/handle.ts';
	import { enhance } from '$app/forms';
	import {
		notificationPermission,
		requestNotificationPermission
	} from '#lib/notification-permission.svelte.ts';
	import type { SubmitFunction } from '$app/forms';
	import Avatar from '#lib/components/Avatar.svelte';
	import { shrinkAvatar } from '#lib/avatar-resize.ts';
	import { confirmSubmit } from '#lib/confirm.ts';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
	const user = $derived(data.user!);
	const formError = (action: string) => (form && 'action' in form && form.action === action && 'error' in form ? form.error : null);

	let uploading = $state(false);
	/** Crop and shrink the chosen picture in the browser before it's uploaded. */
	const submitAvatar: SubmitFunction = async ({ formData, cancel }) => {
		const file = formData.get('avatar');
		if (!(file instanceof File) || file.size === 0) return cancel();
		formData.set('avatar', await shrinkAvatar(file));
		uploading = true;
		return async ({ update }) => {
			uploading = false;
			await update();
		};
	};
</script>

<svelte:head><title>Settings · Semaphore</title></svelte:head>

<main class="padded">
	<h1>Your profile</h1>

	<section class="avatar-settings" aria-labelledby="avatar-heading">
		<Avatar {user} size={88} />
		<div class="avatar-controls">
			<h2 id="avatar-heading">Profile picture</h2>
			{#if data.avatars.enabled}
				<div class="row">
					<form method="POST" action="?/avatar" enctype="multipart/form-data" use:enhance={submitAvatar}>
						<!-- Choosing a picture uploads it straight away; the button covers browsers without JavaScript. -->
						<label class="button-like">
							{uploading ? 'Uploading…' : user.avatar ? 'Change picture' : 'Upload a picture'}
							<input
								class="visually-hidden"
								type="file"
								name="avatar"
								accept="image/png,image/jpeg,image/gif,image/webp,image/avif"
								onchange={(e) => e.currentTarget.form?.requestSubmit()}
							/>
						</label>
						<noscript><button>Upload</button></noscript>
					</form>
					{#if user.avatar}
						<form method="POST" action="?/removeAvatar" use:enhance>
							<button class="secondary">Remove</button>
						</form>
					{/if}
				</div>
				<small class="muted">PNG, JPEG, GIF, WebP or AVIF. It's cropped to a square. Everyone you chat with sees it.</small>
				{#if formError('avatar')}<p class="error" role="alert">{formError('avatar')}</p>{/if}
			{:else}
				<p class="muted">Profile pictures are turned off on this server, so people see your initials.</p>
			{/if}
		</div>
	</section>

	<form method="POST" action="?/profile" use:enhance={() => ({ update }) => update({ reset: false })} class="stack">
		<label>
			Handle
			<input
				name="handle"
				required
				minlength="3"
				maxlength="21"
				pattern={HANDLE_INPUT_PATTERN}
				value={form && 'handle' in form ? form.handle : user.handle}
			/>
			<small class="muted">How people invite and message you. Letters, numbers and _.</small>
		</label>
		<label>
			Display name
			<input name="displayName" required maxlength="40" value={form && 'displayName' in form ? form.displayName : user.displayName} />
		</label>
		<div class="row">
			<button>Save</button>
			{#if formError('profile')}<span class="error">{formError('profile')}</span>{/if}
			{#if form && 'saved' in form}<span class="success">Saved.</span>{/if}
		</div>
	</form>

	<h2>Notifications</h2>
	{#if notificationPermission.value === 'granted'}
		<p>On. You'll get a browser notification when someone @mentions you or sends you a direct message.</p>
	{:else if notificationPermission.value === 'default'}
		<p class="muted">Get a browser notification when someone @mentions you in a channel or sends you a direct message.</p>
		<button onclick={requestNotificationPermission}>Enable notifications</button>
	{:else if notificationPermission.value === 'denied'}
		<p class="muted">
			Notifications are blocked for this site. To turn them on, allow notifications in your browser's site
			settings, then reload.
		</p>
	{:else}
		<p class="muted">This browser doesn't support notifications here. They need a secure (https) connection.</p>
	{/if}

	<h2>Email</h2>
	<p>{user.email}</p>
	<p class="muted">Used only to log in. It's never shown to anyone else.</p>

	<h2>Your data</h2>
	<p class="muted">
		Download everything Semaphore holds about you as a JSON file: your account, groups, messages, direct
		messages, invites and mentions. Files you attached are listed with links.
	</p>
	<a class="button" href="/settings/export" download>Download my data</a>

	<section class="danger" aria-labelledby="delete-account-heading">
		<h2 id="delete-account-heading">Delete account</h2>
		<p class="muted">
			Your email, handle, name, password and profile picture are erased, and you leave every group. Messages
			you've sent stay, shown as "Deleted user". Groups you created carry on without an owner. This can't be
			undone.
		</p>
		<form
			method="POST"
			action="?/deleteAccount"
			class="row"
			use:enhance={confirmSubmit(
				'Delete your account for good? You’ll be logged out, your profile is erased, and your messages will show as “Deleted user”.'
			)}
		>
			<input
				type="password"
				name="password"
				required
				autocomplete="current-password"
				placeholder="Your password"
				aria-label="Your password, to confirm"
			/>
			<button class="destructive">Delete my account</button>
		</form>
		{#if formError('deleteAccount')}<p class="error" role="alert">{formError('deleteAccount')}</p>{/if}
	</section>
</main>
