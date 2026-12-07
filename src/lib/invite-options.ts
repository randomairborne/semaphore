/** Choices offered when creating an invite link (shared by the form and the server). */
const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

export const EXPIRY_CHOICES: ReadonlyArray<{ label: string; ms: number | null }> = [
	{ label: '30 minutes', ms: 30 * MIN },
	{ label: '1 hour', ms: HOUR },
	{ label: '6 hours', ms: 6 * HOUR },
	{ label: '12 hours', ms: 12 * HOUR },
	{ label: '1 day', ms: DAY },
	{ label: '7 days', ms: 7 * DAY },
	{ label: '30 days', ms: 30 * DAY },
	{ label: 'Never', ms: null }
];
export const DEFAULT_EXPIRY_MS = 7 * DAY;

export const MAX_USES_CHOICES: ReadonlyArray<{ label: string; uses: number | null }> = [
	{ label: 'No limit', uses: null },
	{ label: '1 use', uses: 1 },
	{ label: '5 uses', uses: 5 },
	{ label: '10 uses', uses: 10 },
	{ label: '25 uses', uses: 25 },
	{ label: '50 uses', uses: 50 },
	{ label: '100 uses', uses: 100 }
];

/** Form value for a choice: '' encodes "never"/"no limit". */
export const choiceValue = (n: number | null) => (n === null ? '' : String(n));
