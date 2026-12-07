import { describe, expect, it } from 'vitest';
import { MAX_TOASTS, addToast, removeToast, type Toast } from './toasts';

const toast = (id: number, message = `message ${id}`): Toast => ({ id, message, kind: 'error' });

describe('toasts', () => {
	it('adds popups in order', () => {
		expect(addToast(addToast([], toast(1)), toast(2)).map((t) => t.id)).toEqual([1, 2]);
	});
	it(`shows at most ${MAX_TOASTS}, dropping the oldest`, () => {
		let list: Toast[] = [];
		for (let i = 1; i <= MAX_TOASTS + 2; i++) list = addToast(list, toast(i));
		expect(list.map((t) => t.id)).toEqual([3, 4, 5]);
	});
	it('replaces a repeated message instead of stacking it', () => {
		let list = addToast([], toast(1, 'Upload failed'));
		list = addToast(list, toast(2, 'Something else'));
		list = addToast(list, toast(3, 'Upload failed'));
		expect(list).toEqual([toast(2, 'Something else'), toast(3, 'Upload failed')]);
	});
	it('removes a popup by id', () => {
		expect(removeToast([toast(1), toast(2)], 1)).toEqual([toast(2)]);
		expect(removeToast([toast(1)], 99)).toEqual([toast(1)]);
	});
	it('does not modify the list it was given', () => {
		const list = [toast(1)];
		addToast(list, toast(2));
		removeToast(list, 1);
		expect(list).toEqual([toast(1)]);
	});
});
