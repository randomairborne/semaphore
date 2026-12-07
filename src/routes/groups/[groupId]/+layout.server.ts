import { getGroupForMember, listChannels } from '#lib/server/chat.ts';
import { orError, parseId } from '#lib/server/http.ts';
import { getDb } from '#lib/server/instance.ts';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = ({ params, locals }) => {
	const groupId = parseId(params.groupId);
	const userId = locals.user!.id;
	return orError(() => ({
		group: getGroupForMember(getDb(), groupId, userId),
		channels: listChannels(getDb(), groupId, userId)
	}));
};
