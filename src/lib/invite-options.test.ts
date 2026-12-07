import { describe, expect, it } from 'vitest';
import { DEFAULT_EXPIRY_MS, EXPIRY_CHOICES, MAX_USES_CHOICES, choiceValue } from './invite-options';
import { parseInviteLinkOptions } from './server/invite-links';

describe('invite option choices', () => {
	it('offers the default expiry and a "never" choice', () => {
		expect(EXPIRY_CHOICES.some((c) => c.ms === DEFAULT_EXPIRY_MS)).toBe(true);
		expect(EXPIRY_CHOICES.some((c) => c.ms === null)).toBe(true);
		expect(MAX_USES_CHOICES[0].uses).toBeNull();
	});
	it('every offered choice round-trips through the server parser', () => {
		for (const e of EXPIRY_CHOICES) {
			for (const u of MAX_USES_CHOICES) {
				expect(parseInviteLinkOptions(choiceValue(e.ms), choiceValue(u.uses))).toEqual({
					expiresInMs: e.ms,
					maxUses: u.uses
				});
			}
		}
	});
	it('encodes null as an empty string', () => {
		expect(choiceValue(null)).toBe('');
		expect(choiceValue(5)).toBe('5');
	});
});
