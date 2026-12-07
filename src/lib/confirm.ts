import type { SubmitFunction } from '$app/forms';

/** The confirmation shown before the group creator removes someone (same wording everywhere). */
export function removeMemberMessage(member: { displayName: string; handle: string }, groupName: string): string {
	return `Remove ${member.displayName} (@${member.handle}) from ${groupName}? They'll lose access to every channel, and invite links they made for this group will stop working.`;
}

/** The confirmation shown before leaving a group (from its page or its tab's menu). */
export function leaveGroupMessage(groupName: string): string {
	return `Leave ${groupName}? You'll need a new invite to come back.`;
}

/**
 * `use:enhance` callback that asks for confirmation before a destructive submit.
 * `stay`: for a form that posts to another page's action (e.g. removing a member from a channel's
 * member list), stay on this page afterwards and just reload its data, instead of SvelteKit's
 * default of going to that other page.
 */
export function confirmSubmit(
	message: string,
	ask: (msg: string) => boolean = (msg) => window.confirm(msg),
	options: { stay?: boolean } = {}
): SubmitFunction {
	return ({ cancel }) => {
		if (!ask(message)) return cancel();
		if (options.stay) return ({ update }) => update({ navigate: false });
	};
}
