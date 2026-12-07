import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import {
	backupFileName,
	createBackup,
	isBackupDue,
	listBackups,
	parseBackupTime,
	pruneBackups,
	startBackupSchedule
} from './backup';
import { openDb } from './db';
import { makeUser } from './test-utils';

const HOUR = 60 * 60 * 1000;
let dir: string | undefined;
afterEach(() => {
	if (dir) rmSync(dir, { recursive: true, force: true });
	dir = undefined;
});

/** A live database in a temp folder, plus the path its backups go to (not yet created). */
function fresh() {
	const root = mkdtempSync(join(tmpdir(), 'backup-'));
	dir = root;
	const db = openDb(join(root, 'live.db'));
	return { db, root, backups: join(root, 'backups') };
}

/** Like fresh(), with the backup folder already created. */
function freshWithFolder() {
	const ctx = fresh();
	mkdirSync(ctx.backups);
	return ctx;
}

/** Create an empty, correctly named backup file at a given time. */
const fake = (backups: string, at: number) => {
	const path = join(backups, backupFileName(new Date(at)));
	writeFileSync(path, '');
	return path;
};

describe('backup file names', () => {
	it('round-trip the time they were taken', () => {
		const at = Date.UTC(2026, 11, 7, 12, 30, 5, 123);
		const name = backupFileName(new Date(at));
		expect(name).toBe('semaphore-2026-12-07T12-30-05-123Z.db');
		expect(parseBackupTime(name)).toBe(at);
	});
	it.each(['chat.db', 'semaphore-2026-12-07.db', 'semaphore-2026-12-07T12-30-05-123Z.db.partial', 'notes.txt'])(
		'does not treat %j as a backup',
		(name) => expect(parseBackupTime(name)).toBeNull()
	);
});

describe('createBackup', () => {
	it('writes a complete, readable copy of the database', async () => {
		const { db, backups } = fresh();
		makeUser(db, 'backup_alice');
		const path = await createBackup(db, backups, new Date(Date.UTC(2026, 0, 1)));

		expect(path).toBe(join(backups, 'semaphore-2026-01-01T00-00-00-000Z.db'));
		const copy = new DatabaseSync(path, { readOnly: true });
		expect(copy.prepare('SELECT handle FROM users').all()).toEqual([{ handle: 'backup_alice' }]);
		expect(copy.prepare('PRAGMA user_version').get()).toEqual(db.prepare('PRAGMA user_version').get());
		copy.close();
		// Exactly one file: no ".partial" and no orphaned -wal/-shm side files.
		expect(readdirSync(backups)).toEqual(['semaphore-2026-01-01T00-00-00-000Z.db']);
	});
	it('writes self-contained backups (rollback journal, not WAL)', async () => {
		const { db, backups } = fresh();
		const path = await createBackup(db, backups);
		const copy = new DatabaseSync(path, { readOnly: true });
		expect(copy.prepare('PRAGMA journal_mode').get()).toEqual({ journal_mode: 'delete' });
		copy.close();
		expect(readdirSync(backups)).toHaveLength(1); // opening it read-only made no side files
	});
	it('captures writes made after the previous backup', async () => {
		const { db, backups } = fresh();
		await createBackup(db, backups, new Date(1_000));
		makeUser(db, 'later_user');
		const second = await createBackup(db, backups, new Date(2_000));
		const copy = new DatabaseSync(second, { readOnly: true });
		expect(copy.prepare('SELECT COUNT(*) AS n FROM users').get()).toEqual({ n: 1 });
		copy.close();
	});
	it("uses SQLite's backup API, so it includes data still only in the WAL", async () => {
		const { db, root, backups } = fresh();
		db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); // schema into the main file...
		db.exec('PRAGMA wal_autocheckpoint = 0'); // ...but keep new writes in the -wal file only
		makeUser(db, 'only_in_wal');

		// A naive file copy of the main database file misses the un-checkpointed rows...
		const naive = join(root, 'naive-copy.db');
		copyFileSync(join(root, 'live.db'), naive);
		const naiveDb = new DatabaseSync(naive, { readOnly: true });
		expect(naiveDb.prepare("SELECT COUNT(*) AS n FROM users WHERE handle = 'only_in_wal'").get()).toEqual({ n: 0 });
		naiveDb.close();

		// ...while the backup, taken through SQLite's Online Backup API, has them.
		const path = await createBackup(db, backups);
		const copy = new DatabaseSync(path, { readOnly: true });
		expect(copy.prepare("SELECT COUNT(*) AS n FROM users WHERE handle = 'only_in_wal'").get()).toEqual({ n: 1 });
		copy.close();
	});
	it('creates the backup folder if needed', async () => {
		const { db, root } = fresh();
		const nested = join(root, 'a', 'b', 'c');
		await createBackup(db, nested);
		expect(listBackups(nested)).toHaveLength(1);
	});
	it('leaves nothing behind when the backup fails', async () => {
		const { db, backups } = fresh();
		db.close(); // backing up a closed database fails
		await expect(createBackup(db, backups)).rejects.toThrow();
		expect(existsSync(backups) ? readdirSync(backups) : []).toEqual([]);
	});
});

