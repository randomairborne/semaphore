import { describe, expect, it } from 'vitest';
import { createChannel, createGroup, deleteChannel, deleteGroup, inviteToGroup, listChannels, postMessage, respondToInvite } from './chat';
import { getChannelPin, pinMessage, unpinMessage } from './pins';
import { makeUser, testDb } from './test-utils';

const status = (n: number) => expect.objectContaining({ status: n });

/** ada created "Crew" (with #general), bob is a member, carol isn't. */
function setup() {
	const db = testDb();
	const ada = makeUser(db, 'ada');
	const bob = makeUser(db, 'bob');
	const carol = makeUser(db, 'carol');
	const group = createGroup(db, ada.id, 'Crew');
	respondToInvite(db, bob.id, inviteToGroup(db, ada.id, group.id, 'bob').inviteId, true);
	const [general] = listChannels(db, group.id, ada.id);
	const message = postMessage(db, bob.id, group.id, general.id, 'remember the meeting at 3');
	return { db, ada, bob, carol, group, general, message };
}

describe('pinning', () => {
	it('starts with nothing pinned', () => {
		const { db, general } = setup();
		expect(getChannelPin(db, general.id)).toBeNull();
	});

	it('the group creator pins a message; it comes back shaped like a listed message, with who pinned it', () => {
		const { db, ada, bob, group, general, message } = setup();
		const pin = pinMessage(db, ada.id, group.id, general.id, message);
		expect(pin).toMatchObject({
			messageId: message,
			pinnedBy: { id: ada.id, displayName: 'ada', avatar: null },
			message: { id: message, body: 'remember the meeting at 3', author: { id: bob.id, displayName: 'bob' } }
		});
		expect(getChannelPin(db, general.id)).toEqual(pin);
		expect(JSON.stringify(pin)).not.toMatch(/@example\.com|"email"/);
	});

	it('pinning another message replaces the pin (one per channel)', () => {
		const { db, ada, group, general, message } = setup();
		pinMessage(db, ada.id, group.id, general.id, message);
		const second = postMessage(db, ada.id, group.id, general.id, 'new agenda');
		pinMessage(db, ada.id, group.id, general.id, second);
		expect(getChannelPin(db, general.id)?.messageId).toBe(second);
		expect(db.prepare('SELECT COUNT(*) AS n FROM channel_pins').get()).toEqual({ n: 1 });
	});

	it('only the group creator can pin or unpin; outsiders get a 404', () => {
		const { db, ada, bob, carol, group, general, message } = setup();
		expect(() => pinMessage(db, bob.id, group.id, general.id, message)).toThrow(status(403));
		expect(() => pinMessage(db, carol.id, group.id, general.id, message)).toThrow(status(404));
		pinMessage(db, ada.id, group.id, general.id, message);
		expect(() => unpinMessage(db, bob.id, group.id, general.id)).toThrow(status(403));
		expect(getChannelPin(db, general.id)?.messageId).toBe(message);
	});

	it("can't pin a message from another channel, or one that doesn't exist", () => {
		const { db, ada, group, general } = setup();
		const other = createChannel(db, ada.id, group.id, 'other');
		const elsewhere = postMessage(db, ada.id, group.id, other.id, 'over here');
		expect(() => pinMessage(db, ada.id, group.id, general.id, elsewhere)).toThrow(status(404));
		expect(() => pinMessage(db, ada.id, group.id, general.id, 99999)).toThrow(status(404));
		expect(() => pinMessage(db, ada.id, group.id, general.id, NaN)).toThrow(status(400));
		expect(() => pinMessage(db, ada.id, group.id, general.id, -1)).toThrow(status(400));
	});

	it('unpinning clears it, and is harmless when nothing is pinned', () => {
		const { db, ada, group, general, message } = setup();
		pinMessage(db, ada.id, group.id, general.id, message);
		unpinMessage(db, ada.id, group.id, general.id);
		expect(getChannelPin(db, general.id)).toBeNull();
		expect(() => unpinMessage(db, ada.id, group.id, general.id)).not.toThrow();
	});

	it('each channel has its own pin', () => {
		const { db, ada, group, general, message } = setup();
		const other = createChannel(db, ada.id, group.id, 'other');
		pinMessage(db, ada.id, group.id, general.id, message);
		expect(getChannelPin(db, other.id)).toBeNull();
	});

	it('goes away with its channel or group', () => {
		const { db, ada, group, general, message } = setup();
		const other = createChannel(db, ada.id, group.id, 'other');
		const there = postMessage(db, ada.id, group.id, other.id, 'pinned here');
		pinMessage(db, ada.id, group.id, other.id, there);
		deleteChannel(db, ada.id, group.id, other.id);
		expect(getChannelPin(db, other.id)).toBeNull();
		pinMessage(db, ada.id, group.id, general.id, message);
		deleteGroup(db, ada.id, group.id);
		expect(db.prepare('SELECT COUNT(*) AS n FROM channel_pins').get()).toEqual({ n: 0 });
	});
});
