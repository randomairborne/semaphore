import { error } from '@sveltejs/kit';
import { createReadStream, statSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { getAttachmentForUser } from '#lib/server/chat.ts';
import { orError, parseId } from '#lib/server/http.ts';
import { getConfig, getDb } from '#lib/server/instance.ts';
import { attachmentHeaders } from '#lib/server/uploads.ts';
import type { RequestHandler } from './$types';

/**
 * GET /files/<attachment id>: the file, for members of the group it was posted in, or the
 * two people in the DM it was sent in. Login is enforced by the hook; access here (anyone
 * else gets 404, as for a missing file).
 */
export const GET: RequestHandler = ({ params, locals }) => {
	const attachment = orError(() => getAttachmentForUser(getDb(), parseId(params.id), locals.user!.id));
	const path = join(getConfig().uploads.directory, attachment.storedName);
	try {
		statSync(path);
	} catch {
		error(404, 'File not found.'); // the record exists but the file is gone from disk
	}
	const body = Readable.toWeb(createReadStream(path)) as ReadableStream<Uint8Array>;
	return new Response(body, { headers: attachmentHeaders(attachment) });
};
