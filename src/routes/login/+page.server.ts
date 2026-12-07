import { fail, redirect } from '@sveltejs/kit';
import { createSession } from '#lib/server/auth.ts';
import { formString } from '#lib/server/http.ts';
import { getDb, getLoginLimiters } from '#lib/server/instance.ts';
import { attemptLogin } from '#lib/server/login.ts';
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
	default: async ({ request, cookies, getClientAddress, setHeaders }) => {
		const data = await request.formData();
		const email = formString(data, 'email');
		const result = await attemptLogin(getDb(), getLoginLimiters(), {
			email,
			password: formString(data, 'password'),
			address: getClientAddress()
		});
		if (!result.ok) {
			if (result.status === 429) setHeaders({ 'retry-after': String(result.retryAfterSeconds) });
			return fail(result.status, { error: result.error, email });
		}
		setSessionCookie(cookies, createSession(getDb(), result.account.id));
		redirect(303, afterAuthPath(formString(data, 'invite')));
	}
};
