import type { Account } from '#lib/server/types.ts';

declare global {
	namespace App {
		interface Locals {
			user: Account | null;
			sessionToken: string | null;
		}
	}
}

export {};
