<script lang="ts">
	import { afterNavigate } from '$app/navigation';
	import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
	import { formatBytes } from '#lib/files.ts';
	import { closePdf, pdfViewer } from '#lib/pdf-viewer.svelte.ts';
	import {
		canvasSize,
		clampPage,
		currentPageAt,
		describePdfError,
		documentOptions,
		fitWidthScale,
		zoomIn,
		zoomLabel,
		zoomOut
	} from '#lib/pdf-viewer.ts';
	import { loadPdfJs } from '#lib/pdfjs.ts';

	/**
	 * Shows an uploaded PDF over the page, drawn by PDF.js onto canvases. Pages are drawn only as
	 * they scroll near the view, and redrawn when zooming. Closes with the × button, Escape, a click
	 * on the dimmed backdrop, or navigating away. No links, forms or scripts in the PDF are active.
	 */
	let dialog: HTMLDialogElement;
	let scroller = $state<HTMLDivElement>();
	let pagesEl = $state<HTMLDivElement>();

	let doc = $state.raw<PDFDocumentProxy | null>(null);
	let error = $state<string | null>(null);
	/** Each page's size at scale 1. Every page starts as the first page's size until it's drawn. */
	let pageSizes = $state<{ width: number; height: number }[]>([]);
	let zoom = $state(1);
	let viewWidth = $state(0);
	let currentPage = $state(1);

	/** Padding around the pages inside the scrolling area (keep in step with app.css). */
	const GUTTER = 32;
	let scale = $derived(fitWidthScale(pageSizes[0]?.width ?? 0, viewWidth - GUTTER) * zoom);

	$effect(() => {
		if (pdfViewer.pdf && !dialog.open) dialog.showModal();
		else if (!pdfViewer.pdf && dialog.open) dialog.close();
	});

	// Load the document whenever a different PDF is opened; destroy it when closed.
	$effect(() => {
		const pdf = pdfViewer.pdf;
		if (!pdf) return;
		let cancelled = false;
		let task: PDFDocumentLoadingTask | undefined;
		doc = null;
		error = null;
		pageSizes = [];
		zoom = 1;
		currentPage = 1;
		(async () => {
			const pdfjs = await loadPdfJs();
			if (cancelled) return;
			task = pdfjs.getDocument(documentOptions(pdf.src));
			const loaded = await task.promise;
			const { width, height } = (await loaded.getPage(1)).getViewport({ scale: 1 });
			if (cancelled) return;
			pageSizes = Array.from({ length: loaded.numPages }, () => ({ width, height }));
			doc = loaded;
		})().catch((e: unknown) => {
			if (!cancelled) error = describePdfError(e);
		});
		return () => {
			cancelled = true;
			void task?.destroy();
			doc = null;
		};
	});

	afterNavigate(closePdf);

	/**
	 * Draws page `n` at `scale` into its box once the box comes near the view. Svelte re-runs this
	 * when the scale changes; the old drawing stays until the new one is ready, so zooming doesn't
	 * flash blank pages.
	 */
	function drawPage(pdfDoc: PDFDocumentProxy, n: number, scale: number) {
		return (box: HTMLElement) => {
			let task: RenderTask | null = null;
			let started = false;
			const draw = async () => {
				const page = await pdfDoc.getPage(n);
				const natural = page.getViewport({ scale: 1 });
				const known = pageSizes[n - 1];
				if (known && (known.width !== natural.width || known.height !== natural.height)) {
					pageSizes[n - 1] = { width: natural.width, height: natural.height };
				}
				const viewport = page.getViewport({ scale });
				const size = canvasSize(viewport.width, viewport.height, window.devicePixelRatio);
				const canvas = box.ownerDocument.createElement('canvas');
				canvas.width = size.width;
				canvas.height = size.height;
				task = page.render({
					canvas,
					viewport,
					transform: size.outputScale === 1 ? undefined : [size.outputScale, 0, 0, size.outputScale, 0, 0]
				});
				await task.promise;
				box.replaceChildren(canvas);
			};
			const observer = new IntersectionObserver(
				([entry]) => {
					if (!entry.isIntersecting || started) return;
					started = true;
					observer.disconnect();
					draw().catch((e: unknown) => {
						// A cancelled draw (zoomed or closed meanwhile) is expected; anything else is shown on the page.
						if ((e as { name?: string })?.name !== 'RenderingCancelledException') box.dataset.failed = '';
					});
				},
				{ root: scroller, rootMargin: '100% 0px' }
			);
			observer.observe(box);
			return () => {
				observer.disconnect();
				task?.cancel();
			};
		};
	}

	function pageTops(): number[] {
		return pagesEl ? [...pagesEl.children].map((el) => (el as HTMLElement).offsetTop) : [];
	}

	function trackPage() {
		if (scroller) currentPage = currentPageAt(pageTops(), scroller.scrollTop, scroller.clientHeight);
	}

	function goToPage(value: string) {
		const n = clampPage(value, pageSizes.length);
		if (n === null || !scroller) return;
		currentPage = n;
		scroller.scrollTo({ top: pageTops()[n - 1] - GUTTER / 2 });
	}

	/** Zoom keeping the same page in view. */
	function setZoom(next: number) {
		const page = currentPage;
		zoom = next;
		requestAnimationFrame(() => goToPage(String(page)));
	}

	function onkeydown(event: KeyboardEvent) {
		if (event.target instanceof HTMLInputElement || event.ctrlKey || event.metaKey || event.altKey) return;
		if (event.key === '+' || event.key === '=') setZoom(zoomIn(zoom));
		else if (event.key === '-') setZoom(zoomOut(zoom));
		else if (event.key === '0') setZoom(1);
		else return;
		event.preventDefault();
	}
