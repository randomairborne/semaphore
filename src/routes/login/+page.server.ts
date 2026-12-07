import { fail, redirect } from '@sveltejs/kit';
import { authenticate, createSession } from '#lib/server/auth.ts';
import { formString } from '#lib/server/http.ts';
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
		const user = authenticate(getDb(), email, formString(data, 'password'));
		if (!user) return fail(400, { error: 'Incorrect email or password.', email });
		setSessionCookie(cookies, createSession(getDb(), user.id));
		redirect(303, afterAuthPath(formString(data, 'invite')));
	}
};
