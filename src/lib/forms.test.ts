import { describe, expect, it } from 'vitest';
import type { ActionResult } from '$app/forms';
import { resultError } from './forms';

const location = '/';

describe('resultError', () => {
	it('returns null for success and redirect results', () => {
		expect(resultError({ type: 'success', status: 200, location })).toBeNull();
		expect(resultError({ type: 'redirect', status: 303, location: '/groups/1' })).toBeNull();
	});
	it("returns a failure's error message", () => {
		expect(resultError({ type: 'failure', status: 400, location, data: { error: 'Name required.' } })).toBe(
			'Name required.'
		);
	});
	it('falls back to a generic message for failures without one', () => {
		expect(resultError({ type: 'failure', status: 400, location })).toBe('Something went wrong.');
		expect(resultError({ type: 'failure', status: 400, location, data: { error: 42 } })).toBe(
			'Something went wrong.'
		);
	});
	it('uses the message of an unexpected error', () => {
		expect(resultError({ type: 'error', error: { status: 500, message: 'Boom' } })).toBe('Boom');
		// Defensive: a malformed error payload still yields a usable message.
		expect(resultError({ type: 'error', error: undefined } as unknown as ActionResult)).toBe(
			'Something went wrong.'
		);
	});
});
