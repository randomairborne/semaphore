import { redirect } from '@sveltejs/kit';
import { createChannel, deleteChannel, deleteGroup, inviteToGroup, leaveGroup, removeMember } from '#lib/server/chat.ts';
import { failFrom, formString, parseId, safeRedirectPath } from '#lib/server/http.ts';
import { getConfig, getDb } from '#lib/server/instance.ts';
import { getHub, publishDirectMessage } from '#lib/server/realtime.ts';
import { removeStoredFiles } from '#lib/server/uploads.ts';
import {
	createInviteLink,
	listInviteLinks,
	parseInviteLinkOptions,
	revokeInviteLink
} from '#lib/server/invite-links.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ params, locals }) => ({
	inviteLinks: listInviteLinks(getDb(), locals.user!.id, parseId(params.groupId))
});

export const actions: Actions = {
	createLink: async ({ request, params, locals }) => {
		const data = await request.formData();
		try {
			const options = parseInviteLinkOptions(formString(data, 'expires'), formString(data, 'maxUses'));
			const { id } = createInviteLink(getDb(), locals.user!.id, parseId(params.groupId), options);
			return { action: 'createLink' as const, newLinkId: id };
		} catch (err) {
			return failFrom(err, { action: 'createLink' });
		}
	},
	removeMember: async ({ request, params, locals }) => {
		const memberId = Number(formString(await request.formData(), 'memberId'));
		try {
			removeMember(getDb(), locals.user!.id, parseId(params.groupId), memberId);
		} catch (err) {
			return failFrom(err, { action: 'removeMember' });
		}
		return { action: 'removeMember' as const };
	},
	revokeLink: async ({ request, params, locals }) => {
		const linkId = Number(formString(await request.formData(), 'linkId'));
		try {
			revokeInviteLink(getDb(), locals.user!.id, parseId(params.groupId), linkId);
		} catch (err) {
			return failFrom(err, { action: 'revokeLink' });
		}
		return { action: 'revokeLink' as const };
	},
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
			removeStoredFiles(getConfig().uploads.directory, deleteChannel(getDb(), locals.user!.id, groupId, channelId));
		} catch (err) {
			return failFrom(err, { action: 'deleteChannel' });
		}
		// Return to where the user was, unless that was the channel that no longer exists.
		const groupHref = `/groups/${groupId}`;
		const deletedHref = `${groupHref}/channels/${channelId}`;
		const target = safeRedirectPath(formString(data, 'redirectTo'), groupHref, groupHref);
		redirect(303, safeRedirectPath(target, deletedHref, '') ? groupHref : target);
	},
	/** Leave the group (members only, not its creator), then go home. */
	leaveGroup: async ({ params, locals }) => {
		try {
			removeStoredFiles(getConfig().uploads.directory, leaveGroup(getDb(), locals.user!.id, parseId(params.groupId)));
		} catch (err) {
			return failFrom(err, { action: 'leaveGroup' });
		}
		redirect(303, '/');
	},
	deleteGroup: async ({ params, locals }) => {
		try {
			removeStoredFiles(getConfig().uploads.directory, deleteGroup(getDb(), locals.user!.id, parseId(params.groupId)));
		} catch (err) {
			return failFrom(err, { action: 'deleteGroup' });
		}
		redirect(303, '/');
	},
	invite: async ({ request, params, locals }) => {
		const handle = formString(await request.formData(), 'handle');
		try {
			const { invitee, directMessageId } = inviteToGroup(getDb(), locals.user!.id, parseId(params.groupId), handle);
			publishDirectMessage(getDb(), getHub(), directMessageId);
			return { action: 'invite' as const, invited: invitee.displayName };
		} catch (err) {
			return failFrom(err, { action: 'invite', handle });
		}
	}
};
