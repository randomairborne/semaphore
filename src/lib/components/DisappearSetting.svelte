<!--
	The disappearing-messages setting in a chat header. Someone who may change it gets a menu that
	saves as soon as a choice is made (the page's `setDisappear` action); everyone else sees a small
	timer badge, and only while it's on.
-->
<script lang="ts">
	import { enhance } from '$app/forms';
	import { DISAPPEAR_AFTER_OPTIONS, disappearLabel } from '#lib/disappearing.ts';
	import TimerIcon from './TimerIcon.svelte';

	let {
		value,
		canEdit,
		where
	}: {
		/** Seconds new messages last; null = kept. */
		value: number | null;
		canEdit: boolean;
		/** Where it applies, for labels: "#general", "this conversation". */
		where: string;
	} = $props();

	const label = $derived(disappearLabel(value));
	const explain = $derived(
		value === null
			? `Messages in ${where} are kept.`
			: `New messages in ${where} disappear ${label} after they're sent.`
	);
</script>

{#if canEdit}
	<form
		method="POST"
		action="?/setDisappear"
		class="disappear-setting"
		class:on={value !== null}
		use:enhance={() =>
			async ({ update }) =>
				update({ reset: false })}
	>
		<label title="{explain} Changing it affects only messages sent afterwards.">
			<TimerIcon />
			<span class="label-long">Disappearing:</span>
			<select
				name="seconds"
				aria-label="Disappearing messages in {where}"
				onchange={(e) => e.currentTarget.form?.requestSubmit()}
			>
				<option value="off" selected={value === null}>Off</option>
				{#each DISAPPEAR_AFTER_OPTIONS as o (o.seconds)}
					<option value={o.seconds} selected={value === o.seconds}>{o.label}</option>
				{/each}
			</select>
		</label>
	</form>
{:else if value !== null}
	<span class="disappear-badge" title={explain} role="note" aria-label={explain}><TimerIcon /> {label}</span>
{/if}
