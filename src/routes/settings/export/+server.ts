import { exportAccount } from '#lib/server/account.ts';
import { orError } from '#lib/server/http.ts';
import { getConfig, getDb } from '#lib/server/instance.ts';
import type { RequestHandler } from './$types';

/**
 * GET /settings/export: everything Semaphore holds about the logged-in user, as a JSON download.
 * (Login is enforced by the hook; it's only ever your own data.)
 */
export const GET: RequestHandler = ({ locals }) => {
	const user = locals.user!;
	const data = orError(() => exportAccount(getDb(), user.id, getConfig().uploads.directory));
	const date = new Date().toISOString().slice(0, 10);
	return new Response(JSON.stringify(data, null, 2), {
		headers: {
			'content-type': 'application/json; charset=utf-8',
			'content-disposition': `attachment; filename="semaphore-${user.handle}-${date}.json"`,
			'cache-control': 'no-store',
			'x-content-type-options': 'nosniff'
		}
	});
};