describe('listBackups / pruneBackups', () => {
	it('treats a missing folder as having no backups', () => {
		const { backups } = fresh();
		expect(listBackups(backups)).toEqual([]);
	});
	it('lists only our backups, newest first', () => {
		const { backups } = freshWithFolder();
		const old = fake(backups, 1_000);
		const mid = fake(backups, 2_000);
		const newest = fake(backups, 3_000);
		writeFileSync(join(backups, 'README.txt'), 'not a backup');
		expect(listBackups(backups).map((b) => b.path)).toEqual([newest, mid, old]);
	});
	it('keeps the newest N and never touches other files', () => {
		const { backups } = freshWithFolder();
		const paths = [1, 2, 3, 4, 5].map((n) => fake(backups, n * 1000));
		writeFileSync(join(backups, 'keep-me.db'), '');
		expect(pruneBackups(backups, 2).sort()).toEqual(paths.slice(0, 3).sort());
		expect(listBackups(backups).map((b) => b.path)).toEqual([paths[4], paths[3]]);
		expect(existsSync(join(backups, 'keep-me.db'))).toBe(true);
	});
	it('keeps everything when keep is 0', () => {
		const { backups } = freshWithFolder();
		[1, 2, 3].forEach((n) => fake(backups, n * 1000));
		expect(pruneBackups(backups, 0)).toEqual([]);
		expect(listBackups(backups)).toHaveLength(3);
	});
});

describe('isBackupDue', () => {
	it('is due when there are no backups yet', () => {
		const { backups } = fresh();
		expect(isBackupDue(backups, 24 * HOUR)).toBe(true);
	});
	it('is due only once the newest backup is old enough', () => {
		const { backups } = freshWithFolder();
		const now = 100 * HOUR;
		fake(backups, now - 30 * HOUR);
		fake(backups, now - 2 * HOUR);
		expect(isBackupDue(backups, 24 * HOUR, now)).toBe(false);
		expect(isBackupDue(backups, 2 * HOUR, now)).toBe(true);
	});
});

describe('startBackupSchedule', () => {
	const quiet = { info: () => {}, error: () => {} };

	it('backs up when due, then waits for the interval', async () => {
		const { db, backups } = fresh();
		const schedule = startBackupSchedule(() => db, { enabled: true, directory: backups, intervalHours: 24, keep: 3 }, quiet);
		try {
			await schedule.firstRun; // the backup taken at startup
			expect(listBackups(backups)).toHaveLength(1);
			expect(await schedule.tick()).toBeNull(); // not due again yet
			expect(listBackups(backups)).toHaveLength(1);
		} finally {
			schedule.stop();
		}
	});
	it('stopping waits for a backup that is under way, then takes no more', async () => {
		const { db, backups } = fresh();
		const schedule = startBackupSchedule(() => db, { enabled: true, directory: backups, intervalHours: 24, keep: 3 }, quiet);
		// firstRun is in flight: stop must not resolve before it has been written.
		await schedule.stop();
		expect(listBackups(backups)).toHaveLength(1);
		expect(await schedule.firstRun).toMatch(/semaphore-.*\.db$/);
		rmSync(backups, { recursive: true, force: true }); // due again…
		expect(await schedule.tick()).toBeNull(); // …but stopped
	});
	it('prunes to the configured number after each backup', async () => {
		const { db, backups } = freshWithFolder();
		[1, 2, 3].forEach((n) => fake(backups, n * 1000)); // old, so a backup is due
		const schedule = startBackupSchedule(() => db, { enabled: true, directory: backups, intervalHours: 1, keep: 2 }, quiet);
		try {
			await schedule.firstRun;
			const left = listBackups(backups);
			expect(left).toHaveLength(2);
			expect(left[0].takenAt).toBeGreaterThan(Date.now() - 60_000); // the new one survived
		} finally {
			schedule.stop();
		}
	});
	it('logs failures instead of crashing the server', async () => {
		const { db, backups } = fresh();
		db.close();
		const errors: unknown[] = [];
		const schedule = startBackupSchedule(
			() => db,
			{ enabled: true, directory: backups, intervalHours: 1, keep: 2 },
			{ info: () => {}, error: (...a: unknown[]) => errors.push(a) }
		);
		try {
			expect(await schedule.firstRun).toBeNull();
			expect(errors).toHaveLength(1);
			expect(await schedule.tick()).toBeNull();
		} finally {
			schedule.stop();
		}
	});
});
