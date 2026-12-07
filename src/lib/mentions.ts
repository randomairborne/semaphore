/**
 * @mention parsing, shared by the server (who to notify) and the UI (highlighting).
 * A mention is "@" + a handle that stands on its own: not preceded by a word character,
 * "@" or "." (so emails like bob@example.com don't count) and not followed by more handle
 * characters (so @aaaaaaaaaaaaaaaaaaaaaaaaa, too long to be a handle, doesn't match a prefix).
 */
const MENTION_RE = /(?<![A-Za-z0-9_@.])@([A-Za-z0-9_]{3,20})(?![A-Za-z0-9_])/g;

/** Unique, lowercased handles mentioned in `body`, in order of first appearance. */
export function extractMentions(body: string): string[] {
	const seen = new Set<string>();
	for (const match of body.matchAll(MENTION_RE)) seen.add(match[1].toLowerCase());
	return [...seen];
}

export type Segment = { type: 'text'; text: string } | { type: 'mention'; text: string; handle: string };

/** Split a message into plain text and mentions, for rendering without {@html}. */
export function splitMentions(body: string): Segment[] {
	const segments: Segment[] = [];
	let last = 0;
	for (const match of body.matchAll(MENTION_RE)) {
		const start = match.index!;
		if (start > last) segments.push({ type: 'text', text: body.slice(last, start) });
		segments.push({ type: 'mention', text: match[0], handle: match[1].toLowerCase() });
		last = start + match[0].length;
	}
	if (last < body.length) segments.push({ type: 'text', text: body.slice(last) });
	return segments;
}
