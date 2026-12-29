<script lang="ts" module>
  export interface ExportItem {
    label: string;
    onclick: () => void;
    hint?: string;
  }
</script>

<script lang="ts">
  import Icon from './Icon.svelte';
  import { t } from '$lib/i18n/index.svelte';
  let { items, label = '', align = 'right', size = '' }: { items: ExportItem[]; label?: string; align?: 'left' | 'right'; size?: '' | 'sm' } = $props();
  let el: HTMLDetailsElement | undefined = $state();
  // Fixed position, so the menu is not clipped by scrollable tables it sits in.
  let pos = $state('');
  // The menu is only rendered while open: a closed <details> still lays out its fixed-position content,
  // which widened the page on phones.
  let isOpen = $state(false);
  function place() {
    isOpen = !!el?.open;
    if (!el?.open) return;
    const r = el.querySelector('summary')!.getBoundingClientRect();
    const w = Math.min(288, window.innerWidth - 16);
    const left = align === 'right' ? Math.max(8, r.right - w) : Math.max(8, Math.min(r.left, window.innerWidth - w - 8));
    const below = window.innerHeight - r.bottom > 260;
    pos = `width:${w}px;left:${left}px;` + (below ? `top:${r.bottom + 4}px` : `bottom:${window.innerHeight - r.top + 4}px`);
  }
  function pick(i: ExportItem) {
    if (el) el.open = false;
    i.onclick();
  }
  /** Arrow keys move through the menu; Escape closes it and returns to its button. */
  function onKey(e: KeyboardEvent) {
    if (!el?.open) return;
    if (e.key === 'Escape') {
      e.preventDefault(); // inside a dialog: close the menu, not the dialog
      el.open = false;
      el.querySelector('summary')?.focus();
      return;
    }
    const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
    if (!step || !el.contains(document.activeElement)) return;
    e.preventDefault();
    const entries = [...el.querySelectorAll<HTMLElement>('[role=menuitem]')];
    const at = entries.indexOf(document.activeElement as HTMLElement);
    entries[(at + step + entries.length + (at < 0 && step < 0 ? 1 : 0)) % entries.length]?.focus();
  }
  function onWindowClick(e: MouseEvent) {
    if (el?.open && !el.contains(e.target as Node)) el.open = false;
  }
</script>

<svelte:window
  onclick={onWindowClick}
  onkeydown={onKey}
  onscroll={() => el?.open && (el.open = false)}
  onresize={() => el?.open && (el.open = false)}
/>

<details bind:this={el} class="inline-block" ontoggle={place}>
  <summary class="btn-secondary {size === 'sm' ? 'btn-sm' : ''} cursor-pointer list-none [&::-webkit-details-marker]:hidden">
    <Icon name="download" class="h-4 w-4" />
    {label || t('export.button')}
    <Icon name="down" class="h-3.5 w-3.5" />
  </summary>
  {#if isOpen}
  <div
    class="fixed z-50 max-h-[70dvh] overflow-y-auto rounded-md border border-neutral-200 bg-white py-1 shadow-lg dark:border-neutral-700 dark:bg-neutral-900"
    style={pos}
    role="menu"
  >
    {#each items as i, k (k)}
      <button type="button" role="menuitem" class="block min-h-[44px] w-full px-3 py-2 text-left text-sm hover:bg-neutral-100 dark:hover:bg-neutral-800" onclick={() => pick(i)}>
        {i.label}
        {#if i.hint}<span class="block text-xs text-neutral-600 dark:text-neutral-400">{i.hint}</span>{/if}
      </button>
    {/each}
  </div>
  {/if}
</details>
