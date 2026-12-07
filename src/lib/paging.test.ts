import { describe, expect, it } from 'vitest';
import { addPage, pageOutcome, type ReceivedPage } from './paging';

const from = (id: number) => ({ id, handle: `u${id}`, displayName: `User ${id}`, avatar: null });
const page = (id: number, at: number): ReceivedPage => ({ from: from(id), at });

describe('addPage', () => {
	it('puts the newest page first', () => {
		expect(addPage([page(1, 10)], page(2, 20))).toEqual([page(2, 20), page(1, 10)]);
	});
	it('replaces an earlier page from the same person (and moves it to the top)', () => {
		expect(addPage([page(2, 20), page(1, 10)], page(1, 30))).toEqual([page(1, 30), page(2, 20)]);
	});
});

describe('pageOutcome', () => {
	it('confirms a page that reached them', () => {
		expect(pageOutcome('Bob', 200, { delivered: 2 })).toEqual({
			kind: 'info',
			message: "Paged Bob. They'll see an alert to come and find you."
		});
	});
	it("says when they don't have Semaphore open", () => {
		expect(pageOutcome('Bob', 200, { delivered: 0 })).toMatchObject({ kind: 'info', message: expect.stringContaining("doesn't have Semaphore open") });
	});
	it("passes on the server's explanation as an error", () => {
		expect(pageOutcome('Bob', 429, { error: 'You paged Bob a moment ago. Try again in 12s.' })).toEqual({
			kind: 'error',
			message: 'You paged Bob a moment ago. Try again in 12s.'
		});
	});
	it('falls back to a general error (offline, or an unexpected reply)', () => {
		expect(pageOutcome('Bob', 0, null)).toEqual({ kind: 'error', message: "Couldn't page Bob. Please try again." });
		expect(pageOutcome('Bob', 200, {})).toMatchObject({ kind: 'error' });
	});
});
