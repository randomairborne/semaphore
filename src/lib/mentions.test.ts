import { describe, expect, it } from 'vitest';
import { extractMentions, splitMentions } from './mentions';

describe('extractMentions', () => {
	it.each([
		['hey @bob', ['bob']],
		['@Bob and @ALICE_1, also @bob again', ['bob', 'alice_1']],
		['(@bob) @carol: @dave! @erin?', ['bob', 'carol', 'dave', 'erin']],
		["@bob's idea", ['bob']],
		['line one\n@bob', ['bob']]
	])('finds mentions in %j', (body, expected) => {
		expect(extractMentions(body)).toEqual(expected);
	});
	it.each([
		'email me at bob@example.com',
		'a.@bob',
		'@@bob',
		'@ab', // too short to be a handle
		'@' + 'a'.repeat(21), // too long: no prefix match either
		'x@bob',
		'no mentions here'
	])('ignores %j', (body) => {
		expect(extractMentions(body)).toEqual([]);
	});
});

describe('splitMentions', () => {
	it('splits text and mentions, preserving every character', () => {
		const body = 'hi @Bob, see @carol.';
		const parts = splitMentions(body);
		expect(parts).toEqual([
			{ type: 'text', text: 'hi ' },
			{ type: 'mention', text: '@Bob', handle: 'bob' },
			{ type: 'text', text: ', see ' },
			{ type: 'mention', text: '@carol', handle: 'carol' },
			{ type: 'text', text: '.' }
		]);
		expect(parts.map((p) => p.text).join('')).toBe(body);
	});
	it('handles bodies that are only a mention or have none', () => {
		expect(splitMentions('@bob')).toEqual([{ type: 'mention', text: '@bob', handle: 'bob' }]);
		expect(splitMentions('plain')).toEqual([{ type: 'text', text: 'plain' }]);
		expect(splitMentions('')).toEqual([]);
	});
	it('treats markup in messages as text', () => {
		expect(splitMentions('<b>@bob</b>')).toEqual([
			{ type: 'text', text: '<b>' },
			{ type: 'mention', text: '@bob', handle: 'bob' },
			{ type: 'text', text: '</b>' }
		]);
	});
});
