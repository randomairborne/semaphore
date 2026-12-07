import { getGroupForMember, listChannels, listMembers } from '#lib/server/chat.ts';
import { orError, parseId } from '#lib/server/http.ts';
import { getDb } from '#lib/server/instance.ts';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = ({ params, locals }) => {
	const groupId = parseId(params.groupId);
	const userId = locals.user!.id;
	return orError(() => {
		const group = getGroupForMember(getDb(), groupId, userId);
		return {
			group,
			isOwner: group.ownerId === userId,
			channels: listChannels(getDb(), groupId, userId),
			members: listMembers(getDb(), groupId, userId)
		};
	});
};
