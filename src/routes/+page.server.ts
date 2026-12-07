import { redirect } from '@sveltejs/kit';
import { createGroup } from '#lib/server/chat.ts';
import { failFrom, formString } from '#lib/server/http.ts';
import { getDb } from '#lib/server/instance.ts';
import type { Actions } from './$types';

export const actions: Actions = {
	createGroup: async ({ request, locals }) => {
		const name = formString(await request.formData(), 'name');
		let groupId: number;
		try {
			groupId = createGroup(getDb(), locals.user!.id, name).id;
		} catch (err) {
			return failFrom(err, { name });
		}
		redirect(303, `/groups/${groupId}`);
	}
};
