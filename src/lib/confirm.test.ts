import { describe, expect, it, vi } from 'vitest';
import { confirmSubmit, leaveGroupMessage, removeMemberMessage } from './confirm';

describe('leaveGroupMessage', () => {
	it('names the group and says how to come back', () => {
		expect(leaveGroupMessage('Crew')).toBe("Leave Crew? You'll need a new invite to come back.");
	});
});

describe('removeMemberMessage', () => {
	it('names the person and the group, and says what removal does', () => {
		const message = removeMemberMessage({ displayName: 'Bob Baker', handle: 'bob' }, 'Crew');
		expect(message).toBe(
			"Remove Bob Baker (@bob) from Crew? They'll lose access to every channel, and invite links they made for this group will stop working."
		);
	});
});

const run = (ask: (m: string) => boolean) => {
	const cancel = vi.fn();
	// Only `cancel` is used by the callback.
	confirmSubmit('Delete it?', ask)({ cancel } as never);
	return cancel;
};

describe('confirmSubmit', () => {
	it('cancels the submission when the user declines', () => {
		expect(run(() => false)).toHaveBeenCalledOnce();
	});
	it('lets the submission through when the user confirms', () => {
		expect(run(() => true)).not.toHaveBeenCalled();
	});
	it('shows the given message', () => {
		const ask = vi.fn(() => true);
		run(ask);
		expect(ask).toHaveBeenCalledWith('Delete it?');
	});
	it('by default leaves what happens after the submit to SvelteKit', () => {
		expect(confirmSubmit('Sure?', () => true)({ cancel: vi.fn() } as never)).toBeUndefined();
	});
	it('with `stay`, reloads the current page instead of going to the action’s page', async () => {
		const after = confirmSubmit('Sure?', () => true, { stay: true })({ cancel: vi.fn() } as never) as (
			opts: { update: (o: object) => Promise<void> }
		) => Promise<void>;
		const update = vi.fn(async () => {});
		await after({ update });
		expect(update).toHaveBeenCalledWith({ navigate: false });
	});
	it('with `stay`, still cancels when the user declines', () => {
		const cancel = vi.fn();
		confirmSubmit('Sure?', () => false, { stay: true })({ cancel } as never);
		expect(cancel).toHaveBeenCalledOnce();
	});
	it("asks with the browser's own confirm dialog by default", () => {
		const confirm = vi.fn(() => false);
		vi.stubGlobal('window', { confirm });
		const cancel = vi.fn();
		confirmSubmit('Really?')({ cancel } as never);
		vi.unstubAllGlobals();
		expect(confirm).toHaveBeenCalledWith('Really?');
		expect(cancel).toHaveBeenCalledOnce();
	});
});
