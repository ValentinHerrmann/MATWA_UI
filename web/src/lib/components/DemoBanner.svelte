<script lang="ts">
  import Icon from './Icon.svelte';
  import { t } from '$lib/i18n/index.svelte';

  /**
   * Marks the read-only demo survey on every page of it, so nobody mistakes it for a real survey or wonders why changes
   * are not saved. `studentHref` (teacher view) links to the student view; `accessCode` is shown to try it out.
   */
  let { view, studentHref = null, accessCode = null }: { view: 'admin' | 'student'; studentHref?: string | null; accessCode?: string | null } = $props();
</script>

<aside
  class="no-print flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 rounded-lg bg-amber-100 px-4 py-2 text-sm text-amber-950 dark:bg-amber-950/50 dark:text-amber-200"
  aria-label={t('demo.badge')}
  data-testid="demo-banner"
>
  <p class="min-w-0">
    <strong class="font-semibold">{view === 'admin' ? t('demo.adminTitle') : t('demo.studentTitle')}.</strong>
    {#if accessCode}{t('demo.accessCode')}: <span class="font-mono font-semibold">{accessCode}</span>{/if}
  </p>
  <p class="flex flex-wrap gap-x-5 gap-y-1 font-medium">
    {#if view === 'admin' && studentHref}
      <a class="hit py-1 underline underline-offset-4" href={studentHref} target="_blank" rel="noopener">{t('demo.toStudent')} <Icon name="external" class="inline h-4 w-4" /></a>
    {:else if view === 'student'}
      <a class="hit py-1 underline underline-offset-4" href="/demo">{t('demo.toAdmin')}</a>
    {/if}
    <a class="hit py-1 underline underline-offset-4" href="/new">{t('demo.createOwn')}</a>
  </p>
</aside>
