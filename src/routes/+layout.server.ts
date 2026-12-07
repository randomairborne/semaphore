import { countPendingInvites, listGroupsForUser } from '#lib/server/chat.ts';
import { getDb } from '#lib/server/instance.ts';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = ({ locals }) => {
	const user = locals.user;
	if (!user) return { user: null, groups: [], pendingInvites: 0 };
	return {
		user,
		groups: listGroupsForUser(getDb(), user.id),
		pendingInvites: countPendingInvites(getDb(), user.id)
	};
};
