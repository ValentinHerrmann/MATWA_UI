<script lang="ts">
  import { tick } from 'svelte';

  /**
   * Shows the `data-tip` text of icon buttons on hover and keyboard focus. Mounted once in the root layout; a popover, so
   * that it also lies above open dialogs. Only for the eye: the button carries the same text as its `aria-label`.
   */
  let el: HTMLDivElement | undefined = $state();
  let text = $state('');
  let timer: ReturnType<typeof setTimeout> | undefined;
  let owner: HTMLElement | null = null;

  const find = (e: Event) => (e.target instanceof Element ? e.target.closest<HTMLElement>('[data-tip]') : null);

  async function show(target: HTMLElement) {
    text = target.dataset.tip ?? '';
    await tick();
    if (!el || !text || owner !== target || !target.isConnected) return;
    if (el.matches(':popover-open')) el.hidePopover();
    el.showPopover();
    const r = target.getBoundingClientRect();
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    el.style.left = `${Math.max(8, Math.min(r.left + r.width / 2 - w / 2, document.documentElement.clientWidth - w - 8))}px`;
    el.style.top = `${r.top - h - 6 >= 8 ? r.top - h - 6 : r.bottom + 6}px`;
  }
  function start(target: HTMLElement | null, delay: number) {
    if (!target || target === owner) return;
    hide();
    owner = target;
    timer = setTimeout(() => void show(target), delay);
  }
  function hide() {
    clearTimeout(timer);
    owner = null;
    if (el?.matches(':popover-open')) el.hidePopover();
  }
</script>

<svelte:document
  onpointerover={(e) => e.pointerType === 'mouse' && start(find(e), 150)}
  onpointerout={(e) => owner && !(e.relatedTarget instanceof Node && owner.contains(e.relatedTarget)) && hide()}
  onfocusin={(e) => e.target instanceof Element && e.target.matches(':focus-visible') && start(find(e), 0)}
  onfocusout={hide}
  onclickcapture={hide}
  onkeydown={(e) => e.key === 'Escape' && hide()}
/>
<svelte:window onscrollcapture={hide} />

<div
  bind:this={el}
  popover="manual"
  class="no-print pointer-events-none fixed inset-auto m-0 max-w-[min(20rem,calc(100vw-1rem))] rounded-md border border-neutral-700 bg-neutral-900 px-2.5 py-1.5 text-xs text-white dark:border-neutral-600 dark:bg-neutral-800"
  aria-hidden="true"
>
  {text}
</div>
