import { redirect } from '@sveltejs/kit';
import { createSession, registerUser } from '#lib/server/auth.ts';
import { failFrom, formString } from '#lib/server/http.ts';
import { getDb } from '#lib/server/instance.ts';
import { setSessionCookie } from '#lib/server/session-cookie.ts';
import type { Actions } from './$types';

export const actions: Actions = {
	default: async ({ request, cookies }) => {
		const data = await request.formData();
		const email = formString(data, 'email');
		const handle = formString(data, 'handle');
		const displayName = formString(data, 'displayName');
		let userId: number;
		try {
			userId = registerUser(getDb(), {
				email,
				handle,
				displayName,
				password: formString(data, 'password')
			}).id;
		} catch (err) {
			return failFrom(err, { email, handle, displayName });
		}
		setSessionCookie(cookies, createSession(getDb(), userId));
		redirect(303, '/');
	}
};
