import { describe, expect, it, vi } from 'vitest';
import { confirmSubmit } from './confirm';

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
