<script lang="ts">
  import { dndzone, TRIGGERS, type DndEvent } from 'svelte-dnd-action';
  import { untrack } from 'svelte';
  import { flip } from 'svelte/animate';
  import { countChoices, type FileDto, type Ranking } from '@matwa/shared';
  import { t } from '$lib/i18n/index.svelte';
  import Icon from './Icon.svelte';
  import Markdown from './Markdown.svelte';
  import FileList from './FileList.svelte';
  import { withoutEmbedded } from '$lib/markdownImages';

  interface Project {
    id: number;
    title: string;
    descriptionMd?: string;
    capacity?: number;
    files?: FileDto[];
  }

  let {
    projects,
    ranking = $bindable([]),
    min,
    max,
    disabled = false,
    showDetails = true,
    keepGaps = false,
    stacked = false,
  }: {
    projects: Project[];
    ranking?: Ranking;
    min: number;
    max: number;
    disabled?: boolean;
    showDetails?: boolean;
    /** Removing a choice leaves its rank empty (null) instead of moving the later choices up. */
    keepGaps?: boolean;
    /** The chosen options always above the remaining ones, also on wide screens. */
    stacked?: boolean;
  } = $props();

  /** A project, or an empty rank with a unique negative id. */
  type Item = { id: number };
  const isGap = (item: Item) => item.id < 0;
  let lastGap = 0;
  const newGap = (): Item => ({ id: --lastGap });
  const byId = $derived(new Map(projects.map((p) => [p.id, p])));
  let ranked = $state<Item[]>([]);
  let available = $state<Item[]>([]);
  let dragging = $state(false);
  let announcement = $state('');
  let expanded = $state<Record<number, boolean>>({});
  /** No sliding rows for people who asked for less motion. */
  const flipMs = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 150;

  const toRanking = (items: Item[]): Ranking => items.map((r) => (isGap(r) ? null : r.id));

  /** Empty ranks at the end mean nothing. */
  function trimmed(items: Item[]): Item[] {
    let end = items.length;
    while (end > 0 && isGap(items[end - 1]!)) end--;
    return items.slice(0, end);
  }
  function rebuild(ids: Ranking) {
    const valid = ids.filter((id) => id === null || byId.has(id));
    ranked = valid.map((id) => (id === null ? newGap() : { id }));
    available = projects.filter((p) => !valid.includes(p.id)).map((p) => ({ id: p.id }));
  }

  // Fill the lists before the first render: the drag library only makes items draggable that exist when it is set up.
  untrack(() => rebuild(ranking));

  // Sync from the bound prop (initial value, external resets) when not dragging.
  $effect(() => {
    const ids = ranking;
    void projects;
    if (dragging) return;
    const current = toRanking(ranked);
    if (ids.length !== current.length || ids.some((v, i) => v !== current[i]) || available.length + countChoices(current) !== projects.length) {
      rebuild(ids);
    }
  });

  function commit(msg?: string) {
    ranked = trimmed(ranked.filter((r) => isGap(r) || byId.has(r.id)));
    ranking = toRanking(ranked);
    if (msg) announcement = msg;
  }

  const chosen = $derived(countChoices(toRanking(ranked)));
  const full = $derived(chosen >= max);
  const title = (id: number) => (id < 0 ? t('rank.gap') : (byId.get(id)?.title ?? ''));

  function add(id: number) {
    if (disabled || full) return;
    available = available.filter((a) => a.id !== id);
    ranked = [...ranked, { id }];
    commit(t('rank.announceAdded', { title: title(id), rank: ranked.length }));
  }
  function remove(id: number) {
    if (disabled) return;
    const emptied = keepGaps && id > 0;
    ranked = emptied ? ranked.map((r) => (r.id === id ? newGap() : r)) : ranked.filter((r) => r.id !== id);
    available = projects.filter((p) => !ranked.some((r) => r.id === p.id)).map((p) => ({ id: p.id }));
    commit(id < 0 ? t('rank.announceGapClosed') : t(emptied ? 'rank.announceEmptied' : 'rank.announceRemoved', { title: title(id) }));
  }
  function move(idx: number, delta: number) {
    const j = idx + delta;
    if (disabled || j < 0 || j >= ranked.length) return;
    const next = ranked.slice();
    [next[idx], next[j]] = [next[j]!, next[idx]!];
    ranked = next;
    commit(t('rank.announceMoved', { title: title(next[j]!.id), rank: j + 1 }));
  }

  /** Copy of the ranked list before the current drag, to know which rank a choice left (the library edits lists in place). */
  let before: Item[] = [];
  function considerRanked(e: CustomEvent<DndEvent<Item>>) {
    const { trigger } = e.detail.info;
    if (trigger === TRIGGERS.DRAG_STARTED) before = ranked.slice();
    // A keyboard drag ends with this event instead of a finalize.
    dragging = trigger !== TRIGGERS.DRAG_STOPPED;
    ranked = e.detail.items;
  }
  function finalizeRanked(e: CustomEvent<DndEvent<Item>>) {
    const { trigger, id } = e.detail.info;
    const draggedOut = trigger === TRIGGERS.DROPPED_INTO_ANOTHER && before.some((r) => r.id === Number(id));
    if (keepGaps && draggedOut && Number(id) > 0) ranked = before.map((r) => (r.id === Number(id) ? newGap() : r));
    else ranked = keepGaps ? e.detail.items : e.detail.items.slice(0, max);
    dragging = false;
    commit();
    before = ranked.slice(); // a keyboard drag goes on after every step
  }
  function considerAvailable(e: CustomEvent<DndEvent<Item>>) {
    dragging = e.detail.info.trigger !== TRIGGERS.DRAG_STOPPED;
    available = e.detail.items;
  }
  function finalizeAvailable(e: CustomEvent<DndEvent<Item>>) {
    available = e.detail.items.filter((a) => !isGap(a)); // an empty rank dragged out is gone
    dragging = false;
    commit();
  }
