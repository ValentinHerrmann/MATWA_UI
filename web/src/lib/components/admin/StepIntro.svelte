<script lang="ts">
  import type { Snippet } from 'svelte';
  import InfoTip from '../InfoTip.svelte';

  /**
   * The first card of an admin page: how things stand ("28 answers"), one sentence at most, and the next thing to do.
   * Longer explanations go behind the (i).
   */
  let {
    headline,
    text = '',
    help,
    actions,
    children,
  }: { headline: string; text?: string; help?: { label: string; text: string }; actions?: Snippet; children?: Snippet } = $props();
</script>

<header class="card flex flex-col gap-x-10 gap-y-5 lg:flex-row lg:items-center lg:justify-between">
  <div class="min-w-0">
    <h2 class="page-title">{headline}</h2>
    {#if text}<p class="mt-1 text-neutral-600 dark:text-neutral-400">{text}{#if help}&nbsp;<InfoTip {...help} />{/if}</p>{/if}
    {@render children?.()}
  </div>
  {#if actions}<div class="flex flex-wrap items-center gap-x-4 gap-y-3 lg:shrink-0 lg:justify-end">{@render actions()}</div>{/if}
</header>
