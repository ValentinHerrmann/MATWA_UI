<script lang="ts">
  import type { Snippet } from 'svelte';
  import { t } from '$lib/i18n/index.svelte';
  import Icon from './Icon.svelte';
  let {
    open = $bindable(false),
    title,
    children,
    footer,
    wide = false,
    compact = false,
  }: { open?: boolean; title: string; children: Snippet; footer?: Snippet; wide?: boolean; compact?: boolean } = $props();
  let dialog: HTMLDialogElement | undefined = $state();
  $effect(() => {
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      // Questions that destroy something start on "Cancel".
      dialog.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    }
    if (!open && dialog.open) dialog.close();
  });
</script>

<!--
  Phones: a full-screen sheet, so long forms and lists get the whole screen and the action buttons stay in reach.
  With `compact` (short questions) and from `sm` up: a centred dialog, as high as its content. Header and footer stay put; only the body scrolls.
-->
<dialog
  bind:this={dialog}
  onclose={() => {
    // The event arrives late: by then the dialog may be open again, for the next question.
    if (!dialog?.open) open = false;
  }}
  class="{compact ? 'm-auto h-fit max-h-[90dvh] w-[calc(100%-2rem)] max-w-full rounded-md border' : 'm-0 h-[100dvh] max-h-[100dvh] w-full max-w-full'} overscroll-contain bg-white p-0 text-neutral-800 shadow-lg backdrop:bg-neutral-900/50 open:flex open:flex-col sm:m-auto sm:h-fit sm:max-h-[90dvh] sm:w-[calc(100%-2rem)] sm:rounded-md sm:border border-neutral-300 dark:border-neutral-700 {wide ? 'sm:max-w-5xl' : 'sm:max-w-lg'} dark:bg-neutral-900 dark:text-neutral-200"
>
  {#if open}
    <div class="flex shrink-0 items-center justify-between gap-3 border-b border-neutral-200 py-2 pr-2 pl-4 pt-[max(0.5rem,env(safe-area-inset-top))] sm:py-2 sm:pr-3 sm:pl-5 dark:border-neutral-800">
      <h2 class="min-w-0 text-base font-semibold break-anywhere">{title}</h2>
      <button class="btn-icon" aria-label={t('common.close')} data-tip={t('common.close')} onclick={() => (open = false)}><Icon name="close" /></button>
    </div>
    <div class="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-5">{@render children()}</div>
    {#if footer}
      <div class="flex shrink-0 flex-wrap justify-end gap-2 border-t border-neutral-200 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] max-sm:[&>button]:flex-1 sm:px-5 dark:border-neutral-800">{@render footer()}</div>
    {/if}
  {/if}
</dialog>
