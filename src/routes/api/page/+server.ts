import { json } from '@sveltejs/kit';
import { isSameOrigin } from '#lib/server/http.ts';
import { getDb } from '#lib/server/instance.ts';
import { getPageLimiter, pageUser } from '#lib/server/paging.ts';
import { getHub } from '#lib/server/realtime.ts';
import { ChatError } from '#lib/server/types.ts';
import type { RequestHandler } from './$types';

/**
 * POST /api/page  { "userId": 7 }  ->  { "delivered": n, "to": { …PublicUser } }
 * Page someone you share a group with: a full-screen alert in their open tabs.
 */
export const POST: RequestHandler = async ({ request, url, locals }) => {
	if (!locals.user) return json({ error: 'Not logged in.' }, { status: 401 });
	if (!isSameOrigin(request.headers.get('origin'), url.origin)) {
		return json({ error: 'Cross-site request refused.' }, { status: 403 });
	}
	const body = (await request.json().catch(() => null)) as { userId?: unknown } | null;
	const userId = body?.userId;
	if (!Number.isInteger(userId) || (userId as number) <= 0) {
		return json({ error: 'Expected { userId: number }.' }, { status: 400 });
	}
	try {
		const result = pageUser(getDb(), getHub(), getPageLimiter(), locals.user, userId as number);
		return json(result);
	} catch (err) {
		if (!(err instanceof ChatError)) throw err;
		const headers: Record<string, string> = {};
		if (err.status === 429) headers['retry-after'] = String(Math.ceil(getPageLimiter().waitMs(locals.user.id, userId as number) / 1000));
		return json({ error: err.message }, { status: err.status, headers });
	}
};
