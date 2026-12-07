import { mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync, backup as sqliteBackup } from 'node:sqlite';
import type { Config } from './config.ts';

// Kept free of extensionless relative imports so `node scripts/backup.ts` can load it directly.

const PREFIX = 'semaphore-';
const SUFFIX = '.db';
// semaphore-2026-12-07T12-30-05-123Z.db: an ISO timestamp with ":" and "." made filename-safe.
const NAME_RE = /^semaphore-(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z\.db$/;

export interface BackupFile {
	name: string;
	path: string;
	/** When the backup was taken (ms since epoch), from its filename. */
	takenAt: number;
}

export function backupFileName(date: Date): string {
	return `${PREFIX}${date.toISOString().replace(/[:.]/g, '-')}${SUFFIX}`;
}

/** The time encoded in a backup's filename, or null if it isn't one of ours. */
export function parseBackupTime(name: string): number | null {
	const m = NAME_RE.exec(name);
	if (!m) return null;
	const time = Date.parse(`${m[1]}T${m[2]}:${m[3]}:${m[4]}.${m[5]}Z`);
	return Number.isNaN(time) ? null : time;
}

/** Semaphore's backups in `dir`, newest first. Other files in the folder are ignored. */
export function listBackups(dir: string): BackupFile[] {
	let names: string[];
	try {
		names = readdirSync(dir);
	} catch {
		return [];
	}
	return names
		.map((name) => ({ name, path: join(dir, name), takenAt: parseBackupTime(name) }))
		.filter((b): b is BackupFile => b.takenAt !== null)
		.sort((a, b) => b.takenAt - a.takenAt);
}

/**
 * Take a consistent online backup of `db` into `dir`. Uses SQLite's backup API, so it is
 * safe while the app keeps reading and writing. The copy is written to a ".partial" file,
 * integrity-checked, then renamed into place, so a crash never leaves a half-written backup
 * that looks complete. Returns the backup's path.
 */
export async function createBackup(db: DatabaseSync, dir: string, now = new Date()): Promise<string> {
	mkdirSync(dir, { recursive: true });
	const finalPath = join(dir, backupFileName(now));
	const partialPath = `${finalPath}.partial`;
	try {
		await sqliteBackup(db, partialPath);
		const copy = new DatabaseSync(partialPath);
		try {
			// The backup inherits the live database's WAL mode. Switch it to a rollback journal
			// so the backup is one self-contained file: no -wal/-shm side files now, and none
			// created later when someone opens it to inspect or restore it.
			copy.exec('PRAGMA journal_mode = DELETE');
			const { quick_check } = copy.prepare('PRAGMA quick_check').get() as { quick_check: string };
			if (quick_check !== 'ok') throw new Error(`backup failed its integrity check: ${quick_check}`);
		} finally {
			copy.close();
		}
		renameSync(partialPath, finalPath);
		return finalPath;
	} catch (err) {
		for (const path of [partialPath, `${partialPath}-wal`, `${partialPath}-shm`]) rmSync(path, { force: true });
		throw err;
	}
}

/** Delete all but the newest `keep` backups (0 keeps everything). Returns the deleted paths. */
export function pruneBackups(dir: string, keep: number): string[] {
	if (keep <= 0) return [];
	const stale = listBackups(dir).slice(keep);
	for (const b of stale) rmSync(b.path, { force: true });
	return stale.map((b) => b.path);
}

/** True if there is no backup yet, or the newest is at least `intervalMs` old. */
export function isBackupDue(dir: string, intervalMs: number, now = Date.now()): boolean {
	const [newest] = listBackups(dir);
	return !newest || now - newest.takenAt >= intervalMs;
}

type Logger = Pick<Console, 'info' | 'error'>;

/**
 * Back up on a schedule. Whether a backup is due is judged from the newest file in the
 * backup folder, so restarting the server neither skips nor repeats a backup.
 * `tick` is exposed for tests and runs one due-check (and backup, if due).
 */
export function startBackupSchedule(
	getDb: () => DatabaseSync,
	config: Config['backup'],
	log: Logger = console
): {
	/** Stop scheduling backups; resolves once any backup already under way has finished. */
	stop: () => Promise<void>;
	tick: () => Promise<string | null>;
	firstRun: Promise<string | null>;
} {
	const intervalMs = config.intervalHours * 60 * 60 * 1000;
	let running: Promise<string | null> | null = null;
	let stopped = false;

	async function backUp(): Promise<string | null> {
		try {
			const path = await createBackup(getDb(), config.directory);
			const pruned = pruneBackups(config.directory, config.keep);
			log.info(`[backup] wrote ${path}${pruned.length ? `; removed ${pruned.length} old backup(s)` : ''}`);
			return path;
		} catch (err) {
			log.error('[backup] failed:', err);
			return null;
		}
	}

	async function tick(): Promise<string | null> {
		if (stopped || running || !isBackupDue(config.directory, intervalMs)) return null;
		running = backUp();
		try {
			return await running;
		} finally {
			running = null;
		}
	}

	// Check often enough to be roughly on time, but no more than every 15 minutes.
	const timer = setInterval(tick, Math.min(intervalMs, 15 * 60 * 1000));
	timer.unref?.();
	const firstRun = tick(); // back up straight away if one is due
	return {
		async stop() {
			stopped = true;
			clearInterval(timer);
			await running; // don't close the database under a backup that's half written
		},
		tick,
		firstRun
	};
}
