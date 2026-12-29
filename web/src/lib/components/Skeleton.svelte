<script lang="ts">
  import { t } from '$lib/i18n/index.svelte';

  /** The outline of a page while it loads. Stays invisible at first, so that fast answers do not flicker. */
  let { wide = false }: { wide?: boolean } = $props();
</script>

<div class="late mx-auto space-y-4 {wide ? 'max-w-6xl' : 'max-w-3xl'}" role="status">
  <span class="sr-only">{t('common.loading')}</span>
  <div class="h-7 w-2/3 max-w-sm rounded-md bg-brand-200 dark:bg-neutral-800" aria-hidden="true"></div>
  {#each wide ? [0, 1] : [0] as i (i)}
    <div class="card space-y-4" aria-hidden="true">
      <div class="h-6 w-1/2 rounded-md bg-neutral-200 dark:bg-neutral-800"></div>
      <div class="h-4 w-full rounded-md bg-neutral-100 dark:bg-neutral-800"></div>
      <div class="h-4 w-4/5 rounded-md bg-neutral-100 dark:bg-neutral-800"></div>
    </div>
  {/each}
</div>

<style>
  .late {
    animation: appear 100ms ease-out 150ms both;
  }
  @keyframes appear {
    from {
      opacity: 0;
    }
  }
</style>
