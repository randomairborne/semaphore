import type { SubmitFunction } from '$app/forms';

/** `use:enhance` callback that asks for confirmation before a destructive submit. */
export function confirmSubmit(
	message: string,
	ask: (msg: string) => boolean = (msg) => window.confirm(msg)
): SubmitFunction {
	return ({ cancel }) => {
		if (!ask(message)) cancel();
	};
}
