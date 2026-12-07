import { redirect } from '@sveltejs/kit';
import { createChannel, inviteToGroup, listMembers } from '#lib/server/chat.ts';
import { failFrom, formString, orError, parseId } from '#lib/server/http.ts';
import { getDb } from '#lib/server/instance.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ params, locals }) => {
	const groupId = parseId(params.groupId);
	return { members: orError(() => listMembers(getDb(), groupId, locals.user!.id)) };
};

export const actions: Actions = {
	createChannel: async ({ request, params, locals }) => {
		const groupId = parseId(params.groupId);
		const name = formString(await request.formData(), 'name');
		let channelId: number;
		try {
			channelId = createChannel(getDb(), locals.user!.id, groupId, name).id;
		} catch (err) {
			return failFrom(err, { action: 'createChannel', name });
		}
		redirect(303, `/groups/${groupId}/channels/${channelId}`);
	},
	invite: async ({ request, params, locals }) => {
		const email = formString(await request.formData(), 'email');
		try {
			const { invitee } = inviteToGroup(getDb(), locals.user!.id, parseId(params.groupId), email);
			return { action: 'invite' as const, invited: invitee.displayName };
		} catch (err) {
			return failFrom(err, { action: 'invite', email });
		}
	}
};
