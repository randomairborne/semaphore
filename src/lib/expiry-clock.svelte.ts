/**
 * A clock for hiding disappearing messages the moment they expire. It doesn't tick every second:
 * it wakes up only when the next of the given messages is due, and again for the one after (see
 * `wakeAtNextExpiry`). Call it while a component initialises (it sets up an effect).
 */
import { isExpired, wakeAtNextExpiry } from './disappearing';

type Expiring = { expiresAt: number | null };

export function expiryClock(messages: () => Iterable<Expiring>): {
	readonly now: number;
	visible: <T extends Expiring>(list: T[]) => T[];
} {
	let now = $state(Date.now());
	$effect(() => wakeAtNextExpiry(messages(), now, (t) => (now = t)));
	return {
		get now() {
			return now;
		},
		visible: (list) => list.filter((m) => !isExpired(m, now))
	};
}
