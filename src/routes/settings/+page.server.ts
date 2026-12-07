import { updateProfile } from '#lib/server/auth.ts';
import { failFrom, formString } from '#lib/server/http.ts';
import { getDb } from '#lib/server/instance.ts';
import type { Actions } from './$types';

export const actions: Actions = {
	default: async ({ request, locals }) => {
		const data = await request.formData();
		const handle = formString(data, 'handle');
		const displayName = formString(data, 'displayName');
		try {
			updateProfile(getDb(), locals.user!.id, { handle, displayName });
		} catch (err) {
			return failFrom(err, { handle, displayName });
		}
		return { saved: true as const };
	}
};
