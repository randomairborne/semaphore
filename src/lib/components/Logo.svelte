<script lang="ts">
	/**
	 * Semaphore mark: an optical-telegraph tower (mast, pivoting crossbar, two signal arms).
	 * The tower takes the surrounding text colour; the arms use the signal colour.
	 */
	let { size = 28, title = 'Semaphore' }: { size?: number; title?: string | null } = $props();
</script>

<svg
	class="logo"
	width={size}
	height={size}
	viewBox="0 0 32 32"
	role={title ? 'img' : undefined}
	aria-hidden={title ? undefined : 'true'}
	aria-label={title ?? undefined}
>
	<!-- ground and tapered stone tower with parapet -->
	<path d="M8 30.5H24" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
	<path d="M11.5 30 13 18.5h6l1.5 11.5z" fill="currentColor" />
	<rect x="11.5" y="16.5" width="9" height="2.2" rx="0.6" fill="currentColor" />
	<!-- mast -->
	<path d="M16 17V6.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
	<!-- crossbar (regulator) and indicator arms -->
	<g stroke="var(--signal, #f5a524)" stroke-linecap="round">
		<path d="M7.5 11 24.5 6" stroke-width="2.4" />
		<path d="M7.5 11 5 5.5" stroke-width="1.8" />
		<path d="M24.5 6 28 10.5" stroke-width="1.8" />
	</g>
	<circle cx="16" cy="8.5" r="1.4" fill="currentColor" />
</svg>

<style>
	.logo {
		flex-shrink: 0;
		overflow: visible;
	}
</style>
