import { describe, expect, it } from 'vitest';
import { HANDLE_INPUT_PATTERN } from './handle';
import { validateHandle } from './server/auth';

// Browsers anchor `pattern` and compile it with the `v` flag.
const matches = (s: string) => new RegExp(`^(?:${HANDLE_INPUT_PATTERN})$`, 'v').test(s);

describe('HANDLE_INPUT_PATTERN', () => {
	it.each(['ada', '@ada', 'Ada_Lovelace', 'a'.repeat(20)])('accepts %j, as the server does', (h) => {
		expect(matches(h)).toBe(true);
		expect(() => validateHandle(h)).not.toThrow();
	});
	it.each(['ab', '@@ada', 'has space', 'dash-ed', 'a'.repeat(21)])('rejects %j, as the server does', (h) => {
		expect(matches(h)).toBe(false);
		expect(() => validateHandle(h)).toThrow();
	});
});
