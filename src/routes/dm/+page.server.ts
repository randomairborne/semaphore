import { error, redirect } from '@sveltejs/kit';
import { findPublicUserByHandle, normalizeHandle } from '#lib/server/auth.ts';
import { getDb } from '#lib/server/instance.ts';
import type { PageServerLoad } from './$types';

/** `/dm` shows a placeholder; `/dm?handle=...` resolves the handle and opens that thread. */
export const load: PageServerLoad = ({ url, locals }) => {
	const handle = url.searchParams.get('handle');
	if (handle === null) return {};
	const user = findPublicUserByHandle(getDb(), handle);
	if (!user) error(404, `No user called @${normalizeHandle(handle)}.`);
	if (user.id === locals.user!.id) error(400, "You can't message yourself.");
	redirect(303, `/dm/${user.id}`);
};
