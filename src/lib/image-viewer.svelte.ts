import type { ViewedImage } from './image-viewer';

/**
 * The image showing in the viewer, if any. One viewer for the whole page (in the root layout);
 * attachments open it. Only changed in the browser, so it's never shared between requests.
 */
export const viewer = $state<{ image: ViewedImage | null }>({ image: null });

export function openImage(image: ViewedImage): void {
	viewer.image = image;
}

export function closeImage(): void {
	viewer.image = null;
}
