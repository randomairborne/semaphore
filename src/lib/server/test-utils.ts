import { openDb } from './db';
import { registerUser } from './auth';

export function testDb() {
	return openDb(':memory:');
}

let counter = 0;
export function makeUser(db: ReturnType<typeof openDb>, name = `user${++counter}`) {
	return registerUser(db, {
		email: `${name}@example.com`,
		handle: name,
		password: 'password123',
		displayName: name
	});
}
