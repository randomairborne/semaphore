<script lang="ts">
	import Logo from './Logo.svelte';
	import PointList from './PointList.svelte';
	import { DEPLOYMENT, FEATURES, INTRO, PRIVACY, RUN_RECIPES, TAGLINE, eyebrow, footer, runBy } from '#lib/about.ts';

	/** config.toml's [organization] name, if this instance is run by a named company. */
	let { organization = null }: { organization?: string | null } = $props();
</script>

<div class="landing">
	<header class="landing-nav">
		<a href="/" class="landing-brand"><Logo size={30} title={null} /><span>Semaphore</span></a>
		<nav>
			<a href="/login">Log in</a>
			<a href="/register" class="button">Create account</a>
		</nav>
	</header>

	<section class="hero">
		<div>
			<p class="eyebrow">{eyebrow(organization)}</p>
			<h1>{TAGLINE}</h1>
			<p class="lede">{INTRO}</p>
			{#if organization}<p class="run-by-banner">{runBy(organization)}</p>{/if}
			<div class="cta">
				<a href="/register" class="button">Create an account</a>
				<a href="/login" class="button ghost">Log in</a>
			</div>
			<ul class="pills" aria-label="At a glance">
				<li>No cloud</li>
				<li>No telemetry</li>
				<li>Your servers, your data</li>
			</ul>
		</div>
		<div class="hero-mark" aria-hidden="true"><Logo size={168} title={null} /></div>
	</section>

	<section class="landing-section">
		<h2>Private by design</h2>
		<PointList points={PRIVACY} />
	</section>

	<section class="landing-section">
		<h2>What you get</h2>
		<PointList points={FEATURES} />
	</section>

	<section class="landing-section">
		<h2>Running Semaphore</h2>
		<p class="muted">Semaphore handles chat; your infrastructure handles the perimeter.</p>
		<PointList points={DEPLOYMENT} />
		{#each RUN_RECIPES as recipe (recipe.caption)}
			<figure class="run">
				<figcaption>{recipe.caption}</figcaption>
				<pre><code>{recipe.code}</code></pre>
			</figure>
		{/each}
	</section>

	<footer class="landing-footer">
		<Logo size={20} title={null} />
		<p>{footer(organization)}</p>
	</footer>
</div>
