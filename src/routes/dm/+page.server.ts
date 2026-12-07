import { redirect } from '@sveltejs/kit';
import { findDmRecipient } from '#lib/server/chat.ts';
import { failFrom, formString } from '#lib/server/http.ts';
import { getDb } from '#lib/server/instance.ts';
import type { Actions } from './$types';

export const actions: Actions = {
	/**
	 * From the DM sidebar's "@handle" box: open that conversation. An unknown handle (or your
	 * own) is explained under the box, keeping what was typed, rather than showing an error page.
	 */
	open: async ({ request, locals }) => {
		const handle = formString(await request.formData(), 'handle');
		let userId: number;
		try {
			userId = findDmRecipient(getDb(), locals.user!.id, handle).id;
		} catch (err) {
			return failFrom(err, { action: 'openDm', handle });
		}
		redirect(303, `/dm/${userId}`);
	}
};
