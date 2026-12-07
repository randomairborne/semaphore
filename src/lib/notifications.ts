import { avatarUrl } from './avatars';
import type { DirectMessage } from './server/chat';
import type { MentionNotice } from './server/mentions';
import type { PublicUser } from './server/types';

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

/** What a direct message notification needs from the realtime `direct-message` event. */
export interface IncomingDirectMessage {
	senderId: number;
	sender: PublicUser;
	message: Pick<DirectMessage, 'id' | 'body' | 'invite' | 'attachments'>;
}

export const DM_PREVIEW_LENGTH = 140;

/** One line for a DM: its text (shortened), the invite, or what it carried if it had no text. */
export function directMessagePreview(message: IncomingDirectMessage['message']): string {
	if (message.invite) return `Invited you to join ${message.invite.groupName}`;
	const text = message.body.replace(/\s+/g, ' ').trim();
	if (text) return text.length > DM_PREVIEW_LENGTH ? `${text.slice(0, DM_PREVIEW_LENGTH - 1)}…` : text;
	const files = message.attachments.length;
	return files === 1 ? 'Sent a file' : `Sent ${files} files`;
}

/** Title, body, icon, link and dedupe tag for a direct message notification. */
export function directMessageNotification(dm: IncomingDirectMessage) {
	return {
		title: dm.sender.displayName,
		body: directMessagePreview(dm.message),
		icon: dm.sender.avatar ? avatarUrl(dm.sender.avatar) : '/favicon.svg',
		url: `/dm/${dm.senderId}`,
		// Same tag across tabs, so the browser shows one notification, not one per open tab.
		tag: `semaphore-dm-${dm.message.id}`
	};
}

/**
 * Notify about a DM unless it's your own (echoed to your other tabs) or you're already looking at
 * that conversation.
 */
export function shouldNotifyDirectMessage(
	dm: IncomingDirectMessage,
	selfId: number,
	view: { visible: boolean; pathname: string }
): boolean {
	if (dm.senderId === selfId) return false;
	return !(view.visible && view.pathname === directMessageNotification(dm).url);
}
