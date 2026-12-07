export function formatTime(ms: number, now = Date.now()): string {
	const d = new Date(ms);
	const sameDay = new Date(now).toDateString() === d.toDateString();
	return sameDay
		? d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
		: d.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

/** "in 6 days", "in 3 hours", "in 12 minutes", "in under a minute", or "expired". */
export function formatTimeUntil(ms: number, now = Date.now()): string {
	const diff = ms - now;
	if (diff <= 0) return 'expired';
	const units: [number, string][] = [
		[24 * 60 * 60 * 1000, 'day'],
		[60 * 60 * 1000, 'hour'],
		[60 * 1000, 'minute']
	];
	for (const [size, name] of units) {
		if (diff < size) continue;
		// Round to the nearest unit so a just-created 7-day link reads "in 7 days", not "6".
		const n = Math.round(diff / size);
		return `in ${n} ${name}${n === 1 ? '' : 's'}`;
	}
	return 'in under a minute';
}
