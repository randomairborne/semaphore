import { avatarUrl } from './avatars';
import type { MentionNotice } from './server/mentions';

export type { MentionNotice };

/** Title, body, icon, link and dedupe tag for a mention notification. */
export function mentionNotification(n: MentionNotice) {
	return {
		title: `${n.author.displayName} mentioned you in #${n.channelName}`,
		body: `${n.groupName}: ${n.preview}`,
		// The mentioner's picture if they have one, else Semaphore's logo.
		icon: n.author.avatar ? avatarUrl(n.author.avatar) : '/favicon.svg',
		url: `/groups/${n.groupId}/channels/${n.channelId}`,
		// Same tag across tabs, so the browser shows one notification, not one per open tab.
		tag: `semaphore-mention-${n.id}`
	};
}

/** Skip the notification if the user is already looking at that channel. */
export function shouldNotify(n: MentionNotice, view: { visible: boolean; pathname: string }): boolean {
	return !(view.visible && view.pathname === mentionNotification(n).url);
}
