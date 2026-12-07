import { error } from '@sveltejs/kit';
import { createReadStream, statSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { avatarHeaders, getAvatar } from '#lib/server/avatars.ts';
import { orError } from '#lib/server/http.ts';
import { getConfig, getDb } from '#lib/server/instance.ts';
import type { RequestHandler } from './$types';

/**
 * GET /avatars/<stored name>: someone's current profile picture, for any logged-in user (login
 * is enforced by the hook). Old pictures are deleted when replaced, so their names are a 404.
 */
export const GET: RequestHandler = ({ params }) => {
	const avatar = orError(() => getAvatar(getDb(), params.name));
	const path = join(getConfig().uploads.directory, avatar.storedName);
	let size: number;
	try {
		size = statSync(path).size;
	} catch {
		error(404, 'Picture not found.');
	}
	const body = Readable.toWeb(createReadStream(path)) as ReadableStream<Uint8Array>;
	return new Response(body, { headers: avatarHeaders(avatar.mimeType, size) });
};
