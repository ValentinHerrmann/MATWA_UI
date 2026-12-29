<script lang="ts">
  import '../app.css';
  import { onMount, type Snippet } from 'svelte';
  import { i18n, initLocale, setLocale, t } from '$lib/i18n/index.svelte';
  import Icon from '$components/Icon.svelte';
  import Tooltip from '$components/Tooltip.svelte';
  import AskDialog from '$components/AskDialog.svelte';
  import { initTheme, theme, toggleTheme } from '$lib/theme.svelte';

  let { children }: { children: Snippet } = $props();
  let ready = $state(false);
  onMount(() => {
    initLocale();
    initTheme();
    ready = true;
  });
</script>

<div class="flex min-h-screen flex-col">
  <header class="no-print bg-white dark:bg-neutral-900">
    <div class="flex w-full items-center justify-between gap-2 px-safe [--pad-x:0.75rem] sm:[--pad-x:1.5rem] lg:[--pad-x:2rem] pt-[max(0.5rem,env(safe-area-inset-top))] pb-2 sm:gap-4">
      <a href="/" class="flex min-h-[44px] min-w-0 items-center gap-2 text-neutral-900 sm:gap-3 dark:text-white">
        <img src="/favicon.svg" alt="" class="h-7 w-7 shrink-0" />
        <span class="truncate text-lg font-semibold">{t('app.name')}</span>
      </a>
      <div class="flex shrink-0 items-center gap-1 sm:gap-4">
      <button
        class="btn-icon"
        onclick={toggleTheme}
        aria-label={theme.dark ? t('app.toLight') : t('app.toDark')}
        data-tip={theme.dark ? t('app.toLight') : t('app.toDark')}
      >
        <Icon name={theme.dark ? 'sun' : 'moon'} />
      </button>
      <div class="flex items-center text-sm" role="group" aria-label={t('app.language')}>
        {#each ['de', 'en'] as const as l, i (l)}
          {#if i > 0}<span class="px-1 text-neutral-300 dark:text-neutral-600" aria-hidden="true">|</span>{/if}
          <button
            class="min-h-[44px] min-w-[44px] px-2 font-medium {i18n.locale === l
              ? 'text-brand-700 underline decoration-2 underline-offset-4 dark:text-brand-300'
              : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white'}"
            aria-pressed={i18n.locale === l}
            onclick={() => setLocale(l)}>{l.toUpperCase()}</button
          >
        {/each}
      </div>
      </div>
    </div>
  </header>
  <main class="w-full min-w-0 flex-1 px-safe [--pad-x:0.75rem] sm:[--pad-x:1.5rem] lg:[--pad-x:2rem] py-5 sm:py-8">
    {#if ready}
      {@render children()}
    {/if}
  </main>
  <footer class="no-print text-xs text-neutral-600 dark:border-neutral-800 dark:text-neutral-400">
    <div class="flex w-full flex-wrap items-center justify-between gap-2 px-safe [--pad-x:0.75rem] sm:[--pad-x:1.5rem] lg:[--pad-x:2rem] pt-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
      <span>{t('app.footer')}</span>
      <nav class="flex flex-wrap gap-x-4 gap-y-2" aria-label={t('legal.imprint')}>
        <a class="hit underline underline-offset-2 hover:text-neutral-800 dark:hover:text-neutral-200" href="/impressum">{t('legal.imprint')}</a>
        <a class="hit underline underline-offset-2 hover:text-neutral-800 dark:hover:text-neutral-200" href="/datenschutz">{t('legal.privacy')}</a>
      </nav>
    </div>
  </footer>
</div>
<AskDialog />
<Tooltip />
