import { describe, expect, it } from 'vitest';
import { afterVisit, channelInPath, groupLink, parseRemembered, storageKey } from './last-channel';

describe('storageKey', () => {
	it('is per user', () => {
		expect(storageKey(1)).not.toBe(storageKey(2));
	});
});

describe('parseRemembered', () => {
	it('reads what was saved', () => {
		expect(parseRemembered('{"3":12,"7":4}')).toEqual({ 3: 12, 7: 4 });
	});
	it.each([[null], [''], ['not json'], ['[1,2]'], ['null'], ['42']])('treats %j as nothing remembered', (stored) => {
		expect(parseRemembered(stored)).toEqual({});
	});
	it('drops entries that are not positive whole ids', () => {
		expect(parseRemembered('{"3":12,"x":4,"0":5,"5":"9","6":-1,"8":1.5,"9":0}')).toEqual({ 3: 12 });
	});
});

describe('channelInPath', () => {
	it.each([
		['/groups/3/channels/12', { groupId: 3, channelId: 12 }],
		['/groups/3/channels/12/', { groupId: 3, channelId: 12 }],
		['/groups/3', null],
		['/groups/3/channels', null],
		['/groups/3/channels/abc', null],
		['/groups/0/channels/1', null],
		['/dm/3', null],
		['/x/groups/3/channels/12', null]
	])('%s → %j', (path, expected) => {
		expect(channelInPath(path)).toEqual(expected);
	});
});

describe('groupLink', () => {
	const channelIds = { 3: [10, 12], 7: [4] };
	it('returns to the channel last open in the group', () => {
		expect(groupLink(3, { 3: 12 }, channelIds)).toBe('/groups/3/channels/12');
	});
	it("opens the group's first channel when nothing is remembered", () => {
		expect(groupLink(7, { 3: 12 }, channelIds)).toBe('/groups/7/channels/4');
		expect(groupLink(3, {}, channelIds)).toBe('/groups/3/channels/10');
	});
	it('opens the first channel when the remembered one no longer exists', () => {
		expect(groupLink(3, { 3: 99 }, channelIds)).toBe('/groups/3/channels/10');
	});
	it("goes to the group page only when the group's channels aren't known", () => {
		expect(groupLink(3, { 3: 12 }, undefined)).toBe('/groups/3');
		expect(groupLink(5, { 5: 1 }, channelIds)).toBe('/groups/5');
		expect(groupLink(5, {}, { 5: [] })).toBe('/groups/5');
	});
});

describe('afterVisit', () => {
	it('remembers a channel when its page loads, replacing the previous one for that group', () => {
		expect(afterVisit({}, '/groups/3/channels/12', false)).toEqual({ 3: 12 });
		expect(afterVisit({ 3: 12, 7: 4 }, '/groups/3/channels/10', false)).toEqual({ 3: 10, 7: 4 });
	});
	it('leaves other pages alone (the group page itself, DMs, settings)', () => {
		const remembered = { 3: 12 };
		for (const path of ['/groups/3', '/dm/5', '/settings', '/']) {
			expect(afterVisit(remembered, path, false)).toBe(remembered);
		}
	});
	it('returns the same object when nothing changes, so nothing is re-saved', () => {
		const remembered = { 3: 12 };
		expect(afterVisit(remembered, '/groups/3/channels/12', false)).toBe(remembered);
	});
	it('forgets the remembered channel when it fails to load (deleted, or no longer a member)', () => {
		expect(afterVisit({ 3: 12, 7: 4 }, '/groups/3/channels/12', true)).toEqual({ 7: 4 });
	});
	it("doesn't remember a channel that failed, or forget a different one", () => {
		const remembered = { 3: 10 };
		expect(afterVisit(remembered, '/groups/3/channels/12', true)).toBe(remembered);
		expect(afterVisit({}, '/groups/3/channels/12', true)).toEqual({});
	});
});
