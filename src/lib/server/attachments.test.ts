import { describe, expect, it } from 'vitest';
import {
	MAX_ATTACHMENTS_PER_MESSAGE,
	createChannel,
	createGroup,
	deleteChannel,
	deleteGroup,
	getAttachmentForMember,
	getChannelForMember,
	inviteToGroup,
	listChannels,
	listMessages,
	postMessage,
	removeMember,
	respondToInvite,
	setChannelUploads
} from './chat';
import type { StoredUpload } from './uploads';
import { makeUser, testDb } from './test-utils';

const status = (n: number) => expect.objectContaining({ status: n });

let n = 0;
/** A StoredUpload as saveUpload would return it (the file itself isn't needed here). */
const upload = (over: Partial<StoredUpload> = {}): StoredUpload => ({
	storedName: (++n).toString(16).padStart(32, '0'),
	originalName: 'notes.txt',
	mimeType: 'application/octet-stream',
	size: 42,
	...over
});

function setup() {
	const db = testDb();
	const alice = makeUser(db, 'att_alice'); // group creator
	const bob = makeUser(db, 'att_bob'); // member
	const carol = makeUser(db, 'att_carol'); // outsider
	const group = createGroup(db, alice.id, 'Book Club');
	respondToInvite(db, bob.id, inviteToGroup(db, alice.id, group.id, 'att_bob').inviteId, true);
	const [general] = listChannels(db, group.id, alice.id);
	return { db, alice, bob, carol, group, general };
}

describe('posting files', () => {
	it('attaches files to a message, listing them with name, size and whether to show inline', () => {
		const { db, bob, group, general } = setup();
		postMessage(db, bob.id, group.id, general.id, 'two files', [
			upload({ originalName: 'cat.png', mimeType: 'image/png', size: 100 }),
			upload({ originalName: 'plan.pdf', size: 2048 })
		]);
		const [msg] = listMessages(db, group.id, general.id, bob.id);
		expect(msg.body).toBe('two files');
		expect(msg.attachments.map(({ name, size, isImage }) => ({ name, size, isImage }))).toEqual([
			{ name: 'cat.png', size: 100, isImage: true },
			{ name: 'plan.pdf', size: 2048, isImage: false }
		]);
	});

	it('allows a message that is only a file, but not one that is neither', () => {
		const { db, bob, group, general } = setup();
		expect(() => postMessage(db, bob.id, group.id, general.id, '   ', [upload()])).not.toThrow();
		expect(listMessages(db, group.id, general.id, bob.id)[0].body).toBe('');
		expect(() => postMessage(db, bob.id, group.id, general.id, '   ', [])).toThrow(status(400));
	});

	it('lists messages without files with an empty attachment list', () => {
		const { db, bob, group, general } = setup();
		postMessage(db, bob.id, group.id, general.id, 'just text');
		expect(listMessages(db, group.id, general.id, bob.id)[0].attachments).toEqual([]);
	});

	it(`caps a message at ${MAX_ATTACHMENTS_PER_MESSAGE} files`, () => {
		const { db, bob, group, general } = setup();
		const files = Array.from({ length: MAX_ATTACHMENTS_PER_MESSAGE + 1 }, () => upload());
		expect(() => postMessage(db, bob.id, group.id, general.id, 'x', files)).toThrow(status(400));
	});

	it('keeps attachments with the right message', () => {
		const { db, bob, group, general } = setup();
		postMessage(db, bob.id, group.id, general.id, 'first', [upload({ originalName: 'a.txt' })]);
		postMessage(db, bob.id, group.id, general.id, 'second');
		postMessage(db, bob.id, group.id, general.id, 'third', [upload({ originalName: 'c.txt' })]);
		const msgs = listMessages(db, group.id, general.id, bob.id);
		expect(msgs.map((m) => m.attachments.map((a) => a.name))).toEqual([['a.txt'], [], ['c.txt']]);
	});
});