</script>

<dialog
	bind:this={dialog}
	class="pdf-viewer"
	closedby="any"
	aria-label={pdfViewer.pdf?.name ?? 'PDF'}
	onclose={closePdf}
	{onkeydown}
>
	{#if pdfViewer.pdf}
		{@const pdf = pdfViewer.pdf}
		<header class="pdf-toolbar">
			<span class="viewer-name" title={pdf.name}>{pdf.name}</span>
			<span class="viewer-size">{formatBytes(pdf.size)}</span>
			{#if doc}
				<label class="pdf-page-picker">
					<span class="label-long">Page</span>
					<input
						type="number"
						min="1"
						max={pageSizes.length}
						value={currentPage}
						aria-label="Page number"
						onchange={(e) => goToPage(e.currentTarget.value)}
					/>
					<span>of {pageSizes.length}</span>
				</label>
				<span class="pdf-zoom" role="group" aria-label="Zoom">
					<button type="button" aria-label="Zoom out" disabled={zoom === zoomOut(zoom)} onclick={() => setZoom(zoomOut(zoom))}>−</button>
					<button type="button" class="pdf-zoom-level" title="Fit to width" onclick={() => setZoom(1)}>{zoomLabel(zoom)}</button>
					<button type="button" aria-label="Zoom in" disabled={zoom === zoomIn(zoom)} onclick={() => setZoom(zoomIn(zoom))}>+</button>
				</span>
			{/if}
			<a href={pdf.src} download={pdf.name}>Download</a>
			<button type="button" class="viewer-close" aria-label="Close" onclick={closePdf}>×</button>
		</header>
		<div class="pdf-scroller" bind:this={scroller} bind:clientWidth={viewWidth} onscroll={trackPage}>
			{#if error}
				<p class="pdf-message" role="alert">{error}</p>
			{:else if !doc}
				<p class="pdf-message" aria-live="polite">Loading…</p>
			{:else}
				{@const pdfDoc = doc}
				<div class="pdf-pages" bind:this={pagesEl}>
					{#each pageSizes as size, i (i)}
						<div
							class="pdf-page"
							style:width="{Math.floor(size.width * scale)}px"
							style:height="{Math.floor(size.height * scale)}px"
							aria-label="Page {i + 1}"
							role="img"
							{@attach drawPage(pdfDoc, i + 1, scale)}
						></div>
					{/each}
				</div>
			{/if}
		</div>
	{/if}
</dialog>
