import { describe, expect, it } from 'vitest';
import { PIN_PREVIEW_LENGTH, pinPreview } from './pins';

describe('pinPreview', () => {
	const file = (name: string) => ({ name });
	it('shows the text on one line', () => {
		expect(pinPreview({ body: 'meeting\n\nat   3', attachments: [] })).toBe('meeting at 3');
	});
	it('shortens long text', () => {
		const preview = pinPreview({ body: 'x'.repeat(500), attachments: [] });
		expect(preview).toHaveLength(PIN_PREVIEW_LENGTH);
		expect(preview.endsWith('…')).toBe(true);
	});
	it('names the files of a message with no text', () => {
		expect(pinPreview({ body: '', attachments: [file('agenda.pdf')] })).toBe('agenda.pdf');
		expect(pinPreview({ body: ' ', attachments: [file('a.png'), file('b.png')] })).toBe('a.png and 1 more file');
		expect(pinPreview({ body: '', attachments: [file('a.png'), file('b.png'), file('c.png')] })).toBe('a.png and 2 more files');
	});
	it('prefers the text when there are both', () => {
		expect(pinPreview({ body: 'see attached', attachments: [file('a.png')] })).toBe('see attached');
	});
});
