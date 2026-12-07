import { json } from '@sveltejs/kit';
import { reorderGroups } from '#lib/server/chat.ts';
import { isSameOrigin } from '#lib/server/http.ts';
import { getDb } from '#lib/server/instance.ts';
import { ChatError } from '#lib/server/types.ts';
import type { RequestHandler } from './$types';

/**
 * PUT /api/group-order  { "groupIds": [3, 1, 2] }  -> { "groups": [...] }
 * Saves the logged-in user's own order for their group tabs.
 */
export const PUT: RequestHandler = async ({ request, url, locals }) => {
	if (!locals.user) return json({ error: 'Not logged in.' }, { status: 401 });
	if (!isSameOrigin(request.headers.get('origin'), url.origin)) {
		return json({ error: 'Cross-site request refused.' }, { status: 403 });
	}
	const body = (await request.json().catch(() => null)) as { groupIds?: unknown } | null;
	const ids = body?.groupIds;
	if (!Array.isArray(ids) || !ids.every((id) => Number.isInteger(id) && id > 0)) {
		return json({ error: 'Expected { groupIds: number[] }.' }, { status: 400 });
	}
	try {
		return json({ groups: reorderGroups(getDb(), locals.user.id, ids as number[]) });
	} catch (err) {
		if (err instanceof ChatError) return json({ error: err.message }, { status: err.status });
		throw err;
	}
};
