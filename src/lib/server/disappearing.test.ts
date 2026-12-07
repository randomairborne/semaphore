import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { deleteAccount, exportAccount } from './account';
import {
	createGroup,
	getAttachmentForUser,
	getChannelForMember,
	inviteToGroup,
	listChannels,
	listConversations,
	listDirectMessages,
	listMessages,
	postMessage,
	respondToInvite,
	sendDirectMessage
} from './chat';
import { deleteExpiredMessages, setChannelDisappearAfter, setDmDisappearAfter, startExpirySweeper } from './disappearing';
import type { DB } from './db';
import { getChannelPin, pinMessage } from './pins';
import { makeUser, testDb } from './test-utils';
import type { StoredUpload } from './uploads';

const status = (n: number) => expect.objectContaining({ status: n });
const HOUR = 3600;

/** ada created "Crew" (with #general); bob is a member; carol isn't. */
function setup() {
	const db = testDb();
	const ada = makeUser(db, 'ada');
	const bob = makeUser(db, 'bob');
	const carol = makeUser(db, 'carol');
	const group = createGroup(db, ada.id, 'Crew');
	respondToInvite(db, bob.id, inviteToGroup(db, ada.id, group.id, 'bob').inviteId, true);
	const [general] = listChannels(db, group.id, ada.id);
	// Start the DM tests from an empty conversation (the invite above was sent as a DM).
	db.exec('DELETE FROM direct_messages');
	return { db, ada, bob, carol, group, general };
}

/** Make a message look as if it expired a moment ago. */
function expire(db: DB, table: 'messages' | 'direct_messages', id: number) {
	db.prepare(`UPDATE ${table} SET expires_at = ? WHERE id = ?`).run(Date.now() - 1, id);
}

const upload = (storedName: string): StoredUpload => ({
	storedName,
	originalName: 'note.txt',
	mimeType: 'text/plain',
	size: 3
});

afterEach(() => vi.useRealTimers());

describe('channel setting', () => {
	it('starts off; the group creator sets and clears it', () => {
		const { db, ada, group, general } = setup();
		expect(general.disappearAfter).toBeNull();
		expect(setChannelDisappearAfter(db, ada.id, group.id, general.id, HOUR).disappearAfter).toBe(HOUR);
		expect(getChannelForMember(db, group.id, general.id, ada.id).disappearAfter).toBe(HOUR);
		expect(setChannelDisappearAfter(db, ada.id, group.id, general.id, null).disappearAfter).toBeNull();
	});

	it('members are refused (403) and outsiders get 404', () => {
		const { db, bob, carol, group, general } = setup();
		expect(() => setChannelDisappearAfter(db, bob.id, group.id, general.id, HOUR)).toThrow(status(403));
		expect(() => setChannelDisappearAfter(db, carol.id, group.id, general.id, HOUR)).toThrow(status(404));
		expect(getChannelForMember(db, group.id, general.id, bob.id).disappearAfter).toBeNull();
	});

	it('gives new messages an expiry; it applies only to messages sent after the change', () => {
		const { db, ada, bob, group, general } = setup();
		postMessage(db, bob.id, group.id, general.id, 'kept');
		setChannelDisappearAfter(db, ada.id, group.id, general.id, HOUR);
		postMessage(db, bob.id, group.id, general.id, 'fleeting');
		setChannelDisappearAfter(db, ada.id, group.id, general.id, null);
		postMessage(db, bob.id, group.id, general.id, 'kept again');
		const [kept, fleeting, keptAgain] = listMessages(db, group.id, general.id, bob.id);
		expect([kept.body, kept.expiresAt]).toEqual(['kept', null]);
		expect([fleeting.body, fleeting.expiresAt]).toEqual(['fleeting', fleeting.createdAt + HOUR * 1000]);
		expect([keptAgain.body, keptAgain.expiresAt]).toEqual(['kept again', null]);
	});
});

