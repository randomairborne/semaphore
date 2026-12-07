import { error, redirect } from '@sveltejs/kit';
import { findUserByEmail } from '#lib/server/auth.ts';
import { getDb } from '#lib/server/instance.ts';
import type { PageServerLoad } from './$types';

/** `/dm?email=...` — resolves an email to a user and redirects to their DM thread. */
export const load: PageServerLoad = ({ url, locals }) => {
	const user = findUserByEmail(getDb(), url.searchParams.get('email') ?? '');
	if (!user) error(404, 'No user with that email.');
	if (user.id === locals.user!.id) error(400, "You can't message yourself.");
	redirect(303, `/dm/${user.id}`);
};