</script>

<div class="grid gap-6 [&>*]:min-w-0 {stacked ? '' : 'lg:grid-cols-2'}">
  <!-- Ranked list -->
  <section aria-labelledby="ranked-title" class="order-1 {stacked ? '' : 'lg:order-2'}">
    <div class="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
      <h3 id="ranked-title" class="text-sm font-semibold">{t('rank.yourRanking')}</h3>
      <span class="text-xs {chosen < min ? 'text-amber-700 dark:text-amber-300' : 'text-emerald-700 dark:text-emerald-400'}" aria-live="polite">
        {t('rank.counter', { n: chosen, min, max })}
      </span>
    </div>
    <ol
      class="min-h-24 space-y-2 {ranked.length ? '' : 'rounded-lg border border-dashed border-neutral-400 dark:border-neutral-600'}"
      use:dndzone={{ items: ranked, flipDurationMs: flipMs, type: 'projects', dragDisabled: disabled, dropFromOthersDisabled: full, dropTargetStyle: {} }}
      onconsider={considerRanked}
      onfinalize={finalizeRanked}
      aria-label={t('rank.yourRanking')}
    >
      {#each ranked as item, idx (item.id)}
        <li animate:flip={{ duration: flipMs }} class="flex items-center gap-3 rounded-lg border p-2 pl-3 {isGap(item) ? 'border-dashed border-neutral-400 dark:border-neutral-600' : 'border-brand-200 bg-brand-50 dark:border-neutral-700 dark:bg-neutral-800'}">
          <span class="w-6 shrink-0 text-xl font-semibold tabular-nums {isGap(item) ? 'text-neutral-600 dark:text-neutral-400' : 'text-brand-700 dark:text-brand-300'}">{idx + 1}</span>
          <span class="min-w-0 flex-1 cursor-grab break-anywhere hyphens-auto {isGap(item) ? 'text-neutral-600 dark:text-neutral-400' : 'font-medium'}">{title(item.id)}</span>
          <!-- Phones: up and down stacked, remove beside them, so the title keeps most of the row. -->
          <div class="grid shrink-0 grid-flow-col grid-rows-2 sm:flex">
            <button type="button" class="btn-icon" disabled={disabled || idx === 0} onclick={() => move(idx, -1)} aria-label={t('rank.moveUp', { title: title(item.id) })} data-tip={t('rank.moveUp', { title: title(item.id) })}><Icon name="up" class="h-4 w-4" /></button>
            <button type="button" class="btn-icon" disabled={disabled || idx === ranked.length - 1} onclick={() => move(idx, 1)} aria-label={t('rank.moveDown', { title: title(item.id) })} data-tip={t('rank.moveDown', { title: title(item.id) })}><Icon name="down" class="h-4 w-4" /></button>
            <button type="button" class="btn-icon row-span-2 max-sm:h-full" disabled={disabled} onclick={() => remove(item.id)} aria-label={isGap(item) ? t('rank.closeGap', { rank: idx + 1 }) : t('rank.remove', { title: title(item.id) })} data-tip={isGap(item) ? t('rank.closeGap', { rank: idx + 1 }) : t('rank.remove', { title: title(item.id) })}><Icon name="close" class="h-4 w-4" /></button>
          </div>
        </li>
      {/each}
      {#if ranked.length === 0}
        <li class="px-3 py-6 text-center text-sm text-neutral-600 dark:text-neutral-400">{t('rank.emptyHint')}</li>
      {/if}
    </ol>
  </section>

  <!-- Available projects -->
  <section aria-labelledby="available-title" class="order-2 {stacked ? '' : 'lg:order-1'}">
    <h3 id="available-title" class="mb-2 text-sm font-semibold">{t('rank.available')}</h3>
    <ul
      class="sheet rows min-h-24"
      use:dndzone={{ items: available, flipDurationMs: flipMs, type: 'projects', dragDisabled: disabled, dropTargetStyle: {} }}
      onconsider={considerAvailable}
      onfinalize={finalizeAvailable}
      aria-label={t('rank.available')}
    >
      {#each available as item (item.id)}
        {@const p = byId.get(item.id)}
        <li animate:flip={{ duration: flipMs }} class="bg-white first:rounded-t-lg last:rounded-b-lg dark:bg-neutral-900">
          <div class="flex flex-wrap items-center gap-2 py-1.5 pr-2 pl-3">
            <span class="min-w-0 flex-1 basis-36 cursor-grab text-sm break-anywhere">{p?.title}</span>
            <span class="ml-auto flex shrink-0 items-center gap-1">
            {#if showDetails && (p?.descriptionMd || p?.files?.length)}
              <button type="button" class="btn-ghost btn-sm !min-h-[44px]" aria-expanded={!!expanded[item.id]} onclick={() => (expanded[item.id] = !expanded[item.id])}>
                {expanded[item.id] ? t('common.less') : t('common.details')}
              </button>
            {/if}
            <button type="button" class="btn-secondary btn-sm !min-h-[44px]" disabled={disabled || full} onclick={() => add(item.id)} aria-label={t('rank.add', { title: p?.title ?? '' })}>
              + {t('rank.addShort')}
            </button>
            </span>
          </div>
          {#if expanded[item.id] && p}
            <div class="space-y-3 border-t border-neutral-200 px-3 py-3 dark:border-neutral-700">
              {#if p.capacity}<p class="text-xs text-neutral-600 dark:text-neutral-400">{t('rank.places', { n: p.capacity })}</p>{/if}
              {#if p.descriptionMd}<Markdown source={p.descriptionMd} />{/if}
              {#if withoutEmbedded(p.files ?? [], p.descriptionMd).length}<FileList files={withoutEmbedded(p.files ?? [], p.descriptionMd)} />{/if}
            </div>
          {/if}
        </li>
      {/each}
      {#if available.length === 0}
        <li class="px-3 py-6 text-center text-sm text-neutral-600 dark:text-neutral-400">{t('rank.allRanked')}</li>
      {/if}
    </ul>
    {#if full && available.length > 0}
      <p class="hint">{t('rank.maxReached', { max })}</p>
    {/if}
  </section>
</div>
<p class="sr-only" aria-live="assertive">{announcement}</p>
