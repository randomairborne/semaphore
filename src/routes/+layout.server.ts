import { countPendingInvites, listGroupsForUser } from '#lib/server/chat.ts';
import { getConfig, getDb } from '#lib/server/instance.ts';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = ({ locals }) => {
	const user = locals.user;
	// Who runs this instance (config.toml [organization] name), shown to everyone.
	const organization = getConfig().organization.name;
	if (!user) return { organization, user: null, groups: [], pendingInvites: 0 };
	return {
		organization,
		user,
		groups: listGroupsForUser(getDb(), user.id),
		pendingInvites: countPendingInvites(getDb(), user.id)
	};
};
