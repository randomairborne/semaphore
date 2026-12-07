import { redirect } from '@sveltejs/kit';
import { createGroup, findDmRecipient, listConversations } from '#lib/server/chat.ts';
import { failFrom, formString, requireUser } from '#lib/server/http.ts';
import { getDb } from '#lib/server/instance.ts';
import { inviteTokenFromPaste } from '#lib/server/invite-links.ts';
import type { Actions, PageServerLoad } from './$types';

/** Members' home page lists their direct messages; guests get the landing page (no data). */
export const load: PageServerLoad = ({ locals }) => ({
	conversations: locals.user ? listConversations(getDb(), locals.user.id) : []
});

export const actions: Actions = {
	createGroup: async ({ request, locals }) => {
		const user = requireUser(locals.user);
		const name = formString(await request.formData(), 'name');
		let groupId: number;
		try {
			groupId = createGroup(getDb(), user.id, name).id;
		} catch (err) {
			return failFrom(err, { action: 'createGroup', name });
		}
		redirect(303, `/groups/${groupId}`);
	},
	/** From the + dialog: go to a pasted invite link, whose page joins the group as usual. */
	openInvite: async ({ request, locals, url }) => {
		requireUser(locals.user);
		const link = formString(await request.formData(), 'link');
		let token: string;
		try {
			token = inviteTokenFromPaste(link, url.origin);
		} catch (err) {
			return failFrom(err, { action: 'openInvite', link });
		}
		redirect(303, `/invite/${token}`);
	},
	startDm: async ({ request, locals }) => {
		const user = requireUser(locals.user);
		const handle = formString(await request.formData(), 'handle');
		let userId: number;
		try {
			userId = findDmRecipient(getDb(), user.id, handle).id;
		} catch (err) {
			return failFrom(err, { action: 'startDm', handle });
		}
		redirect(303, `/dm/${userId}`);
	}
};
