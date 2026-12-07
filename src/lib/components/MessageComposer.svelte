<script lang="ts">
	import { enhance } from '$app/forms';
	import { checkSelectedFiles, formatBytes } from '#lib/files.ts';
	import { describeSendFailure } from '#lib/forms.ts';
	import { showError } from '#lib/toasts.svelte.ts';

	let {
		placeholder = 'Message',
		error,
		files = null,
		filesOffReason = null
	}: {
		placeholder?: string;
		/** A server error from a submission without JavaScript (with it, errors are popups). */
		error?: string;
		/** Allow attaching files, up to `maxBytes` each. null hides the attach button. */
		files?: { maxBytes: number } | null;
		/** When files aren't allowed here, why (shown on a disabled attach button). */
		filesOffReason?: string | null;
	} = $props();

	let formEl: HTMLFormElement;
	let fileInput = $state<HTMLInputElement>();
	let chosen = $state<{ name: string; size: number }[]>([]);
	let sending = $state(false);

	function onkeydown(e: KeyboardEvent) {
		if (e.key === 'Enter' && !e.shiftKey) {
			e.preventDefault();
			formEl.requestSubmit();
		}
	}

	/** Check chosen files right away, so nobody waits for an upload that will be refused. */
	function onFilesChosen() {
		const list = [...(fileInput?.files ?? [])].map((f) => ({ name: f.name, size: f.size }));
		const problem = files ? checkSelectedFiles(list, files.maxBytes) : null;
		if (problem) {
			showError(problem);
			clearFiles();
			return;
		}
		chosen = list;
	}

	function clearFiles() {
		if (fileInput) fileInput.value = '';
		chosen = [];
	}
</script>

<form
	method="POST"
	action="?/send"
	enctype="multipart/form-data"
	bind:this={formEl}
	class="composer"
	use:enhance={() => {
		sending = true;
		return async ({ result, update }) => {
			sending = false;
			const problem = describeSendFailure(result, files?.maxBytes);
			if (problem) {
				// Keep what they typed and attached, so they can fix it and send again.
				showError(problem);
				return;
			}
			await update(); // resets the form (including the file input) and refreshes messages
			chosen = [];
		};
	}}
>
	{#if files}
		<label class="attach" title="Attach files (up to {formatBytes(files.maxBytes)} each)">
			<svg viewBox="0 0 16 16" width="18" height="18" aria-hidden="true"
				><path
					d="M10.5 4.5 5.8 9.2a1.4 1.4 0 0 0 2 2l5-5a2.6 2.6 0 0 0-3.7-3.7l-5 5a3.8 3.8 0 0 0 5.4 5.4L14 8.4"
					fill="none"
					stroke="currentColor"
					stroke-width="1.4"
					stroke-linecap="round"
				/></svg
			>
			<span class="visually-hidden">Attach files</span>
			<input bind:this={fileInput} class="visually-hidden" type="file" name="files" multiple onchange={onFilesChosen} />
		</label>
	{:else if filesOffReason}
		<span class="attach disabled" title={filesOffReason} role="img" aria-label={filesOffReason}>
			<svg viewBox="0 0 16 16" width="18" height="18" aria-hidden="true"
				><path
					d="M10.5 4.5 5.8 9.2a1.4 1.4 0 0 0 2 2l5-5a2.6 2.6 0 0 0-3.7-3.7l-5 5a3.8 3.8 0 0 0 5.4 5.4L14 8.4M2 2l12 12"
					fill="none"
					stroke="currentColor"
					stroke-width="1.4"
					stroke-linecap="round"
				/></svg
			>
		</span>
	{/if}

	<div class="composer-main">
		{#if chosen.length}
			<div class="chosen-files">
				<ul>
					{#each chosen as f, i (i)}
						<li>{f.name} <span class="muted">{formatBytes(f.size)}</span></li>
					{/each}
				</ul>
				<button type="button" class="link" onclick={() => clearFiles()}>Remove</button>
			</div>
		{/if}
		<textarea name="body" rows="2" {placeholder} required={chosen.length === 0} maxlength="4000" {onkeydown}></textarea>
	</div>
	<button disabled={sending}>{sending ? 'Sending…' : 'Send'}</button>
</form>
{#if error}<p class="error composer-error" role="alert">{error}</p>{/if}
