import { fail, redirect } from '@sveltejs/kit';
import { deleteAccount } from '#lib/server/account.ts';
import { SESSION_COOKIE, updateProfile } from '#lib/server/auth.ts';
import { attemptLogin } from '#lib/server/login.ts';
import { MAX_AVATAR_BYTES, removeAvatar, setAvatar } from '#lib/server/avatars.ts';
import { failFrom, formString } from '#lib/server/http.ts';
import { getConfig, getDb, getLoginLimiters } from '#lib/server/instance.ts';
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
	},

	/**
	 * Delete the account, after re-checking the password (through the login limiter, so this can't
	 * be used to guess it). Their messages stay as "Deleted user"; see account.ts.
	 */
	deleteAccount: async ({ request, locals, cookies, getClientAddress }) => {
		const user = locals.user!;
		const password = formString(await request.formData(), 'password');
		const check = await attemptLogin(getDb(), getLoginLimiters(), { email: user.email, password, address: getClientAddress() });
		if (!check.ok || check.account.id !== user.id) {
			const error = check.ok || check.status === 400 ? 'That password isn’t right.' : check.error;
			return fail(check.ok ? 400 : check.status, { action: 'deleteAccount' as const, error });
		}
		let files: string[];
		try {
			files = deleteAccount(getDb(), user.id);
		} catch (err) {
			return failFrom(err, { action: 'deleteAccount' });
		}
		removeStoredFiles(getConfig().uploads.directory, files);
		cookies.delete(SESSION_COOKIE, { path: '/' });
		redirect(303, '/?deleted=1');
	}
};