describe('turning uploads off per channel', () => {
	it('channels start with uploads on', () => {
		const { db, alice, group, general } = setup();
		expect(general.uploadsEnabled).toBe(true);
		expect(createChannel(db, alice.id, group.id, 'new').uploadsEnabled).toBe(true);
	});

	it('the group creator can turn them off and on again', () => {
		const { db, alice, bob, group, general } = setup();
		expect(setChannelUploads(db, alice.id, group.id, general.id, false).uploadsEnabled).toBe(false);
		expect(getChannelForMember(db, group.id, general.id, bob.id).uploadsEnabled).toBe(false);
		expect(() => postMessage(db, bob.id, group.id, general.id, 'x', [upload()])).toThrow(
			expect.objectContaining({ status: 403, message: 'File uploads are turned off in #general.' })
		);
		expect(() => postMessage(db, bob.id, group.id, general.id, 'text still works')).not.toThrow();
		setChannelUploads(db, alice.id, group.id, general.id, true);
		expect(() => postMessage(db, bob.id, group.id, general.id, 'x', [upload()])).not.toThrow();
	});

	it('only affects that channel', () => {
		const { db, alice, bob, group, general } = setup();
		const other = createChannel(db, alice.id, group.id, 'other');
		setChannelUploads(db, alice.id, group.id, general.id, false);
		expect(() => postMessage(db, bob.id, group.id, other.id, 'x', [upload()])).not.toThrow();
	});

	it('keeps files posted before uploads were turned off', () => {
		const { db, alice, bob, group, general } = setup();
		postMessage(db, bob.id, group.id, general.id, 'x', [upload()]);
		setChannelUploads(db, alice.id, group.id, general.id, false);
		expect(listMessages(db, group.id, general.id, bob.id)[0].attachments).toHaveLength(1);
	});

	it('only the group creator can change it', () => {
		const { db, bob, carol, group, general } = setup();
		expect(() => setChannelUploads(db, bob.id, group.id, general.id, false)).toThrow(status(403));
		expect(() => setChannelUploads(db, carol.id, group.id, general.id, false)).toThrow(status(404));
	});
});

describe('getAttachmentForMember', () => {
	function withFile() {
		const ctx = setup();
		postMessage(ctx.db, ctx.bob.id, ctx.group.id, ctx.general.id, 'x', [
			upload({ storedName: 'f'.repeat(32), originalName: 'secret.pdf', size: 7 })
		]);
		const [msg] = listMessages(ctx.db, ctx.group.id, ctx.general.id, ctx.bob.id);
		return { ...ctx, attachmentId: msg.attachments[0].id };
	}

	it('gives group members the stored file details', () => {
		const { db, alice, attachmentId } = withFile();
		expect(getAttachmentForMember(db, attachmentId, alice.id)).toEqual({
			storedName: 'f'.repeat(32),
			originalName: 'secret.pdf',
			mimeType: 'application/octet-stream',
			size: 7
		});
	});

	it('hides files from non-members with the same 404 as a missing file', () => {
		const { db, carol, attachmentId } = withFile();
		expect(() => getAttachmentForMember(db, attachmentId, carol.id)).toThrow(status(404));
		expect(() => getAttachmentForMember(db, 99999, carol.id)).toThrow(status(404));
	});

	it('stops serving a removed member', () => {
		const { db, alice, bob, group, attachmentId } = withFile();
		removeMember(db, alice.id, group.id, bob.id);
		expect(() => getAttachmentForMember(db, attachmentId, bob.id)).toThrow(status(404));
	});
});

describe('deleting channels and groups', () => {
	it('deleteChannel returns the stored names of its files and removes their records', () => {
		const { db, alice, bob, group, general } = setup();
		const other = createChannel(db, alice.id, group.id, 'other');
		const inOther = upload();
		const inGeneral = upload();
		postMessage(db, bob.id, group.id, other.id, 'x', [inOther]);
		postMessage(db, bob.id, group.id, general.id, 'y', [inGeneral]);
		expect(deleteChannel(db, alice.id, group.id, other.id)).toEqual([inOther.storedName]);
		expect(db.prepare('SELECT stored_name FROM attachments').all()).toEqual([{ stored_name: inGeneral.storedName }]);
	});

	it('deleteGroup returns the stored names of every file in the group', () => {
		const { db, alice, bob, group, general } = setup();
		const other = createChannel(db, alice.id, group.id, 'other');
		const a = upload();
		const b = upload();
		postMessage(db, bob.id, group.id, general.id, 'x', [a]);
		postMessage(db, bob.id, group.id, other.id, 'y', [b]);
		expect(deleteGroup(db, alice.id, group.id).sort()).toEqual([a.storedName, b.storedName].sort());
		expect(db.prepare('SELECT COUNT(*) AS n FROM attachments').get()).toEqual({ n: 0 });
	});

	it('returns nothing to remove when a refused delete changes nothing', () => {
		const { db, bob, group, general } = setup();
		postMessage(db, bob.id, group.id, general.id, 'x', [upload()]);
		expect(() => deleteGroup(db, bob.id, group.id)).toThrow(status(403));
		expect(db.prepare('SELECT COUNT(*) AS n FROM attachments').get()).toEqual({ n: 1 });
	});
});