describe('DM setting', () => {
	it('either person sets it, for both; it is stored once per pair', () => {
		const { db, ada, bob } = setup();
		sendDirectMessage(db, ada.id, bob.id, 'before');
		expect(listDirectMessages(db, ada.id, bob.id).disappearAfter).toBeNull();
		expect(setDmDisappearAfter(db, bob.id, ada.id, HOUR)).toMatchObject({ id: bob.id, displayName: 'bob' });
		expect(listDirectMessages(db, ada.id, bob.id).disappearAfter).toBe(HOUR);
		expect(listDirectMessages(db, bob.id, ada.id).disappearAfter).toBe(HOUR);
		setDmDisappearAfter(db, ada.id, bob.id, 86400);
		expect(listDirectMessages(db, bob.id, ada.id).disappearAfter).toBe(86400);
		expect(db.prepare('SELECT COUNT(*) AS n FROM dm_settings').get()).toEqual({ n: 1 });
	});

	it("doesn't touch other conversations", () => {
		const { db, ada, bob, carol } = setup();
		setDmDisappearAfter(db, ada.id, bob.id, HOUR);
		expect(listDirectMessages(db, ada.id, carol.id).disappearAfter).toBeNull();
		sendDirectMessage(db, ada.id, carol.id, 'hi');
		expect(listDirectMessages(db, ada.id, carol.id).messages[0].expiresAt).toBeNull();
	});

	it('gives new DMs (both ways) an expiry, but not ones sent before', () => {
		const { db, ada, bob } = setup();
		sendDirectMessage(db, ada.id, bob.id, 'old');
		setDmDisappearAfter(db, ada.id, bob.id, HOUR);
		sendDirectMessage(db, ada.id, bob.id, 'new from ada');
		sendDirectMessage(db, bob.id, ada.id, 'new from bob');
		const [old, a, b] = listDirectMessages(db, bob.id, ada.id).messages;
		expect(old.expiresAt).toBeNull();
		expect(a.expiresAt).toBe(a.createdAt + HOUR * 1000);
		expect(b.expiresAt).toBe(b.createdAt + HOUR * 1000);
	});

	it('refuses yourself, unknown people and deleted accounts', () => {
		const { db, ada, bob } = setup();
		expect(() => setDmDisappearAfter(db, ada.id, ada.id, HOUR)).toThrow(status(400));
		expect(() => setDmDisappearAfter(db, ada.id, 9999, HOUR)).toThrow(status(404));
		deleteAccount(db, bob.id);
		expect(() => setDmDisappearAfter(db, ada.id, bob.id, HOUR)).toThrow(status(410));
	});
});

