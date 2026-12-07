import type { Attachment } from 'svelte/attachments';

/** How close to the bottom (px) still counts as "reading the latest messages". */
export const NEAR_BOTTOM_PX = 80;

export function isNearBottom(
	el: { scrollHeight: number; scrollTop: number; clientHeight: number },
	threshold = NEAR_BOTTOM_PX
): boolean {
	return el.scrollHeight - el.scrollTop - el.clientHeight <= threshold;
}

/**
 * For a scrolling message list: start at the newest message, and follow new ones as they
 * arrive, unless the reader has scrolled up to read older ones. Pass the conversation's id, so
 * switching conversations starts at the bottom again: `{@attach stickToBottom(channel.id)}`.
 */
export function stickToBottom(conversation?: unknown): Attachment<HTMLElement> {
	void conversation; // only here so a new conversation re-runs the attachment
	return (el) => {
		let pinned = true;
		const follow = () => {
			if (pinned) el.scrollTop = el.scrollHeight;
		};
		const onScroll = () => (pinned = isNearBottom(el));
		follow();
		el.addEventListener('scroll', onScroll, { passive: true });
		// Images load after they're added and make the list taller; `load` doesn't bubble, so capture.
		el.addEventListener('load', follow, true);
		const observer = new MutationObserver(follow);
		observer.observe(el, { childList: true, subtree: true });
		return () => {
			el.removeEventListener('scroll', onScroll);
			el.removeEventListener('load', follow, true);
			observer.disconnect();
		};
	};
}
