import type { User } from '#lib/server/types.ts';

declare global {
	namespace App {
		interface Locals {
			user: User | null;
			sessionToken: string | null;
		}
	}
}

export {};
