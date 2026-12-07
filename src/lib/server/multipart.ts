import busboy from 'busboy';
import { randomBytes } from 'node:crypto';
import { createWriteStream, mkdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { ChatError } from './types';
import { sanitizeFileName, sniffMimeType, type StoredUpload } from './uploads';
import { MAX_FILES_PER_MESSAGE, tooLargeMessage } from '../files';

/**
 * Streaming receiver for message forms with file uploads. Files are piped straight to disk
 * as they arrive (never held in memory), each under a fresh random name, written as
 * `.partial` and renamed once complete. On any failure every file written for the request
 * is removed, so a refused upload leaves nothing behind.
 */

export interface ReceivedForm {
	fields: Record<string, string>;
	files: StoredUpload[];
}

export interface ReceiveOptions {
	/** Folder to store files in. */
	dir: string;
	maxFileBytes: number;
	maxFiles?: number;
	/** Why files can't be accepted here (e.g. uploads turned off), or null if they can. */
	filesRefused: string | null;
	/** Name of the file input; parts with other names are ignored. */
	fileField?: string;
	/** Largest text field accepted. */
	maxFieldBytes?: number;
}

const SNIFF_BYTES = 16;

/** Read a form submission, streaming any files to disk. Throws ChatError for anything refused. */
export async function receiveUpload(request: Request, options: ReceiveOptions): Promise<ReceivedForm> {
	const { dir, maxFileBytes, filesRefused, fileField = 'files', maxFieldBytes = 64 * 1024 } = options;
	const maxFiles = options.maxFiles ?? MAX_FILES_PER_MESSAGE;
	const contentType = request.headers.get('content-type') ?? '';

	// Plain (url-encoded) forms carry no files: read them the ordinary way.
	if (!contentType.toLowerCase().startsWith('multipart/form-data')) {
		const data = await request.formData().catch(() => new FormData());
		const fields: Record<string, string> = {};
		for (const [key, value] of data) if (typeof value === 'string') fields[key] = value;
		return { fields, files: [] };
	}
	if (!request.body) return { fields: {}, files: [] };

	const fields: Record<string, string> = {};
	// Indexed by position in the form, so files keep their order however fast each one finishes.
	const slots: (StoredUpload | undefined)[] = [];
	const written = new Set<string>(); // every path created for this request, for cleanup
	const pending: Promise<void>[] = [];
	let failure: unknown = null;
	const fail = (err: unknown) => {
		failure ??= err;
	};

	let parser: busboy.Busboy;
	try {
		parser = busboy({
			headers: { 'content-type': contentType },
			// One spare byte: busboy flags a file that exactly reaches its limit as truncated, so
			// "too large" is decided from our own byte count instead.
			limits: { fileSize: maxFileBytes + 1, files: maxFiles, fields: 20, fieldSize: maxFieldBytes, parts: maxFiles + 20 }
		});
	} catch {
		throw new ChatError(400, "That upload couldn't be read.");
	}

	parser.on('field', (name, value, info) => {
		if (info.valueTruncated) fail(new ChatError(400, 'That message is too long.'));
		else fields[name] = value;
	});
	parser.on('filesLimit', () =>
		fail(new ChatError(400, `A message can have at most ${maxFiles} files.`))
	);
	parser.on('fieldsLimit', () => fail(new ChatError(400, 'That form has too many fields.')));
	parser.on('partsLimit', () => fail(new ChatError(400, 'That form has too many parts.')));

	parser.on('file', (name, stream, info) => {
		// An empty file input still sends a nameless part; other inputs aren't ours.
		if (name !== fileField || !info.filename || failure) {
			stream.resume();
			return;
		}
		if (filesRefused) {
			fail(new ChatError(403, filesRefused));
			stream.resume();
			return;
		}
		const originalName = sanitizeFileName(info.filename);
		mkdirSync(dir, { recursive: true });
		const slot = slots.push(undefined) - 1;
		const storedName = randomBytes(16).toString('hex');
		const finalPath = join(dir, storedName);
		const partialPath = `${finalPath}.partial`;
		written.add(partialPath);

		let size = 0;
		const head: Buffer[] = [];
		let headBytes = 0;
		stream.on('data', (chunk: Buffer) => {
			size += chunk.length;
			if (headBytes < SNIFF_BYTES) {
				head.push(chunk);
				headBytes += chunk.length;
			}
		});

		pending.push(
			pipeline(stream, createWriteStream(partialPath, { flags: 'wx', mode: 0o640 })).then(() => {
				if (size > maxFileBytes || stream.truncated) throw new ChatError(413, tooLargeMessage(maxFileBytes));
				if (size === 0) throw new ChatError(400, `“${originalName}” is empty.`);
				renameSync(partialPath, finalPath);
				written.add(finalPath);
				slots[slot] = {
					storedName,
					originalName,
					mimeType: sniffMimeType(Buffer.concat(head).subarray(0, SNIFF_BYTES)),
					size
				};
			}).catch(fail)
		);
	});

	try {
		const source = Readable.fromWeb(request.body as import('node:stream/web').ReadableStream<Uint8Array>);
		await pipeline(source, parser);
	} catch (err) {
		// The request body ended early or broke the limit the server enforces on whole requests.
		const status = (err as { status?: number })?.status;
		fail(status === 413 ? new ChatError(413, tooLargeMessage(maxFileBytes)) : err);
	}
	await Promise.all(pending);

	if (failure) {
		for (const path of written) rmSync(path, { force: true });
		if (failure instanceof ChatError) throw failure;
		throw new ChatError(400, "That upload couldn't be read. Please try again.");
	}
	return { fields, files: slots.filter((f): f is StoredUpload => f !== undefined) };
}
