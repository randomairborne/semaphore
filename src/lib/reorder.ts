/** Pure helpers for reordering the group tabs (by drag and drop or keyboard). */

/** A copy of `list` with the item at `from` moved to index `to`. Out-of-range moves change nothing. */
export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
	const copy = [...list];
	if (from < 0 || from >= copy.length || to < 0 || to >= copy.length || from === to) return copy;
	const [item] = copy.splice(from, 1);
	copy.splice(to, 0, item);
	return copy;
}

/**
 * Where a dragged tab lands when dropped on `targetIndex`, on its left or right half.
 * Accounts for the dragged tab leaving its old slot, so "after the tab to my right"
 * moves one place rather than two.
 */
export function dropIndex(from: number, targetIndex: number, side: 'before' | 'after'): number {
	const insertAt = side === 'before' ? targetIndex : targetIndex + 1;
	return insertAt > from ? insertAt - 1 : insertAt;
}

/** Screen-reader announcement after a move: "Bananas moved to position 1 of 3." */
export function moveAnnouncement(name: string, index: number, total: number): string {
	return `${name} moved to position ${index + 1} of ${total}.`;
}
