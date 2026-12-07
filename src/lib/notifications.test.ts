import { describe, expect, it } from 'vitest';
import { cursorKey, mentionNotification, nextCursor, parseCursor, shouldNotify, type MentionNotice } from './notifications';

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

describe('nextCursor', () => {
	it('starts a new client at the latest mention, skipping the backlog', () => {
		expect(nextCursor(null, { latest: 50, mentions: [] })).toBe(50);
	});
	it('advances past the mentions it received', () => {
		expect(nextCursor(10, { latest: 30, mentions: [{ id: 11 }, { id: 12 }] })).toBe(12);
	});
	it('never moves backwards', () => {
		expect(nextCursor(10, { latest: 5, mentions: [] })).toBe(10);
	});
});

describe('cursor storage', () => {
	it('keys the cursor per user', () => {
		expect(cursorKey(1)).not.toBe(cursorKey(2));
	});
	it.each([
		[null, null],
		['', null],
		['0', 0],
		['15', 15],
		['-1', null],
		['1.5', null],
		['abc', null]
	])('parses %j as %j', (stored, expected) => {
		expect(parseCursor(stored)).toBe(expected);
	});
});
