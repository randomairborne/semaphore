import { describe, expect, it } from 'vitest';
import { mentionNotification, shouldNotify, type MentionNotice } from './notifications';

const notice: MentionNotice = {
	id: 42,
	messageId: 7,
	groupId: 3,
	groupName: 'Book Club',
	channelId: 9,
	channelName: 'books',
	author: { id: 1, handle: 'alice', displayName: 'Alice' },
	preview: 'hey @bob',
	createdAt: 0
};

describe('mentionNotification', () => {
	it('describes who, where and what', () => {
		expect(mentionNotification(notice)).toEqual({
			title: 'Alice mentioned you in #books',
			body: 'Book Club: hey @bob',
			url: '/groups/3/channels/9',
			tag: 'semaphore-mention-42'
		});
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
