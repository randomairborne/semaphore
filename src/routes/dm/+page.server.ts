import { error, redirect } from '@sveltejs/kit';
import { findUserByEmail } from '#lib/server/auth.ts';
import { getDb } from '#lib/server/instance.ts';
import type { PageServerLoad } from './$types';

/** `/dm` shows a placeholder; `/dm?email=...` resolves the email and opens that thread. */
export const load: PageServerLoad = ({ url, locals }) => {
	const email = url.searchParams.get('email');
	if (email === null) return {};
	const user = findUserByEmail(getDb(), email);
	if (!user) error(404, 'No user with that email.');
	if (user.id === locals.user!.id) error(400, "You can't message yourself.");
	redirect(303, `/dm/${user.id}`);
};
