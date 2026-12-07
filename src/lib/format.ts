export function formatTime(ms: number, now = Date.now()): string {
	const d = new Date(ms);
	const sameDay = new Date(now).toDateString() === d.toDateString();
	return sameDay
		? d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
		: d.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}
