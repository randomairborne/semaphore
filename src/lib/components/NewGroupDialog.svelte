<script lang="ts">
	import { enhance } from '$app/forms';
	import { resultError } from '#lib/forms.ts';

	/** Open it from anywhere with `<button commandfor={id} command="show-modal">`. */
	let { id = 'new-group-dialog' }: { id?: string } = $props();

	let dialog: HTMLDialogElement;
	let formEl: HTMLFormElement;
	let error = $state<string | null>(null);
	let pending = $state(false);

	function onclose() {
		error = null;
		formEl.reset();
	}
</script>

<dialog bind:this={dialog} {id} class="dialog" aria-labelledby="{id}-title" closedby="any" {onclose}>
	<form
		method="POST"
		action="/?/createGroup"
		bind:this={formEl}
		use:enhance={() => {
			pending = true;
			error = null;
			return async ({ result, update }) => {
				pending = false;
				error = resultError(result);
				if (error) return;
				dialog.close();
				await update(); // follows the redirect to the new group
			};
		}}
	>
		<h2 id="{id}-title">Create a group</h2>
		<label>
			Name
			<input name="name" required maxlength="50" placeholder="e.g. Book Club" aria-invalid={error ? 'true' : undefined} aria-describedby={error ? `${id}-error` : undefined} />
		</label>
		{#if error}<p id="{id}-error" class="error" role="alert">{error}</p>{/if}
		<div class="dialog-actions">
			<button type="button" class="secondary" commandfor={id} command="close">Cancel</button>
			<button disabled={pending}>{pending ? 'Creating…' : 'Create'}</button>
		</div>
	</form>
</dialog>
