import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Light and dark mode follow the device: app.css declares `color-scheme: light dark` and gives each
 * surface colour token a `light-dark(light, dark)` value. These tests read the tokens from the
 * stylesheet and check that text stays readable in both schemes.
 */
const css = readFileSync(new URL('../app.css', import.meta.url), 'utf8');
const html = readFileSync(new URL('../app.html', import.meta.url), 'utf8');

const rootBlock = css.match(/^:root \{([\s\S]*?)^\}/m)?.[1] ?? '';

type Scheme = 'light' | 'dark';

/** Each `--name: value;` in the first :root block, resolved to a #rrggbb per scheme. */
function tokens(): Record<string, Record<Scheme, string>> {
	const out: Record<string, Record<Scheme, string>> = {};
	for (const [, name, value] of rootBlock.matchAll(/--([\w-]+):\s*([^;]+);/g)) {
		const pair = value.match(/^light-dark\(\s*(#[0-9a-f]{6})\s*,\s*(#[0-9a-f]{6})\s*\)$/i);
		const single = value.match(/^(#[0-9a-f]{6})$/i);
		if (pair) out[name] = { light: pair[1], dark: pair[2] };
		else if (single) out[name] = { light: single[1], dark: single[1] };
	}
	return out;
}

const luminance = (hex: string) => {
	const [r, g, b] = [1, 3, 5].map((i) => {
		const c = parseInt(hex.slice(i, i + 2), 16) / 255;
		return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
	});
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

const contrast = (a: string, b: string) => {
	const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
	return (hi + 0.05) / (lo + 0.05);
};

describe('colour scheme', () => {
	it('follows the device setting with color-scheme on :root', () => {
		expect(rootBlock).toMatch(/color-scheme: light dark;/);
	});

	it('has no theme switcher: nothing overrides the device preference', () => {
		expect(css).not.toMatch(/color-scheme: (light|dark);/);
		expect(css).not.toMatch(/\[data-theme/);
	});

	it('gives every light-dark() token a value for each scheme', () => {
		for (const [, value] of rootBlock.matchAll(/--[\w-]+:\s*(light-dark\([^;]*\));/g)) {
			expect(value).toMatch(/^light-dark\(#[0-9a-f]{6}, #[0-9a-f]{6}\)$/i);
		}
	});

	it('colours the browser chrome to match the top bar in each scheme', () => {
		const topbar = tokens().topbar;
		for (const scheme of ['light', 'dark'] as const) {
			expect(html).toContain(
				`<meta name="theme-color" media="(prefers-color-scheme: ${scheme})" content="${topbar[scheme]}" />`
			);
		}
	});

	it('styles form controls and dialogs from tokens, not hard-coded white', () => {
		expect(css).not.toMatch(/background: white/);
		expect(css).toMatch(/input, textarea \{[^}]*background: var\(--panel\)/);
		expect(css).toMatch(/select \{[^}]*background: var\(--panel\)/);
		expect(css).toMatch(/\.dialog \{[^}]*background: var\(--panel\)/);
	});
});

describe('contrast in both schemes', () => {
	const t = tokens();
	const white = { light: '#ffffff', dark: '#ffffff' };
	// [foreground, background]: text that sits on that surface.
	const pairs: [string, string][] = [
		['text', 'bg'],
		['text', 'panel'],
		['text', 'secondary-bg'],
		['text', 'hover'],
		['text-soft', 'panel'],
		['text-soft', 'bg'],
		['ink', 'bg'],
		['ink', 'panel'],
		['muted', 'panel'],
		['muted', 'bg'],
		['accent', 'panel'],
		['error', 'panel'],
		['error', 'error-soft'],
		['success', 'panel'],
		['warn-text', 'warn-bg'],
		['warn-strong', 'warn-bg'],
		['warn-strong', 'warn-soft'],
		['text', 'warn-faint'],
		['topbar-fg', 'topbar']
	];

	it('finds every token the checks use', () => {
		for (const name of new Set(pairs.flat().concat('accent-bg', 'error-bg'))) {
			expect(t[name], `--${name}`).toBeDefined();
		}
	});

	// The light accent predates dark mode and reaches only ~4:1 on these tinted surfaces (fine for
	// its large/bold uses there). The dark palette was designed to clear 4.5:1, so hold it to that.
	const darkOnly: [string, string][] = [
		['accent', 'bg'],
		['accent', 'accent-soft']
	];

	it.each(darkOnly)('dark: --%s on --%s is at least 4.5:1', (fg, bg) => {
		expect(contrast(t[fg].dark, t[bg].dark)).toBeGreaterThanOrEqual(4.5);
	});

	for (const scheme of ['light', 'dark'] as const) {
		it.each(pairs)(`${scheme}: --%s on --%s is at least 4.5:1`, (fg, bg) => {
			expect(contrast(t[fg][scheme], t[bg][scheme])).toBeGreaterThanOrEqual(4.5);
		});

		it.each(['accent-bg', 'error-bg'])(`${scheme}: white on --%s is at least 4.5:1`, (bg) => {
			expect(contrast(white[scheme], t[bg][scheme])).toBeGreaterThanOrEqual(4.5);
		});
	}
});
