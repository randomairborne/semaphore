export interface User {
	id: number;
	email: string;
	displayName: string;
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
