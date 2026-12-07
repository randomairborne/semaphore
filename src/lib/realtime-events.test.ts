import { describe, expect, it } from 'vitest';
import {
	RECONNECT_MAX_MS,
	isChannelDisappearFor,
	isChannelMessageFor,
	isChannelPinFor,
	isDirectMessageWith,
	isDmDisappearWith,
	mergeById,
	parseEvent,
	realtimeUrl,
	reconnectDelay,
	type RealtimeEvent
} from './realtime-events';

const channelEvent: RealtimeEvent = {
	type: 'channel-message',
	groupId: 1,
	channelId: 2,
	message: { id: 5, body: 'hi', createdAt: 0, author: { id: 1, displayName: 'A', avatar: null }, attachments: [], expiresAt: null }
};
const dmEvent: RealtimeEvent = {
	type: 'direct-message',
	senderId: 7,
	recipientId: 8,
	sender: { id: 7, handle: 'u7', displayName: 'User 7', avatar: null },
	message: { id: 9, senderId: 7, body: 'yo', createdAt: 0, invite: null, attachments: [], expiresAt: null }
};

describe('parseEvent', () => {
	it('decodes known events', () => {
		expect(parseEvent(JSON.stringify(channelEvent))).toEqual(channelEvent);
		expect(parseEvent(JSON.stringify(dmEvent))).toEqual(dmEvent);
		const page = { type: 'page', from: { id: 1, handle: 'a', displayName: 'A', avatar: null }, at: 5 };
		expect(parseEvent(JSON.stringify(page))).toEqual(page);
	});
	it.each([['not json'], [JSON.stringify({ type: 'other' })], [JSON.stringify(null)], ['42'], [new ArrayBuffer(2)]])(
		'ignores %j',
		(data) => {
			expect(parseEvent(data)).toBeNull();
		}
	);
});

describe('realtimeUrl', () => {
	it('uses wss on https pages and ws otherwise', () => {
		expect(realtimeUrl({ protocol: 'https:', host: 'chat.example.com' })).toBe('wss://chat.example.com/realtime');
		expect(realtimeUrl({ protocol: 'http:', host: 'localhost:5173' })).toBe('ws://localhost:5173/realtime');
	});
});

describe('reconnectDelay', () => {
	it('doubles from one second, with jitter between half and all of it', () => {
		expect(reconnectDelay(0, () => 1)).toBe(1000);
		expect(reconnectDelay(0, () => 0)).toBe(500);
		expect(reconnectDelay(1, () => 1)).toBe(2000);
		expect(reconnectDelay(3, () => 1)).toBe(8000);
	});
	it('never waits longer than the cap', () => {
		expect(reconnectDelay(10, () => 1)).toBe(RECONNECT_MAX_MS);
		expect(reconnectDelay(1000, () => 1)).toBe(RECONNECT_MAX_MS);
	});
});

describe('event matching', () => {
	it('matches a channel message only to its own channel', () => {
		expect(isChannelMessageFor(channelEvent, 1, 2)).toBe(true);
		expect(isChannelMessageFor(channelEvent, 1, 3)).toBe(false);
		expect(isChannelMessageFor(channelEvent, 9, 2)).toBe(false);
		expect(isChannelMessageFor(dmEvent, 1, 2)).toBe(false);
	});
	it('matches a pin change only to its own channel', () => {
		const pinEvent: RealtimeEvent = { type: 'channel-pin', groupId: 1, channelId: 2, pin: null };
		expect(parseEvent(JSON.stringify(pinEvent))).toEqual(pinEvent);
		expect(isChannelPinFor(pinEvent, 1, 2)).toBe(true);
		expect(isChannelPinFor(pinEvent, 1, 3)).toBe(false);
		expect(isChannelPinFor(channelEvent, 1, 2)).toBe(false);
	});
	it('matches a disappearing-messages change to its channel or conversation', () => {
		const channelChange: RealtimeEvent = { type: 'channel-disappear', groupId: 1, channelId: 2, disappearAfter: 3600 };
		const dmChange: RealtimeEvent = {
			type: 'dm-disappear',
			userIds: [7, 8],
			by: { id: 7, handle: 'u7', displayName: 'User 7', avatar: null },
			disappearAfter: null
		};
		expect(parseEvent(JSON.stringify(channelChange))).toEqual(channelChange);
		expect(parseEvent(JSON.stringify(dmChange))).toEqual(dmChange);
		expect(isChannelDisappearFor(channelChange, 1, 2)).toBe(true);
		expect(isChannelDisappearFor(channelChange, 1, 3)).toBe(false);
		expect(isChannelDisappearFor(channelEvent, 1, 2)).toBe(false);
		expect(isDmDisappearWith(dmChange, 7)).toBe(true); // viewed by 8
		expect(isDmDisappearWith(dmChange, 8)).toBe(true); // viewed by 7
		expect(isDmDisappearWith(dmChange, 9)).toBe(false);
		expect(isDmDisappearWith(dmEvent, 7)).toBe(false);
	});
	it('matches a DM to the conversation with either participant', () => {
		expect(isDirectMessageWith(dmEvent, 7)).toBe(true); // viewed by 8
		expect(isDirectMessageWith(dmEvent, 8)).toBe(true); // viewed by 7
		expect(isDirectMessageWith(dmEvent, 9)).toBe(false);
		expect(isDirectMessageWith(channelEvent, 1)).toBe(false);
	});
});

describe('mergeById', () => {
	const m = (id: number, body = `m${id}`) => ({ id, body });
	it('appends pushed messages after the loaded ones', () => {
		expect(mergeById([m(1), m(2)], [m(3)]).map((x) => x.id)).toEqual([1, 2, 3]);
	});
	it('drops duplicates, keeping the loaded copy', () => {
		const merged = mergeById([m(1), m(2, 'loaded')], [m(2, 'pushed'), m(3), m(3)]);
		expect(merged).toEqual([m(1), m(2, 'loaded'), m(3)]);
	});
	it('keeps id order when pushes arrive out of order', () => {
		expect(mergeById([m(1)], [m(4), m(3)]).map((x) => x.id)).toEqual([1, 3, 4]);
	});
	it('returns the loaded array untouched when nothing is new', () => {
		const loaded = [m(1)];
		expect(mergeById(loaded, [m(1)])).toBe(loaded);
	});
});
