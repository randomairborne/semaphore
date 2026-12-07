import { channelIdsByGroup, countPendingInvites, listGroupsForUser } from '#lib/server/chat.ts';
import { getConfig, getDb } from '#lib/server/instance.ts';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = ({ locals }) => {
	const user = locals.user;
	// Who runs this instance (config.toml [organization] name), shown to everyone.
	const organization = getConfig().organization.name;
	if (!user) return { organization, user: null, groups: [], channelIds: {}, pendingInvites: 0 };
	return {
		organization,
		user,
		groups: listGroupsForUser(getDb(), user.id),
		// So a group tab can take you back to the channel you were last in, if it still exists.
		channelIds: channelIdsByGroup(getDb(), user.id),
		pendingInvites: countPendingInvites(getDb(), user.id)
	};
};
