import { redirect } from '@sveltejs/kit';
import { isMember } from '#lib/server/chat.ts';
import { failFrom } from '#lib/server/http.ts';
import { getDb } from '#lib/server/instance.ts';
import { previewInviteLink, redeemInviteLink } from '#lib/server/invite-links.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ params, locals }) => {
	const preview = previewInviteLink(getDb(), params.token);
	if (!preview) return { preview: null, token: null };
	if (locals.user && isMember(getDb(), preview.groupId, locals.user.id)) {
		redirect(303, `/groups/${preview.groupId}`);
	}
	return { preview, token: params.token };
};

export const actions: Actions = {
	/** Joining changes state, so it's a POST (the page submits it automatically for logged-in users). */
	join: ({ params, locals }) => {
		if (!locals.user) redirect(303, `/register?invite=${encodeURIComponent(params.token)}`);
		let groupId: number;
		try {
			groupId = redeemInviteLink(getDb(), locals.user.id, params.token);
		} catch (err) {
			return failFrom(err);
		}
		redirect(303, `/groups/${groupId}`);
	}
};