describe('expired messages are never shown', () => {
	it('in a channel, its pin, and its files', () => {
		const { db, ada, bob, group, general } = setup();
		const kept = postMessage(db, bob.id, group.id, general.id, 'kept');
		const gone = postMessage(db, bob.id, group.id, general.id, 'gone', [upload('a'.repeat(32))]);
		const fileId = (db.prepare('SELECT id FROM attachments').get() as { id: number }).id;
		pinMessage(db, ada.id, group.id, general.id, gone);
		expire(db, 'messages', gone);
		expect(listMessages(db, group.id, general.id, bob.id).map((m) => m.id)).toEqual([kept]);
		expect(getChannelPin(db, general.id)).toBeNull();
		expect(() => getAttachmentForUser(db, fileId, bob.id)).toThrow(status(404));
	});

	it('in a DM conversation, the conversation list, and DM files', () => {
		const { db, ada, bob } = setup();
		sendDirectMessage(db, ada.id, bob.id, 'still here');
		const gone = sendDirectMessage(db, bob.id, ada.id, 'gone', [upload('b'.repeat(32))]);
		const fileId = (db.prepare('SELECT id FROM attachments').get() as { id: number }).id;
		expire(db, 'direct_messages', gone);
		expect(listDirectMessages(db, ada.id, bob.id).messages.map((m) => m.body)).toEqual(['still here']);
		// The conversation list previews the latest message that's still there.
		expect(listConversations(db, ada.id)[0].lastMessage.preview).toBe('still here');
		expect(() => getAttachmentForUser(db, fileId, ada.id)).toThrow(status(404));
	});

	it('a conversation whose messages have all gone drops out of the list', () => {
		const { db, ada, bob } = setup();
		expire(db, 'direct_messages', sendDirectMessage(db, ada.id, bob.id, 'gone'));
		expect(listConversations(db, ada.id)).toEqual([]);
	});

	it('in a data export', () => {
		const { db, ada, bob, group, general } = setup();
		const dir = mkdtempSync(join(tmpdir(), 'disappear-export-'));
		try {
			postMessage(db, bob.id, group.id, general.id, '@ada kept');
			expire(db, 'messages', postMessage(db, bob.id, group.id, general.id, '@ada gone'));
			expire(db, 'direct_messages', sendDirectMessage(db, bob.id, ada.id, 'gone dm'));
			const bobs = exportAccount(db, bob.id, dir);
			expect(bobs.channelMessages.map((m) => m.body)).toEqual(['@ada kept']);
			expect(bobs.directMessages).toEqual([]);
			expect(exportAccount(db, ada.id, dir).mentions).toHaveLength(1);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});

describe('deleteExpiredMessages', () => {
	it('deletes expired channel and direct messages with their attachments, mentions and pins', () => {
		const { db, ada, bob, group, general } = setup();
		const kept = postMessage(db, bob.id, group.id, general.id, 'kept', [upload('c'.repeat(32))]);
		const gone = postMessage(db, bob.id, group.id, general.id, '@ada gone', [upload('d'.repeat(32))]);
		const goneDm = sendDirectMessage(db, ada.id, bob.id, 'gone', [upload('e'.repeat(32))]);
		sendDirectMessage(db, ada.id, bob.id, 'kept dm');
		pinMessage(db, ada.id, group.id, general.id, gone);
		expire(db, 'messages', gone);
		expire(db, 'direct_messages', goneDm);

		const { files, deleted } = deleteExpiredMessages(db);
		expect(deleted).toBe(2);
		expect(files.sort()).toEqual(['d'.repeat(32), 'e'.repeat(32)]);
		expect(db.prepare('SELECT id FROM messages').all()).toEqual([{ id: kept }]);
		expect(db.prepare('SELECT body FROM direct_messages').all()).toEqual([{ body: 'kept dm' }]);
		expect(db.prepare('SELECT stored_name FROM attachments').all()).toEqual([{ stored_name: 'c'.repeat(32) }]);
		expect(db.prepare('SELECT COUNT(*) AS n FROM mentions').get()).toEqual({ n: 0 });
		expect(db.prepare('SELECT COUNT(*) AS n FROM channel_pins').get()).toEqual({ n: 0 });
	});

	it('leaves messages that are not due yet, and kept ones', () => {
		const { db, ada, bob, group, general } = setup();
		setChannelDisappearAfter(db, ada.id, group.id, general.id, HOUR);
		postMessage(db, bob.id, group.id, general.id, 'later');
		expect(deleteExpiredMessages(db)).toEqual({ files: [], deleted: 0 });
		expect(deleteExpiredMessages(db, Date.now() + HOUR * 1000 + 1).deleted).toBe(1);
	});
});

describe('startExpirySweeper', () => {
	it('sweeps straight away and then on its interval, removing files from disk', () => {
		vi.useFakeTimers();
		const { db, bob, group, general } = setup();
		const dir = mkdtempSync(join(tmpdir(), 'disappear-sweep-'));
		const log = { info: vi.fn(), error: vi.fn() };
		try {
			const name = 'f'.repeat(32);
			writeFileSync(join(dir, name), 'hi!');
			expire(db, 'messages', postMessage(db, bob.id, group.id, general.id, '', [upload(name)]));
			const sweeper = startExpirySweeper(() => db, dir, 1000, log);
			expect(readdirSync(dir)).toEqual([]);
			expect(log.info).toHaveBeenCalledWith('[disappearing] deleted 1 expired message(s)');

			expire(db, 'messages', postMessage(db, bob.id, group.id, general.id, 'next'));
			vi.advanceTimersByTime(1000);
			expect(db.prepare('SELECT COUNT(*) AS n FROM messages').get()).toEqual({ n: 0 });
			expect(log.info).toHaveBeenCalledTimes(2);

			sweeper.stop();
			expire(db, 'messages', postMessage(db, bob.id, group.id, general.id, 'after stop'));
			vi.advanceTimersByTime(5000);
			expect(db.prepare('SELECT COUNT(*) AS n FROM messages').get()).toEqual({ n: 1 });
			expect(log.error).not.toHaveBeenCalled();
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it('logs a failed sweep instead of throwing, and keeps going', () => {
		vi.useFakeTimers();
		const log = { info: vi.fn(), error: vi.fn() };
		const getDb = vi.fn(() => {
			throw new Error('database is closed');
		});
		const sweeper = startExpirySweeper(getDb, '/nonexistent', 1000, log);
		vi.advanceTimersByTime(1000);
		expect(log.error).toHaveBeenCalledTimes(2);
		expect(log.error).toHaveBeenCalledWith('[disappearing] sweep failed:', expect.any(Error));
		sweeper.stop();
		expect(existsSync('/nonexistent')).toBe(false);
	});
});
