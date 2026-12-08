import { describe, expect, it } from 'vitest';
import {
	directMessageNotification,
	directMessagePreview,
	mentionNotification,
	shouldNotify,
	shouldNotifyDirectMessage,
	type IncomingDirectMessage,
	type MentionNotice
} from './notifications';

describe('direct message notifications', () => {
	const dm = (message: Partial<IncomingDirectMessage['message']> = {}, sender = { avatar: null as string | null }): IncomingDirectMessage => ({
		senderId: 7,
		sender: { id: 7, handle: 'bob', displayName: 'Bob Baker', ...sender },
		message: { id: 55, body: 'are you free?', invite: null, attachments: [], ...message }
	});
	const elsewhere = { visible: true, pathname: '/groups/1/channels/2' };

	it('names the sender, previews the message, and opens the conversation', () => {
		expect(directMessageNotification(dm())).toEqual({
			title: 'Bob Baker',
			body: 'are you free?',
			icon: '/favicon.svg',
			url: '/dm/7',
			tag: 'semaphore-dm-55'
		});
	});

	it("uses the sender's picture as the icon", () => {
		expect(directMessageNotification(dm({}, { avatar: 'a'.repeat(32) })).icon).toBe(`/avatars/${'a'.repeat(32)}`);
	});

	it('previews invites, file-only messages and long text', () => {
		expect(directMessagePreview(dm({ invite: { id: 1, groupId: 2, groupName: 'Crew', status: 'pending' } }).message)).toBe(
			'Invited you to join Crew'
		);
		const file = { id: 1, name: 'a.png', size: 1, isImage: true, isAudio: false, isPdf: false };
		expect(directMessagePreview(dm({ body: '', attachments: [file] }).message)).toBe('Sent a file');
		expect(directMessagePreview(dm({ body: ' ', attachments: [file, { ...file, id: 2 }] }).message)).toBe('Sent 2 files');
		const long = directMessagePreview(dm({ body: 'x'.repeat(500) }).message);
		expect(long).toHaveLength(140);
		expect(long.endsWith('…')).toBe(true);
		expect(directMessagePreview(dm({ body: 'two\n\nlines' }).message)).toBe('two lines');
	});

	it('notifies the recipient when they are elsewhere or the tab is hidden', () => {
		expect(shouldNotifyDirectMessage(dm(), 1, elsewhere)).toBe(true);
		expect(shouldNotifyDirectMessage(dm(), 1, { visible: false, pathname: '/dm/7' })).toBe(true);
	});

	it("stays quiet when you're already looking at that conversation", () => {
		expect(shouldNotifyDirectMessage(dm(), 1, { visible: true, pathname: '/dm/7' })).toBe(false);
	});

	it('never notifies about your own message (echoed to your other tabs)', () => {
		expect(shouldNotifyDirectMessage(dm(), 7, elsewhere)).toBe(false);
	});
});

const notice: MentionNotice = {
	id: 42,
	messageId: 7,
	groupId: 3,
	groupName: 'Book Club',
	channelId: 9,
	channelName: 'books',
	author: { id: 1, handle: 'alice', displayName: 'Alice', avatar: null },
	preview: 'hey @bob',
	createdAt: 0
};

describe('mentionNotification', () => {
	it('describes who, where and what', () => {
		expect(mentionNotification(notice)).toEqual({
			title: 'Alice mentioned you in #books',
			body: 'Book Club: hey @bob',
			icon: '/favicon.svg',
			url: '/groups/3/channels/9',
			tag: 'semaphore-mention-42'
		});
	});
});

describe('notification icon', () => {
	it("uses the mentioner's profile picture when they have one", () => {
		const withPicture = { ...notice, author: { ...notice.author, avatar: 'a'.repeat(32) } };
		expect(mentionNotification(withPicture).icon).toBe(`/avatars/${'a'.repeat(32)}`);
	});
});

describe('shouldNotify', () => {
	it('stays quiet when the user is looking at that channel', () => {
		expect(shouldNotify(notice, { visible: true, pathname: '/groups/3/channels/9' })).toBe(false);
	});
	it('notifies when the tab is hidden or on another page', () => {
		expect(shouldNotify(notice, { visible: false, pathname: '/groups/3/channels/9' })).toBe(true);
		expect(shouldNotify(notice, { visible: true, pathname: '/groups/3/channels/10' })).toBe(true);
	});
});
