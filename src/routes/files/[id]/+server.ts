import { error } from '@sveltejs/kit';
import { createReadStream, statSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { getAttachmentForUser } from '#lib/server/chat.ts';
import { orError, parseId } from '#lib/server/http.ts';
import { getConfig, getDb } from '#lib/server/instance.ts';
import { attachmentHeaders, parseRange } from '#lib/server/uploads.ts';
import type { RequestHandler } from './$types';

/**
 * GET /files/<attachment id>: the file, for members of the group it was posted in, or the
 * two people in the DM it was sent in. Login is enforced by the hook; access here (anyone
 * else gets 404, as for a missing file). Supports a single byte range, which audio players
 * use to seek (and Safari needs to play at all).
 */
export const GET: RequestHandler = ({ params, locals, request }) => {
	const attachment = orError(() => getAttachmentForUser(getDb(), parseId(params.id), locals.user!.id));
	const path = join(getConfig().uploads.directory, attachment.storedName);
	let size: number;
	try {
		size = statSync(path).size;
	} catch {
		error(404, 'File not found.'); // the record exists but the file is gone from disk
	}
	const headers = attachmentHeaders({ ...attachment, size });
	const range = parseRange(request.headers.get('range'), size);
	if (range === 'unsatisfiable') {
		return new Response(null, { status: 416, headers: { ...headers, 'content-length': '0', 'content-range': `bytes */${size}` } });
	}
	if (range) {
		const { start, end } = range;
		const body = Readable.toWeb(createReadStream(path, { start, end })) as ReadableStream<Uint8Array>;
		return new Response(body, {
			status: 206,
			headers: { ...headers, 'content-length': String(end - start + 1), 'content-range': `bytes ${start}-${end}/${size}` }
		});
	}
	const body = Readable.toWeb(createReadStream(path)) as ReadableStream<Uint8Array>;
	return new Response(body, { headers });
};
