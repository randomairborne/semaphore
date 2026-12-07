import { redirect } from '@sveltejs/kit';
import { createSession, registerUser } from '#lib/server/auth.ts';
import { failFrom, formString } from '#lib/server/http.ts';
import { getDb } from '#lib/server/instance.ts';
import { setSessionCookie } from '#lib/server/session-cookie.ts';
import { isInviteToken, previewInviteLink } from '#lib/server/invite-links.ts';
import { afterAuthPath } from '#lib/server/routing.ts';
import type { Actions, PageServerLoad } from './$types';

/** If the visitor arrived from an invite link, show which group they're about to join. */
export const load: PageServerLoad = ({ url }) => {
	const invite = url.searchParams.get('invite');
	return { invite: isInviteToken(invite) ? { token: invite, preview: previewInviteLink(getDb(), invite) } : null };
};


export const actions: Actions = {
	default: async ({ request, cookies }) => {
		const data = await request.formData();
		const email = formString(data, 'email');
		const handle = formString(data, 'handle');
		const displayName = formString(data, 'displayName');
		let userId: number;
		try {
			userId = (
				await registerUser(getDb(), {
					email,
					handle,
					displayName,
					password: formString(data, 'password')
				})
			).id;
		} catch (err) {
			return failFrom(err, { email, handle, displayName });
		}
		setSessionCookie(cookies, createSession(getDb(), userId));
		redirect(303, afterAuthPath(formString(data, 'invite')));
	}
};
