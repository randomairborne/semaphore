import { DATABASE_PATH } from '$app/env/private';
import { openDb, type DB } from './db';

let db: DB | undefined;

/** Lazily-opened app-wide database handle. */
export function getDb(): DB {
	db ??= openDb(DATABASE_PATH);
	return db;
}
