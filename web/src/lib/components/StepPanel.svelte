<script lang="ts">
  import { untrack, type Snippet } from 'svelte';

  /** One screen of a guided form, headed by its question. Stays mounted while hidden, so nothing typed or uploading is lost. */
  let { active, title, text = '', children }: { active: boolean; title: string; text?: string; children: Snippet } = $props();
  let heading: HTMLHeadingElement | undefined = $state();
  let was = untrack(() => active);

  // Keyboard and screen readers continue at the new question; not on the first page view.
  $effect(() => {
    if (active && !was) {
      window.scrollTo({ top: 0 });
      heading?.focus({ preventScroll: true });
    }
    was = active;
  });
</script>

<section hidden={!active}>
  <h1 bind:this={heading} tabindex="-1" class="page-title outline-none">{title}</h1>
  {#if text}<p class="mt-2 text-neutral-600 dark:text-neutral-400">{text}</p>{/if}
  <div class="mt-6 space-y-5">{@render children()}</div>
</section>
