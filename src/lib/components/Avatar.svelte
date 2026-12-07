<script lang="ts">
	import { avatarColor, avatarUrl, initials } from '#lib/avatars.ts';

	/**
	 * Someone's profile picture, or their initials on a colour of their own. Decorative: it always
	 * sits beside their name, so screen readers skip it.
	 */
	let { user, size = 32 }: { user: { id: number; displayName: string; avatar: string | null }; size?: number } = $props();
</script>

{#if user.avatar}
	<img class="avatar" src={avatarUrl(user.avatar)} alt="" width={size} height={size} loading="lazy" decoding="async" />
{:else}
	<span
		class="avatar avatar-initials"
		style:width="{size}px"
		style:height="{size}px"
		style:background={avatarColor(user.id)}
		style:font-size="{Math.round(size * 0.4)}px"
		aria-hidden="true">{initials(user.displayName)}</span
	>
{/if}
