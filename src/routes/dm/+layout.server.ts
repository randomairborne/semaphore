import { listConversations } from '#lib/server/chat.ts';
import { getDb } from '#lib/server/instance.ts';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = ({ locals }) => ({
	conversations: listConversations(getDb(), locals.user!.id)
});
