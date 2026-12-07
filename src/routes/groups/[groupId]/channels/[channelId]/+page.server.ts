import { getChannelForMember, listMessages, postMessage, setChannelUploads } from '#lib/server/chat.ts';
import { failFrom, formString, orError, parseId } from '#lib/server/http.ts';
import { getConfig, getDb } from '#lib/server/instance.ts';
import { receiveUpload } from '#lib/server/multipart.ts';
import { getHub, publishChannelMessage } from '#lib/server/realtime.ts';
import { removeStoredFiles } from '#lib/server/uploads.ts';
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

export const actions: Actions = {
	send: async ({ request, params, locals }) => {
		const { uploads } = getConfig();
		let stored: string[] = [];
		let messageId: number;
		try {
			const groupId = parseId(params.groupId);
			const channelId = parseId(params.channelId);
			// Decided before reading the body, so refused files are never written to disk.
			const channel = getChannelForMember(getDb(), groupId, channelId, locals.user!.id);
			const filesRefused = !uploads.enabled
				? 'File uploads are turned off on this server.'
				: !channel.uploadsEnabled
					? `File uploads are turned off in #${channel.name}.`
					: null;
			const { fields, files } = await receiveUpload(request, {
				dir: uploads.directory,
				maxFileBytes: uploads.maxFileBytes,
				filesRefused
			});
			stored = files.map((f) => f.storedName);
			messageId = postMessage(getDb(), locals.user!.id, groupId, channelId, fields.body ?? '', files);
		} catch (err) {
			// Don't leave files on disk for a message that was never posted.
			removeStoredFiles(uploads.directory, stored);
			return failFrom(err, { action: 'send' });
		}
		publishChannelMessage(getDb(), getHub(), messageId);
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
