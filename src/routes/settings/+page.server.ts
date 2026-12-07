import { updateProfile } from '#lib/server/auth.ts';
import { MAX_AVATAR_BYTES, removeAvatar, setAvatar } from '#lib/server/avatars.ts';
import { failFrom, formString } from '#lib/server/http.ts';
import { getConfig, getDb } from '#lib/server/instance.ts';
import { receiveUpload } from '#lib/server/multipart.ts';
import { ChatError } from '#lib/server/types.ts';
import { removeStoredFiles } from '#lib/server/uploads.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = () => ({
	// Profile pictures are files, so they follow the server's [uploads] switch.
	avatars: { enabled: getConfig().uploads.enabled, maxBytes: MAX_AVATAR_BYTES }
});

export const actions: Actions = {
	profile: async ({ request, locals }) => {
		const data = await request.formData();
		const handle = formString(data, 'handle');
		const displayName = formString(data, 'displayName');
		try {
			updateProfile(getDb(), locals.user!.id, { handle, displayName });
		} catch (err) {
			return failFrom(err, { action: 'profile', handle, displayName });
		}
		return { action: 'profile' as const, saved: true as const };
	},

	avatar: async ({ request, locals }) => {
		const { uploads } = getConfig();
		let stored: string[] = [];
		let previous: string | null;
		try {
			const { files } = await receiveUpload(request, {
				dir: uploads.directory,
				maxFileBytes: MAX_AVATAR_BYTES,
				maxFiles: 1,
				fileField: 'avatar',
				filesRefused: uploads.enabled ? null : 'Profile pictures are turned off on this server.'
			});
			stored = files.map((f) => f.storedName);
			if (files.length === 0) throw new ChatError(400, 'Choose a picture to upload.');
			previous = setAvatar(getDb(), locals.user!.id, files[0]);
		} catch (err) {
			// Don't keep a file that didn't become anyone's picture.
			removeStoredFiles(uploads.directory, stored);
			return failFrom(err, { action: 'avatar' });
		}
		if (previous) removeStoredFiles(uploads.directory, [previous]);
		return { action: 'avatar' as const };
	},

	removeAvatar: ({ locals }) => {
		const previous = removeAvatar(getDb(), locals.user!.id);
		if (previous) removeStoredFiles(getConfig().uploads.directory, [previous]);
		return { action: 'removeAvatar' as const };
	}
};
