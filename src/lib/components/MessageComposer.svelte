<script lang="ts">
	import { enhance } from '$app/forms';
	import { checkSelectedFiles, formatBytes } from '#lib/files.ts';
	import { dragHasFiles, filesToAttachFromPaste, pastedFileName } from '#lib/file-drop.ts';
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
	let textarea: HTMLTextAreaElement;
	let fileInput = $state<HTMLInputElement>();
	/** Files attached so far (picked, pasted or dropped). The file input mirrors this, since it's what the form submits. */
	let attached: File[] = [];
	let chosen = $state<{ name: string; size: number }[]>([]);
	let sending = $state(false);

	function onkeydown(e: KeyboardEvent) {
		if (e.key === 'Enter' && !e.shiftKey) {
			e.preventDefault();
			formEl.requestSubmit();
		}
	}

	/**
	 * Attach more files. Checked right away (count and size, together with those already attached),
	 * so nobody waits for an upload that will be refused; if they don't fit, what was attached stays.
	 */
	function addFiles(added: File[]) {
		if (added.length === 0) return;
		if (!files || !fileInput) {
			showError(filesOffReason ? `${filesOffReason}.` : "Files can't be attached here.");
			return;
		}
		const next = [...attached, ...added];
		const problem = checkSelectedFiles(next, files.maxBytes);
		if (problem) {
			showError(problem);
			syncInput(); // undo whatever the file picker put in the input
			return;
		}
		attached = next;
		syncInput();
	}

	/** Put `attached` into the file input (the form sends the input's files). */
	function syncInput() {
		if (!fileInput) return;
		const transfer = new DataTransfer();
		for (const file of attached) transfer.items.add(file);
		fileInput.files = transfer.files;
		chosen = attached.map((f) => ({ name: f.name, size: f.size }));
	}

	/** Picking with the paperclip adds to what's attached (the input itself would replace it). */
	function onFilesChosen() {
		addFiles([...(fileInput?.files ?? [])].filter((f) => !attached.includes(f)));
	}

	function clearFiles() {
		attached = [];
		if (fileInput) fileInput.value = '';
		chosen = [];
	}

	/** Pasting an image (e.g. a screenshot) attaches it; pasting text is left alone. */
	function onpaste(e: ClipboardEvent) {
		const data = e.clipboardData;
		if (!data) return;
		const pasted = filesToAttachFromPaste([...data.files], data.getData('text/plain'));
		if (pasted.length === 0) return;
		e.preventDefault();
		const now = new Date();
		addFiles(pasted.map((f) => new File([f], pastedFileName(f.name, now), { type: f.type, lastModified: f.lastModified })));
	}

	// Dropping files anywhere on the page attaches them here. Only drags that carry files count,
	// so dragging text, links or group tabs is unaffected. The counter copes with dragenter/leave
	// firing for every element crossed.
	let dragDepth = 0;
	let dragging = $state(false);
	const carriesFiles = (e: DragEvent) => dragHasFiles(e.dataTransfer ? [...e.dataTransfer.types] : null);

	function ondragenter(e: DragEvent) {
		if (!carriesFiles(e)) return;
		e.preventDefault();
		dragDepth++;
		dragging = true;
	}
	function ondragover(e: DragEvent) {
		if (!carriesFiles(e)) return;
		e.preventDefault(); // allow the drop, instead of the browser opening the file
		if (e.dataTransfer) e.dataTransfer.dropEffect = files ? 'copy' : 'none';
	}
	function ondragleave(e: DragEvent) {
		if (!carriesFiles(e)) return;
		dragDepth = Math.max(0, dragDepth - 1);
		if (dragDepth === 0) dragging = false;
	}
	function ondrop(e: DragEvent) {
		if (!carriesFiles(e)) return;
		e.preventDefault();
		dragDepth = 0;
		dragging = false;
		addFiles([...(e.dataTransfer?.files ?? [])]);
		textarea.focus();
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
			clearFiles();
		};
	}}
>
	{#if files}
		<label class="attach" title="Attach files (up to {formatBytes(files.maxBytes)} each)">
			<svg viewBox="0 0 16 16" width="22" height="22" aria-hidden="true"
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
			<svg viewBox="0 0 16 16" width="22" height="22" aria-hidden="true"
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
		<textarea name="body" rows="2" {placeholder} required={chosen.length === 0} maxlength="4000" bind:this={textarea} {onkeydown} {onpaste}></textarea>
	</div>
	<button disabled={sending}>{sending ? 'Sending…' : 'Send'}</button>
</form>
{#if error}<p class="error composer-error" role="alert">{error}</p>{/if}

<svelte:window {ondragenter} {ondragover} {ondragleave} {ondrop} />
{#if dragging}
	<!-- Shown while files are dragged over the page; the drop itself is handled on the window. -->
	<div class="drop-overlay" class:refused={!files} aria-hidden="true">
		<p>{files ? 'Drop to attach' : (filesOffReason ?? "Files can't be attached here")}</p>
	</div>
{/if}
