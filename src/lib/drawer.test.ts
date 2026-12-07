import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DRAWER_IDS, NARROW_SCREEN, toggled } from './drawer';

describe('toggled', () => {
	it('opens a closed drawer', () => {
		expect(toggled(null, 'channels')).toBe('channels');
	});
	it('closes the drawer when its own toggle is pressed again', () => {
		expect(toggled('channels', 'channels')).toBeNull();
	});
	it('switches to the other drawer (only one is ever open)', () => {
		expect(toggled('channels', 'conversations')).toBe('conversations');
	});
});

describe('narrow-screen breakpoint', () => {
	const css = readFileSync(new URL('../app.css', import.meta.url), 'utf8');

	it('matches the stylesheet, so script and CSS agree on what counts as narrow', () => {
		// The JS query (members panel) and the CSS block (drawers, bottom bar) must switch together.
		expect(css).toContain(`@media ${NARROW_SCREEN.slice(0, -1)}) {`);
	});
	it('drawer ids are distinct', () => {
		expect(new Set(Object.values(DRAWER_IDS)).size).toBe(Object.keys(DRAWER_IDS).length);
	});
});

describe('page never scrolls on phones', () => {
	const css = readFileSync(new URL('../app.css', import.meta.url), 'utf8');
	const html = readFileSync(new URL('../app.html', import.meta.url), 'utf8');

	it('sizes the app shell with dynamic viewport units', () => {
		expect(css).toMatch(/\.app \{[^}]*height: 100dvh/);
		expect(css).toMatch(/html:has\(\.app\)[^{]*\{[^}]*overflow: hidden/);
	});
	it('extends under the notch / Dynamic Island and pads with safe-area insets', () => {
		expect(html).toMatch(/viewport-fit=cover/);
		expect(css).toContain('env(safe-area-inset-top)');
		expect(css).toContain('env(safe-area-inset-bottom)');
	});
});
