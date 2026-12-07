/**
 * What anyone may know about another user. This is the ONLY shape used to describe
 * someone other than the logged-in user; it deliberately has no email.
 */
export interface PublicUser {
	id: number;
	handle: string;
	displayName: string;
	/** Their profile picture's stored name (served at /avatars/<name>), or null for initials. */
	avatar: string | null;
}

/** The logged-in user's own account. Never return this for anyone else. */
export interface Account extends PublicUser {
	email: string;
}

/** Domain error carrying an HTTP status; translated to `fail`/`error` at the route boundary. */
export class ChatError extends Error {
	constructor(
		public status: number,
		message: string
	) {
		super(message);
		this.name = 'ChatError';
	}
}
