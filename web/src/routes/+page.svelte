<script lang="ts">
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import type { PublicConfigDto } from '@matwa/shared';
  import { api } from '$lib/api';
  import { t } from '$lib/i18n/index.svelte';

  /** Whether the server offers the read-only demo survey. */
  let demo = $state(false);
  onMount(() => {
    api.get<PublicConfigDto>('/api/config').then((c) => (demo = c.demo), () => {});
  });

  let link = $state('');
  let linkError = $state(false);
  function openLink(e: SubmitEvent) {
    e.preventDefault();
    try {
      const u = new URL(link.trim(), window.location.origin);
      if (u.origin !== window.location.origin || !/^\/(s|r|a)\/[a-z0-9]+$/.test(u.pathname)) throw new Error();
      if (u.pathname.startsWith('/a/')) window.location.href = u.pathname + u.hash;
      else goto(u.pathname);
    } catch {
      linkError = true;
    }
  }
</script>

<svelte:head><title>{t('app.name')}</title></svelte:head>

<!-- Teachers start on the left; anyone who was sent a link needs only the small card beside it. -->
<div class="mx-auto grid max-w-6xl gap-x-16 gap-y-12 sm:pt-8 lg:grid-cols-[minmax(0,1fr)_22rem]">
  <section>
    <h1 class="max-w-2xl text-3xl leading-tight font-semibold text-balance hyphens-manual text-neutral-900 sm:text-5xl sm:leading-[1.1] dark:text-white">{t('home.title')}</h1>
    <p class="mt-5 max-w-prose">{t('home.subtitle')}</p>
    <div class="mt-7 flex flex-wrap items-center gap-3">
      <a href="/new" class="btn-primary btn-lg max-sm:w-full">{t('home.create')}</a>
      {#if demo}<a href="/demo" class="btn-secondary btn-lg max-sm:w-full" data-testid="home-demo">{t('home.demo')}</a>{/if}
    </div>
    {#if demo}<p class="mt-3 text-sm text-neutral-600 dark:text-neutral-400">{t('home.demoHint')}</p>{/if}
  </section>

  <section class="card self-start">
    <h2 id="have-link" class="section-title">{t('home.haveLink')}</h2>
    <form class="mt-3 flex gap-2" onsubmit={openLink}>
      <input class="input min-w-0 flex-1" bind:value={link} placeholder="https://…/s/abc123" aria-labelledby="have-link" aria-invalid={linkError} aria-describedby="link-error" oninput={() => (linkError = false)} />
      <button class="btn-secondary">{t('home.open')}</button>
    </form>
    {#if linkError}<p id="link-error" class="mt-2 text-sm text-red-700 dark:text-red-400" role="alert">{t('home.badLink')}</p>{/if}
  </section>
</div>
