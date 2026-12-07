import { describe, expect, it } from 'vitest';
import { accessRedirect, afterAuthPath } from './routing';

const TOKEN = 'abcdefghijklmnopqrstuv';

describe('afterAuthPath', () => {
	it('goes to the invite when a valid token is carried', () => {
		expect(afterAuthPath(TOKEN)).toBe(`/invite/${TOKEN}`);
	});
	it.each([null, undefined, '', 'short', '//evil.com/aaaaaaaaaaaaaaaa', '../../x/aaaaaaaaaaaaaaaa'])(
		'goes home for %j',
		(v) => expect(afterAuthPath(v)).toBe('/')
	);
});

describe('accessRedirect', () => {
	it('shows the landing page at / to everyone', () => {
		expect(accessRedirect('/', false, null)).toBeNull();
		expect(accessRedirect('/', true, null)).toBeNull();
	});
	it('keeps the app behind login', () => {
		expect(accessRedirect('/settings', false, null)).toBe('/login');
		expect(accessRedirect('/groups/1', false, null)).toBe('/login');
		expect(accessRedirect('/groups/1', true, null)).toBeNull();
	});
	it('opens invite pages to everyone', () => {
		expect(accessRedirect(`/invite/${TOKEN}`, false, null)).toBeNull();
		expect(accessRedirect(`/invite/${TOKEN}`, true, null)).toBeNull();
	});
	it('keeps login/register for guests and forwards logged-in users', () => {
		expect(accessRedirect('/login', false, null)).toBeNull();
		expect(accessRedirect('/register', false, TOKEN)).toBeNull();
		expect(accessRedirect('/login', true, null)).toBe('/');
		expect(accessRedirect('/register', true, TOKEN)).toBe(`/invite/${TOKEN}`);
	});
	it('never redirects API requests (endpoints answer 401 themselves)', () => {
		expect(accessRedirect('/api/mentions', false, null)).toBeNull();
		expect(accessRedirect('/apiary', false, null)).toBe('/login');
	});
	it('matches whole path segments only', () => {
		expect(accessRedirect('/loginx', false, null)).toBe('/login');
		expect(accessRedirect('/invitee', false, null)).toBe('/login');
	});
});
