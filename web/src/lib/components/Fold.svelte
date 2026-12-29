<script lang="ts">
  import type { Snippet } from 'svelte';
  import Icon from './Icon.svelte';

  /**
   * Something most people do not need right now, folded behind its title. `value` says what is inside or how it is set,
   * so it need not be opened to find out. `card`: a card of its own; otherwise a row inside a card.
   */
  let {
    title,
    value = '',
    card = false,
    open = $bindable(false),
    children,
  }: { title: string; value?: string; card?: boolean; open?: boolean; children: Snippet } = $props();
</script>

<!-- A field the browser finds invalid has to be visible, or saving fails without a word. -->
<details bind:open oninvalidcapture={(e) => (e.currentTarget.open = true)} class={card ? 'card !p-0' : 'rounded-lg border border-neutral-200 dark:border-neutral-700'}>
  <summary
    class="flex cursor-pointer list-none items-center gap-3 hover:bg-brand-50 dark:hover:bg-neutral-800 [&::-webkit-details-marker]:hidden {card
      ? 'rounded-xl px-4 py-4 sm:px-6'
      : 'rounded-lg px-4 py-3'}"
  >
    <span class="min-w-0 flex-1">
      <span class="block font-medium break-anywhere text-neutral-900 dark:text-white">{title}</span>
      {#if value}<span class="block text-sm break-anywhere text-neutral-600 dark:text-neutral-400">{value}</span>{/if}
    </span>
    <Icon name="down" class="h-5 w-5 text-neutral-600 transition-transform duration-150 ease-out motion-reduce:transition-none dark:text-neutral-400 {open ? 'rotate-180' : ''}" />
  </summary>
  <div class={card ? 'px-4 pt-1 pb-5 sm:px-6' : 'px-4 pt-2 pb-4'}>{@render children()}</div>
</details>
