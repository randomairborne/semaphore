/**
 * Disappearing messages, shared by server and browser: the lengths of time a channel or DM
 * conversation can keep its messages for, and the small sums the browser does to hide a message
 * the moment it expires. (The setting and the deletion are server/disappearing.ts.)
 */

const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** The choices offered, in seconds, shortest first. "Off" (keep forever) is null. */
export const DISAPPEAR_AFTER_OPTIONS: readonly { seconds: number; label: string }[] = [
	{ seconds: 5 * MINUTE, label: '5 minutes' },
	{ seconds: HOUR, label: '1 hour' },
	{ seconds: 8 * HOUR, label: '8 hours' },
	{ seconds: DAY, label: '1 day' },
	{ seconds: 7 * DAY, label: '1 week' },
	{ seconds: 28 * DAY, label: '4 weeks' }
];

/** The label for a setting: "1 day", or "Off" for null. */
export function disappearLabel(seconds: number | null): string {
	if (seconds === null) return 'Off';
	return DISAPPEAR_AFTER_OPTIONS.find((o) => o.seconds === seconds)?.label ?? formatDuration(seconds * 1000);
}

/**
 * Read the setting from a form field: '' or 'off' is null (keep forever); otherwise it must be one
 * of the offered choices, so nobody can set, say, one second. Undefined means it wasn't valid.
 */
export function parseDisappearAfter(value: string | null | undefined): number | null | undefined {
	const v = (value ?? '').trim();
	if (v === '' || v === 'off') return null;
	if (!/^\d+$/.test(v)) return undefined;
	const seconds = Number(v);
	return DISAPPEAR_AFTER_OPTIONS.some((o) => o.seconds === seconds) ? seconds : undefined;
}

/** When a message sent at `sentAt` (ms) disappears, or null if it doesn't. */
export function expiryFor(sentAt: number, seconds: number | null): number | null {
	return seconds === null ? null : sentAt + seconds * 1000;
}

/** Whether a message has disappeared by `now`. */
export function isExpired(message: { expiresAt: number | null }, now: number): boolean {
	return message.expiresAt !== null && message.expiresAt <= now;
}

/** The soonest time after `now` at which one of these messages disappears, or null if none will. */
export function nextExpiry(messages: Iterable<{ expiresAt: number | null }>, now: number): number | null {
	let next: number | null = null;
	for (const m of messages) {
		if (m.expiresAt !== null && m.expiresAt > now && (next === null || m.expiresAt < next)) next = m.expiresAt;
	}
	return next;
}

/** A rough length of time: "45 seconds", "3 minutes", "5 hours", "2 days". Rounds up. */
export function formatDuration(ms: number): string {
	const s = Math.max(1, Math.ceil(ms / 1000));
	const unit = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
	if (s < MINUTE) return unit(s, 'second');
	if (s < HOUR) return unit(Math.ceil(s / MINUTE), 'minute');
	if (s < DAY) return unit(Math.ceil(s / HOUR), 'hour');
	return unit(Math.ceil(s / DAY), 'day');
}

/** Browsers clamp longer timeouts (above about 24.8 days) to zero, so wake up at least this often. */
export const MAX_TIMER_MS = 2 ** 31 - 1;

/**
 * Call `wake` when the next of these messages disappears (or after MAX_TIMER_MS, whichever is
 * sooner), with the time it woke at. Sets no timer if none will disappear. Returns a cancel function.
 */
export function wakeAtNextExpiry(
	messages: Iterable<{ expiresAt: number | null }>,
	now: number,
	wake: (now: number) => void
): () => void {
	const next = nextExpiry(messages, now);
	if (next === null) return () => {};
	const timer = setTimeout(() => wake(Date.now()), Math.min(Math.max(0, next - Date.now()), MAX_TIMER_MS));
	return () => clearTimeout(timer);
}
