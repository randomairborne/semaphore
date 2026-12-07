import { describe, expect, it } from 'vitest';
import type { ActionResult } from '$app/forms';
import { describeSendFailure, resultError } from './forms';

const location = '/';
const MB = 1024 * 1024;

describe('describeSendFailure', () => {
	it('returns null when sending worked', () => {
		expect(describeSendFailure({ type: 'success', status: 204, location })).toBeNull();
		expect(describeSendFailure({ type: 'redirect', status: 303, location: '/' })).toBeNull();
	});
	it("passes on Semaphore's own explanation", () => {
		expect(
			describeSendFailure({ type: 'failure', status: 403, location, data: { error: 'File uploads are turned off in #general.' } })
		).toBe('File uploads are turned off in #general.');
	});
	it('explains a request cut off for its size in terms of the file limit', () => {
		const cutOff = { type: 'error', status: 413, error: { status: 413, message: 'Payload Too Large' } } as const;
		expect(describeSendFailure(cutOff, 10 * MB)).toBe('That upload is too large. Files can be at most 10 MB.');
		// A proxy's 413 without a status, recognised by its message:
		expect(describeSendFailure({ type: 'error', error: { status: 500, message: 'Request Entity Too Large' } }, 10 * MB)).toMatch(
			/^That upload is too large/
		);
		expect(describeSendFailure(cutOff)).toBe('That upload is too large.');
	});
	it('explains a lost connection', () => {
		for (const message of ['Failed to fetch', 'NetworkError when attempting to fetch resource.', 'Load failed']) {
			expect(describeSendFailure({ type: 'error', error: { status: 500, message } })).toBe(
				"Couldn't reach Semaphore. Check your connection and try again."
			);
		}
	});
	it('falls back to a plain "try again"', () => {
		expect(describeSendFailure({ type: 'error', error: { status: 500, message: 'Internal Error' } })).toBe(
			"Your message couldn't be sent. Please try again."
		);
		expect(describeSendFailure({ type: 'failure', status: 400, location })).toBe(
			"Your message couldn't be sent. Please try again."
		);
	});
});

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
