<script lang="ts">
	import type { Point } from '#lib/about.ts';
	let { points, compact = false }: { points: Point[]; compact?: boolean } = $props();
</script>

<ul class="points" class:compact>
	{#each points as p (p.title)}
		<li>
			<h3>{p.title}</h3>
			<p>{p.body}</p>
		</li>
	{/each}
</ul>
