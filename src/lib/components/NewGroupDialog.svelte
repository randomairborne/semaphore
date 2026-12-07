<script lang="ts">
	import { enhance } from '$app/forms';
	import type { SubmitFunction } from '$app/forms';
	import { resultError } from '#lib/forms.ts';

	/**
	 * Create a group, or join one by pasting an invite link.
	 * Open it from anywhere with `<button commandfor={id} command="show-modal">`.
	 */
	let { id = 'new-group-dialog' }: { id?: string } = $props();

	let dialog: HTMLDialogElement;
	let createForm: HTMLFormElement;
	let joinForm: HTMLFormElement;
	let createError = $state<string | null>(null);
	let joinError = $state<string | null>(null);
	let pending = $state<'create' | 'join' | null>(null);

	function onclose() {
		createError = joinError = null;
		createForm.reset();
		joinForm.reset();
	}

	/** Submit handler for either form: show its error in place, or close and follow the redirect. */
	const submit =
		(which: 'create' | 'join'): SubmitFunction =>
		() => {
			pending = which;
			if (which === 'create') createError = null;
			else joinError = null;
			return async ({ result, update }) => {
				pending = null;
				const error = resultError(result);
				if (which === 'create') createError = error;
				else joinError = error;
				if (error) return;
				dialog.close();
				await update(); // follows the redirect: to the new group, or to the invite (which joins it)
			};
		};
</script>

<dialog bind:this={dialog} {id} class="dialog" aria-labelledby="{id}-title" closedby="any" {onclose}>
	<form method="POST" action="/?/createGroup" bind:this={createForm} use:enhance={submit('create')}>
		<h2 id="{id}-title">Create a group</h2>
		<label>
			Name
			<input
				name="name"
				required
				maxlength="50"
				placeholder="e.g. Book Club"
				aria-invalid={createError ? 'true' : undefined}
				aria-describedby={createError ? `${id}-error` : undefined}
			/>
		</label>
		{#if createError}<p id="{id}-error" class="error" role="alert">{createError}</p>{/if}
		<div class="dialog-actions">
			<button type="button" class="secondary" commandfor={id} command="close">Cancel</button>
			<button disabled={pending !== null}>{pending === 'create' ? 'Creating…' : 'Create'}</button>
		</div>
	</form>

	<form method="POST" action="/?/openInvite" bind:this={joinForm} use:enhance={submit('join')} class="dialog-join">
		<h2 id="{id}-join-title">Or join one with an invite link</h2>
		<label>
			Invite link
			<input
				name="link"
				required
				autocomplete="off"
				spellcheck="false"
				placeholder="Paste a link someone shared"
				aria-invalid={joinError ? 'true' : undefined}
				aria-describedby={joinError ? `${id}-join-error` : undefined}
			/>
		</label>
		{#if joinError}<p id="{id}-join-error" class="error" role="alert">{joinError}</p>{/if}
		<div class="dialog-actions">
			<button disabled={pending !== null}>{pending === 'join' ? 'Joining…' : 'Join'}</button>
		</div>
	</form>
</dialog>
