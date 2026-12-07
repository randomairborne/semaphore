import { mkdtempSync, rmSync, utimesSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findPublicUserById, validateSession, createSession } from './auth';
import { MAX_AVATAR_BYTES, avatarHeaders, getAvatar, removeAvatar, setAvatar } from './avatars';
import { createGroup, listChannels, listMembers, listMessages, postMessage } from './chat';
import { makeUser, testDb } from './test-utils';
import { sweepOrphanUploads, type StoredUpload } from './uploads';

const image = (n: number, over: Partial<StoredUpload> = {}): StoredUpload => ({
	storedName: n.toString(16).padStart(32, '0'),
	originalName: 'me.png',
	mimeType: 'image/png',
	size: 1000,
	...over
});

describe('setAvatar / removeAvatar', () => {
	it('sets a picture, returning the one it replaced so it can be deleted', () => {
		const db = testDb();
		const ada = makeUser(db, 'ada');
		expect(setAvatar(db, ada.id, image(1))).toBeNull();
		expect(setAvatar(db, ada.id, image(2))).toBe(image(1).storedName);
		expect(findPublicUserById(db, ada.id)?.avatar).toBe(image(2).storedName);
		expect(removeAvatar(db, ada.id)).toBe(image(2).storedName);
		expect(findPublicUserById(db, ada.id)?.avatar).toBeNull();
		expect(removeAvatar(db, ada.id)).toBeNull(); // nothing to remove
	});

	it.each([['application/octet-stream'], ['image/svg+xml'], ['text/html']])('refuses %s (only inline-safe images)', (type) => {
		const db = testDb();
		const ada = makeUser(db, 'ada');
		expect(() => setAvatar(db, ada.id, image(1, { mimeType: type }))).toThrow(expect.objectContaining({ status: 400 }));
		expect(findPublicUserById(db, ada.id)?.avatar).toBeNull();
	});

	it('refuses pictures over the size limit', () => {
		const db = testDb();
		const ada = makeUser(db, 'ada');
		expect(() => setAvatar(db, ada.id, image(1, { size: MAX_AVATAR_BYTES + 1 }))).toThrow(expect.objectContaining({ status: 413 }));
	});

	it('404s for an unknown account', () => {
		expect(() => setAvatar(testDb(), 999, image(1))).toThrow(expect.objectContaining({ status: 404 }));
	});
});

describe('the picture appears wherever the person does', () => {
	it('in their own session, public lookups, member lists and message authors', () => {
		const db = testDb();
		const ada = makeUser(db, 'ada');
		setAvatar(db, ada.id, image(7));
		const name = image(7).storedName;
		expect(validateSession(db, createSession(db, ada.id))?.avatar).toBe(name);
		const group = createGroup(db, ada.id, 'Crew');
		expect(listMembers(db, group.id, ada.id)[0].avatar).toBe(name);
		const [general] = listChannels(db, group.id, ada.id);
		postMessage(db, ada.id, group.id, general.id, 'hi');
		expect(listMessages(db, group.id, general.id, ada.id)[0].author.avatar).toBe(name);
	});
});

describe('getAvatar', () => {
	it("finds someone's current picture, with its type", () => {
		const db = testDb();
		const ada = makeUser(db, 'ada');
		setAvatar(db, ada.id, image(1, { mimeType: 'image/webp' }));
		expect(getAvatar(db, image(1).storedName)).toEqual({ storedName: image(1).storedName, mimeType: 'image/webp' });
	});

	it('404s for replaced pictures, unknown names and anything not shaped like a stored name', () => {
		const db = testDb();
		const ada = makeUser(db, 'ada');
		setAvatar(db, ada.id, image(1));
		setAvatar(db, ada.id, image(2));
		for (const name of [image(1).storedName, image(99).storedName, '../config.toml', 'A'.repeat(32), '']) {
			expect(() => getAvatar(db, name)).toThrow(expect.objectContaining({ status: 404 }));
		}
	});
});

describe('avatarHeaders', () => {
	it('serves the image inline, safely, and cacheable forever (names never change)', () => {
		expect(avatarHeaders('image/png', 1234)).toEqual({
			'content-type': 'image/png',
			'content-length': '1234',
			'x-content-type-options': 'nosniff',
			'content-security-policy': "default-src 'none'; sandbox",
			'cache-control': 'private, max-age=31536000, immutable'
		});
	});
});

describe('orphan sweep', () => {
	it('keeps profile pictures (they are not attachments)', () => {
		const db = testDb();
		const ada = makeUser(db, 'ada');
		const dir = mkdtempSync(join(tmpdir(), 'avatar-sweep-'));
		try {
			const kept = join(dir, image(1).storedName);
			const orphan = join(dir, image(2).storedName);
			writeFileSync(kept, 'x');
			writeFileSync(orphan, 'x');
			const old = (Date.now() - 2 * 60 * 60 * 1000) / 1000;
			utimesSync(kept, old, old);
			utimesSync(orphan, old, old);
			setAvatar(db, ada.id, image(1));
			expect(sweepOrphanUploads(db, dir)).toEqual([image(2).storedName]);
			expect(existsSync(kept)).toBe(true);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
