import { json } from '@sveltejs/kit';
import { getDb } from '#lib/server/instance.ts';
import { latestMentionId, listMentionsSince } from '#lib/server/mentions.ts';
import type { RequestHandler } from './$types';

/**
 * GET /api/mentions?after=<id> → { latest, mentions } for the logged-in user.
 * Without `after`, returns only `latest`, so a fresh client starts from now instead of
 * replaying old mentions as notifications.
 */
export const GET: RequestHandler = ({ url, locals }) => {
	if (!locals.user) return json({ error: 'Not logged in' }, { status: 401 });
	const db = getDb();
	const latest = latestMentionId(db, locals.user.id);
	const after = Number(url.searchParams.get('after'));
	const hasCursor = url.searchParams.has('after') && Number.isInteger(after) && after >= 0;
	return json(
		{ latest, mentions: hasCursor ? listMentionsSince(db, locals.user.id, after) : [] },
		{ headers: { 'cache-control': 'no-store' } }
	);
};
