import { error, redirect } from '@sveltejs/kit';
import { findDmRecipient } from '#lib/server/chat.ts';
import { ChatError } from '#lib/server/types.ts';
import { getDb } from '#lib/server/instance.ts';
import type { PageServerLoad } from './$types';

/** `/dm` shows a placeholder; `/dm?handle=...` resolves the handle and opens that thread. */
export const load: PageServerLoad = ({ url, locals }) => {
	const handle = url.searchParams.get('handle');
	if (handle === null) return {};
	let userId: number;
	try {
		userId = findDmRecipient(getDb(), locals.user!.id, handle).id;
	} catch (err) {
		if (err instanceof ChatError) error(err.status, err.message);
		throw err;
	}
	redirect(303, `/dm/${userId}`);
};
