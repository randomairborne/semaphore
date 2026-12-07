import { getChannelForMember, listMessages, postMessage } from '#lib/server/chat.ts';
import { failFrom, formString, orError, parseId } from '#lib/server/http.ts';
import { getDb } from '#lib/server/instance.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ params, locals }) => {
	const groupId = parseId(params.groupId);
	const channelId = parseId(params.channelId);
	const userId = locals.user!.id;
	return orError(() => ({
		channel: getChannelForMember(getDb(), groupId, channelId, userId),
		messages: listMessages(getDb(), groupId, channelId, userId)
	}));
};

export const actions: Actions = {
	send: async ({ request, params, locals }) => {
		const body = formString(await request.formData(), 'body');
		try {
			postMessage(getDb(), locals.user!.id, parseId(params.groupId), parseId(params.channelId), body);
		} catch (err) {
			return failFrom(err);
		}
	}
};
