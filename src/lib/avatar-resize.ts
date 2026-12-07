import { AVATAR_PIXELS, centerSquare } from './avatars';

/**
 * In the browser, before uploading: crop a picture to its centred square and shrink it to
 * AVATAR_PIXELS, as WebP where supported (else PNG). Keeps stored pictures small and quick to
 * load. Anything that can't be decoded here is returned unchanged, for the server to judge.
 */
export async function shrinkAvatar(file: File): Promise<File> {
	try {
		const bitmap = await createImageBitmap(file);
		const { x, y, size } = centerSquare(bitmap.width, bitmap.height);
		const out = Math.min(AVATAR_PIXELS, size);
		const canvas = document.createElement('canvas');
		canvas.width = canvas.height = out;
		canvas.getContext('2d')!.drawImage(bitmap, x, y, size, size, 0, 0, out, out);
		bitmap.close();
		const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', 0.9));
		if (!blob) return file;
		return new File([blob], blob.type === 'image/webp' ? 'avatar.webp' : 'avatar.png', { type: blob.type });
	} catch {
		return file;
	}
}
