<script lang="ts">
  import type { Snippet } from 'svelte';

  /**
   * The top of an admin page. The headline says how things stand ("28 answers"), since the step bar right above already
   * names the step; next to it the main action(s).
   */
  let { headline, text = '', actions, children }: { headline: string; text?: string; actions?: Snippet; children?: Snippet } = $props();
</script>

<header class="flex flex-col gap-x-10 gap-y-5 lg:flex-row lg:items-end lg:justify-between">
  <div class="min-w-0">
    <h2 class="page-title">{headline}</h2>
    {#if text}<p class="mt-2 max-w-prose text-neutral-600 dark:text-neutral-400">{text}</p>{/if}
    {@render children?.()}
  </div>
  {#if actions}<div class="flex flex-wrap items-center gap-x-4 gap-y-3 lg:shrink-0 lg:justify-end">{@render actions()}</div>{/if}
</header>
