import { redirect } from '@sveltejs/kit';
import { createChannel, deleteChannel, deleteGroup, inviteToGroup } from '#lib/server/chat.ts';
import { failFrom, formString, parseId, safeRedirectPath } from '#lib/server/http.ts';
import { getDb } from '#lib/server/instance.ts';
import type { Actions } from './$types';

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
	deleteChannel: async ({ request, params, locals }) => {
		const groupId = parseId(params.groupId);
		const data = await request.formData();
		const channelId = Number(formString(data, 'channelId'));
		try {
			deleteChannel(getDb(), locals.user!.id, groupId, channelId);
		} catch (err) {
			return failFrom(err, { action: 'deleteChannel' });
		}
		// Return to where the user was, unless that was the channel that no longer exists.
		const groupHref = `/groups/${groupId}`;
		const deletedHref = `${groupHref}/channels/${channelId}`;
		const target = safeRedirectPath(formString(data, 'redirectTo'), groupHref, groupHref);
		redirect(303, safeRedirectPath(target, deletedHref, '') ? groupHref : target);
	},
	deleteGroup: async ({ params, locals }) => {
		try {
			deleteGroup(getDb(), locals.user!.id, parseId(params.groupId));
		} catch (err) {
			return failFrom(err, { action: 'deleteGroup' });
		}
		redirect(303, '/');
	},
	invite: async ({ request, params, locals }) => {
		const handle = formString(await request.formData(), 'handle');
		try {
			const { invitee } = inviteToGroup(getDb(), locals.user!.id, parseId(params.groupId), handle);
			return { action: 'invite' as const, invited: invitee.displayName };
		} catch (err) {
			return failFrom(err, { action: 'invite', handle });
		}
	}
};
