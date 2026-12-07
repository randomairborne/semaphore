import { redirect } from '@sveltejs/kit';
import { listDirectMessages, respondToInvite, sendDirectMessage } from '#lib/server/chat.ts';
import { failFrom, formString, orError, parseId } from '#lib/server/http.ts';
import { getConfig, getDb } from '#lib/server/instance.ts';
import { receiveUpload } from '#lib/server/multipart.ts';
import { getHub, publishDirectMessage, publishDmDisappear } from '#lib/server/realtime.ts';
import { setDmDisappearAfter } from '#lib/server/disappearing.ts';
import { ChatError } from '#lib/server/types.ts';
import { parseDisappearAfter } from '#lib/disappearing.ts';
import { removeStoredFiles } from '#lib/server/uploads.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ params, locals }) => {
	const otherId = parseId(params.userId);
	const { uploads } = getConfig();
	return {
		...orError(() => listDirectMessages(getDb(), locals.user!.id, otherId)),
		uploads: { serverEnabled: uploads.enabled, maxFileBytes: uploads.maxFileBytes }
	};
};

export const actions: Actions = {
	send: async ({ request, params, locals }) => {
		const { uploads } = getConfig();
		let stored: string[] = [];
		let messageId: number;
		try {
			const recipientId = parseId(params.userId);
			const { fields, files } = await receiveUpload(request, {
				dir: uploads.directory,
				maxFileBytes: uploads.maxFileBytes,
				filesRefused: uploads.enabled ? null : 'File uploads are turned off on this server.'
			});
			stored = files.map((f) => f.storedName);
			messageId = sendDirectMessage(getDb(), locals.user!.id, recipientId, fields.body ?? '', files);
		} catch (err) {
			// Don't leave files on disk for a message that was never sent.
			removeStoredFiles(uploads.directory, stored);
			return failFrom(err, { action: 'send' });
		}
		publishDirectMessage(getDb(), getHub(), messageId);
	},
	/** Either person sets how long new messages in the conversation last ('' or 'off' = kept). */
	setDisappear: async ({ request, params, locals }) => {
		const seconds = parseDisappearAfter(formString(await request.formData(), 'seconds'));
		let otherId: number;
		let by;
		try {
			otherId = parseId(params.userId);
			if (seconds === undefined) throw new ChatError(400, 'Choose one of the offered times.');
			by = setDmDisappearAfter(getDb(), locals.user!.id, otherId, seconds);
		} catch (err) {
			return failFrom(err, { action: 'setDisappear' });
		}
		publishDmDisappear(getHub(), by, otherId, seconds);
		return { action: 'setDisappear' as const };
	},
	respond: async ({ request, locals }) => {
		const data = await request.formData();
		const accept = formString(data, 'accept') === 'true';
		let groupId: number;
		try {
			groupId = respondToInvite(getDb(), locals.user!.id, Number(formString(data, 'inviteId')), accept);
		} catch (err) {
			return failFrom(err, { action: 'respond' });
		}
		if (accept) redirect(303, `/groups/${groupId}`);
	}
};
