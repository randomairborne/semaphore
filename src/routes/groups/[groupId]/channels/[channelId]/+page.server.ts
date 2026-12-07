import { MAX_FILES_PER_MESSAGE } from '#lib/files.ts';
import { getChannelForMember, listMessages, postMessage, setChannelUploads } from '#lib/server/chat.ts';
import { failFrom, formString, orError, parseId } from '#lib/server/http.ts';
import { getConfig, getDb } from '#lib/server/instance.ts';
import { ChatError } from '#lib/server/types.ts';
import { removeStoredFiles, saveUpload, type StoredUpload } from '#lib/server/uploads.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ params, locals }) => {
	const groupId = parseId(params.groupId);
	const channelId = parseId(params.channelId);
	const userId = locals.user!.id;
	const { uploads } = getConfig();
	return orError(() => ({
		channel: getChannelForMember(getDb(), groupId, channelId, userId),
		messages: listMessages(getDb(), groupId, channelId, userId),
		uploads: { serverEnabled: uploads.enabled, maxFileBytes: uploads.maxFileBytes }
	}));
};

/** Files from the form's file input. An empty input still submits one nameless, empty entry. */
const chosenFiles = (data: FormData) =>
	data.getAll('files').filter((f): f is File => f instanceof File && !(f.size === 0 && f.name === ''));

export const actions: Actions = {
	send: async ({ request, params, locals }) => {
		const data = await request.formData();
		const body = formString(data, 'body');
		const files = chosenFiles(data);
		const groupId = parseId(params.groupId);
		const channelId = parseId(params.channelId);
		const { uploads } = getConfig();
		const saved: StoredUpload[] = [];
		try {
			if (files.length > 0) {
				// Every check that can refuse the files happens before anything is written to disk.
				if (!uploads.enabled) throw new ChatError(403, 'File uploads are turned off on this server.');
				const channel = getChannelForMember(getDb(), groupId, channelId, locals.user!.id);
				if (!channel.uploadsEnabled) throw new ChatError(403, `File uploads are turned off in #${channel.name}.`);
				if (files.length > MAX_FILES_PER_MESSAGE) {
					throw new ChatError(400, `A message can have at most ${MAX_FILES_PER_MESSAGE} files.`);
				}
				for (const file of files) {
					const bytes = new Uint8Array(await file.arrayBuffer());
					saved.push(await saveUpload(uploads.directory, { name: file.name, bytes }, uploads.maxFileBytes));
				}
			}
			postMessage(getDb(), locals.user!.id, groupId, channelId, body, saved);
		} catch (err) {
			// Don't leave files on disk for a message that was never posted.
			removeStoredFiles(
				uploads.directory,
				saved.map((s) => s.storedName)
			);
			return failFrom(err, { action: 'send' });
		}
	},
	setUploads: async ({ request, params, locals }) => {
		const enabled = formString(await request.formData(), 'enabled') === 'true';
		try {
			setChannelUploads(getDb(), locals.user!.id, parseId(params.groupId), parseId(params.channelId), enabled);
		} catch (err) {
			return failFrom(err, { action: 'setUploads' });
		}
		return { action: 'setUploads' as const };
	}
};
