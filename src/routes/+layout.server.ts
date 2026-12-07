import { countPendingInvites, listConversations, listGroupsForUser } from '#lib/server/chat.ts';
import { getDb } from '#lib/server/instance.ts';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = ({ locals }) => {
	const user = locals.user;
	if (!user) return { user: null, groups: [], conversations: [], pendingInvites: 0 };
	const db = getDb();
	return {
		user,
		groups: listGroupsForUser(db, user.id),
		conversations: listConversations(db, user.id),
		pendingInvites: countPendingInvites(db, user.id)
	};
};
