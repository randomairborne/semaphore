import { redirect } from '@sveltejs/kit';
import { listDirectMessages, respondToInvite, sendDirectMessage } from '#lib/server/chat.ts';
import { failFrom, formString, orError, parseId } from '#lib/server/http.ts';
import { getDb } from '#lib/server/instance.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ params, locals }) => {
	const otherId = parseId(params.userId);
	return orError(() => listDirectMessages(getDb(), locals.user!.id, otherId));
};

export const actions: Actions = {
	send: async ({ request, params, locals }) => {
		const body = formString(await request.formData(), 'body');
		try {
			sendDirectMessage(getDb(), locals.user!.id, parseId(params.userId), body);
		} catch (err) {
			return failFrom(err);
		}
	},
	respond: async ({ request, locals }) => {
		const data = await request.formData();
		const accept = formString(data, 'accept') === 'true';
		let groupId: number;
		try {
			groupId = respondToInvite(getDb(), locals.user!.id, Number(formString(data, 'inviteId')), accept);
		} catch (err) {
			return failFrom(err);
		}
		if (accept) redirect(303, `/groups/${groupId}`);
	}
};
