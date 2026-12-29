<script lang="ts">
  import { countChoices, isRandomEntry, type Ranking, type SubmissionDto } from '@matwa/shared';
  import { Action } from '$lib/action.svelte';
  import type { AdminData } from '$lib/adminData.svelte';
  import { api, ApiError } from '$lib/api';
  import { ask } from '$lib/ask.svelte';
  import { answersTable, answersText, demandStats, demandTable, fileStem, mimeOf, toDelimited, type TableFormat } from '$lib/exporters';
  import { downloadText, formatDate, runPool } from '$lib/format';
  import { i18n, t } from '$lib/i18n/index.svelte';
  import { Check } from '$lib/check.svelte';
  import FieldError from '../FieldError.svelte';
  import AnswerImportDialog from '../AnswerImportDialog.svelte';
  import ExportMenu from '../ExportMenu.svelte';
  import MissingStudentsDialog from '../MissingStudentsDialog.svelte';
  import Modal from '../Modal.svelte';
  import InfoTip from '../InfoTip.svelte';
  import RankingEditor from '../RankingEditor.svelte';
  import DemandTable from './DemandTable.svelte';

  let { data }: { data: AdminData } = $props();
  const survey = $derived(data.survey!);
  const subs = $derived(data.subs);
  /** The demo survey: answers can be opened, filtered and exported, not changed. */
  const ro = $derived(survey.demo);

  type Filter = 'all' | 'unlocked' | 'admin' | 'comment' | 'random';
  type SortKey = 'name' | 'first' | 'count' | 'date';
  const PAGE = 200;
  let query = $state('');
  let filter = $state<Filter>('all');
  let sortKey = $state<SortKey>('name');
  let sortDir = $state<1 | -1>(1);
  let limit = $state(PAGE);
  let selected = $state<Set<number>>(new Set());
  let progress = $state<string | null>(null);
  let importOpen = $state(false);
  let missingOpen = $state(false);
  let editOpen = $state(false);
  let editing = $state<{ id: number | null; name: string; ranking: Ranking; random: boolean; comment: string; locked: boolean }>({ id: null, name: '', ranking: [], random: false, comment: '', locked: true });
  /** Options that were in the answer when it was opened, or removed from it before. */
  let known = $state<number[]>([]);
  /** Removed options the teacher allows for the random draw all the same. */
  let allowed = $state<number[]>([]);
  const removedNow = $derived(known.filter((id) => !editing.ranking.includes(id)));

  const titles = $derived(new Map(survey.projects.map((p) => [p.id, p.title])));
  const withdrawn = $derived(new Set(survey.projects.filter((p) => p.withdrawn).map((p) => p.id)));
  const activeProjects = $derived(survey.projects.filter((p) => !p.withdrawn));
  const position = $derived(new Map(survey.projects.map((p, i) => [p.id, i])));
  const cols = $derived(Math.max(1, Math.min(3, subs.reduce((m, s) => Math.max(m, s.ranking.length), 0))));
  const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

  const filtered = $derived.by(() => {
    const q = query.trim().toLowerCase();
    return subs.filter((s) => {
      if (filter === 'unlocked' && s.locked) return false;
      if (filter === 'admin' && s.source !== 'admin') return false;
      if (filter === 'comment' && !s.comment) return false;
      if (filter === 'random' && !isRandomEntry(s)) return false;
      if (!q) return true;
      return s.name.toLowerCase().includes(q) || (s.comment ?? '').toLowerCase().includes(q) || s.ranking.some((id) => (titles.get(id ?? 0) ?? '').toLowerCase().includes(q));
    });
  });
  const sorted = $derived.by(() => {
    const cmp: Record<SortKey, (a: SubmissionDto, b: SubmissionDto) => number> = {
      name: (a, b) => collator.compare(a.name, b.name),
      first: (a, b) => (position.get(a.ranking[0] ?? 0) ?? 1e9) - (position.get(b.ranking[0] ?? 0) ?? 1e9) || collator.compare(a.name, b.name),
      count: (a, b) => countChoices(a.ranking) - countChoices(b.ranking),
      date: (a, b) => a.updatedAt - b.updatedAt,
    };
    return filtered.slice().sort((a, b) => cmp[sortKey](a, b) * sortDir);
  });
  const shown = $derived(sorted.slice(0, limit));
  /** Selected rows that pass the current search and filter: bulk actions never touch rows the teacher cannot see. */
  const picked = $derived(filtered.filter((s) => selected.has(s.id)));
  const allShownSelected = $derived(shown.length > 0 && shown.every((s) => selected.has(s.id)));

  function sortBy(k: SortKey) {
    if (sortKey === k) sortDir = sortDir === 1 ? -1 : 1;
    else {
      sortKey = k;
      sortDir = k === 'date' ? -1 : 1;
    }
  }
  const ariaSort = (k: SortKey) => (sortKey === k ? (sortDir === 1 ? 'ascending' : 'descending') : 'none');

  function toggle(id: number) {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    selected = next;
  }
  function toggleAll() {
    selected = allShownSelected ? new Set() : new Set(shown.map((s) => s.id));
  }

  const act = new Action();
  const refresh = () => Promise.all([data.reloadSubs(), data.reloadSurvey(), data.reloadAllocations()]);
  const nameTakenMsg = (e: unknown) => (e instanceof ApiError && e.code === 'NAME_TAKEN' ? t('student.nameTaken') : null);

  async function bulk(kind: 'lock' | 'unlock' | 'delete') {
    const ids = picked.map((s) => s.id);
    if (!ids.length) return;
    if (kind === 'delete' && !(await ask({ title: t('subs.confirmBulkDelete', { n: ids.length }), text: t('common.cannotUndo'), action: t('common.delete'), danger: true }))) return;
    await act.run(async () => {
      try {
        await runPool(
          ids,
          (id) =>
            kind === 'delete'
              ? api.del(`/api/admin/${survey.slug}/submissions/${id}`)
              : api.patch(`/api/admin/${survey.slug}/submissions/${id}`, { locked: kind === 'lock' }),
          (done) => (progress = t('subs.bulkProgress', { done, total: ids.length })),
        );
        if (kind === 'delete') selected = new Set([...selected].filter((id) => !ids.includes(id)));
      } finally {
        progress = null;
        await refresh();
      }
    });
  }

  function openNew() {
    editing = { id: null, name: '', ranking: [], random: false, comment: '', locked: true };
    known = allowed = [];
    act.error = null;
    named.clear();
    editOpen = true;
  }
  function openEdit(s: SubmissionDto) {
    editing = { id: s.id, name: s.name, ranking: s.ranking.filter((id) => id === null || !withdrawn.has(id)), random: isRandomEntry(s), comment: s.comment ?? '', locked: s.locked };
    known = activeProjects.map((p) => p.id).filter((id) => s.ranking.includes(id) || s.removed.includes(id));
    allowed = [];
    act.error = null;
    named.clear();
    editOpen = true;
  }
  const named = new Check(() => (editing.name.trim() ? null : t('student.nameMissing')));
  async function save() {
    act.error = null;
    if (!named.passes('sn')) return;
    if (!editing.random && countChoices(editing.ranking) === 0) {
      act.error = t('subs.rankingMissing');
      return;
    }
    const body = { name: editing.name, ranking: editing.random ? [] : editing.ranking, comment: editing.comment || null };
    const id = editing.id;
    const ok = await act.run(async () => {
      if (id === null) await api.post(`/api/admin/${survey.slug}/submissions`, body);
      else await api.patch(`/api/admin/${survey.slug}/submissions/${id}`, { ...body, removed: removedNow.filter((x) => !allowed.includes(x)), locked: editing.locked });
      await refresh();
    }, nameTakenMsg);
    if (ok) editOpen = false;
  }
  async function removeOne() {
    const id = editing.id;
    if (id === null) return;
    const deleted = await ask({
      title: t('subs.confirmDelete', { name: editing.name }),
      text: t('common.cannotUndo'),
      action: t('common.delete'),
      danger: true,
      run: async () => {
        await api.del(`/api/admin/${survey.slug}/submissions/${id}`);
        await refresh().catch(() => {});
      },
    });
    if (deleted) editOpen = false;
  }

  function exportAs(format: TableFormat | 'txt', onlySelected: boolean) {
    const list = onlySelected ? picked : subs;
    const stem = `${fileStem(survey.title)}-submissions`;
    if (format === 'txt') downloadText(`${stem}.txt`, answersText(survey.title, list, survey.projects, t), mimeOf('txt'));
    else
      downloadText(
        `${stem}.${format}`,
        toDelimited(answersTable(list, survey.projects, t, (ms) => formatDate(ms, i18n.locale, survey.timezone)), format),
        mimeOf(format),
      );
  }
  const exportItems = $derived([
    { label: t('export.answersCsv'), onclick: () => exportAs('csv', false) },
    { label: t('export.answersTsv'), onclick: () => exportAs('tsv', false) },
    { label: t('export.answersTxt'), onclick: () => exportAs('txt', false) },
    ...(picked.length ? [{ label: t('export.selectedOnly', { n: picked.length }), onclick: () => exportAs('csv', true) }] : []),
    {
      label: t('export.demandCsv'),
      onclick: () =>
        downloadText(`${fileStem(survey.title)}-demand.csv`, toDelimited(demandTable(demandStats(subs, activeProjects), t, survey.maxRank), 'csv'), mimeOf('csv')),
    },
  ]);

  const th = 'px-3 py-2.5 font-medium whitespace-nowrap';
</script>

<div class="space-y-4">
  <div class="flex flex-wrap items-end gap-2">
    {#if subs.length}
    <div class="w-full sm:w-64">
      <label class="label" for="subs-search">{t('subs.filter')}</label>
      <input id="subs-search" class="input" type="search" bind:value={query} oninput={() => (limit = PAGE)} />
    </div>
    <div class="max-sm:flex-1">
    <label class="label" for="subs-filter">{t('subs.filterLabel')}</label>
    <select id="subs-filter" class="input sm:w-auto" bind:value={filter}>
      <option value="all">{t('subs.filter.all')}</option>
      <option value="unlocked">{t('subs.filter.unlocked')}</option>
      <option value="admin">{t('subs.filter.admin')}</option>
      <option value="comment">{t('subs.filter.comment')}</option>
      <option value="random">{t('subs.random')}</option>
    </select>
    </div>
    {#if filtered.length !== subs.length}<span class="py-3 text-sm text-neutral-600 tabular-nums dark:text-neutral-400">{t('subs.showing', { shown: filtered.length, total: subs.length })}</span>{/if}
    {/if}
    <div class="flex flex-wrap gap-2 max-sm:w-full {subs.length ? 'sm:ml-auto' : ''}">
      {#if !ro}<button class="btn-secondary" onclick={() => (importOpen = true)} disabled={activeProjects.length === 0}>{t('subs.import')}</button>{/if}
      {#if !ro}<button class="btn-secondary" onclick={() => (missingOpen = true)}>{t('missing.open')}</button>{/if}
      {#if subs.length}<ExportMenu items={exportItems} />{/if}
      {#if !ro}<button class="btn-secondary" onclick={openNew} disabled={activeProjects.length === 0}>+ {t('subs.add')}</button>{/if}
    </div>
  </div>

  {#if picked.length}
    <div class="sticky top-2 z-20 flex flex-wrap items-center gap-2 rounded-md border border-brand-300 bg-brand-50 px-3 py-2 text-sm shadow-sm dark:border-brand-800 dark:bg-brand-950">
      <span class="font-medium">{t('subs.selected', { n: picked.length })}</span>
      {#if !ro}
        <button class="btn-secondary btn-sm" disabled={act.busy} onclick={() => bulk('lock')}>{t('subs.lock')}</button>
        <button class="btn-secondary btn-sm" disabled={act.busy} onclick={() => bulk('unlock')}>{t('subs.unlock')}</button>
        <button class="btn-secondary btn-sm text-red-700 dark:text-red-400" disabled={act.busy} onclick={() => bulk('delete')}>{t('common.delete')}</button>
      {/if}
      {#if progress}<span role="status" class="text-neutral-600 dark:text-neutral-300">{progress}</span>{/if}
      <button class="btn-ghost btn-sm ml-auto" onclick={() => (selected = new Set())}>{t('subs.clearSelection')}</button>
    </div>
  {/if}
  {#if act.error && !editOpen}<p class="alert-error" role="alert">{act.error}</p>{/if}

  {#if subs.length}
  <div class="sheet scroll-x">
    <table class="w-full text-left text-sm">
      <thead class="border-b border-neutral-200 bg-neutral-50 text-xs text-neutral-600 dark:text-neutral-400 dark:border-neutral-800 dark:bg-neutral-900/60">
        <tr>
          <th class="w-[44px]"><label class="flex size-[44px] cursor-pointer items-center justify-center"><input type="checkbox" class="h-4 w-4" checked={allShownSelected} onchange={toggleAll} aria-label={t('subs.selectAll')} /></label></th>
          <th class={th} aria-sort={ariaSort('name')}><button class="min-h-[44px] min-w-[44px] text-left hover:underline" onclick={() => sortBy('name')}>{t('student.name')} {sortKey === 'name' ? (sortDir === 1 ? '↑' : '↓') : ''}</button></th>
          {#each Array(cols) as _, i (i)}
            <th class={th} aria-sort={i === 0 ? ariaSort('first') : undefined}>
              {#if i === 0}<button class="min-h-[44px] min-w-[44px] text-left hover:underline" onclick={() => sortBy('first')}>{t('matching.choiceN', { n: 1 })} {sortKey === 'first' ? (sortDir === 1 ? '↑' : '↓') : ''}</button>{:else}{t('matching.choiceN', { n: i + 1 })}{/if}
            </th>
          {/each}
          <th class="{th} text-right" aria-sort={ariaSort('count')}><button class="min-h-[44px] min-w-[44px] text-left hover:underline" onclick={() => sortBy('count')} aria-label={t('subs.count')} data-tip={t('subs.count')}># {sortKey === 'count' ? (sortDir === 1 ? '↑' : '↓') : ''}</button></th>
          <th class={th}>{t('subs.status')}</th>
          <th class={th} aria-sort={ariaSort('date')}><button class="min-h-[44px] min-w-[44px] text-left hover:underline" onclick={() => sortBy('date')}>{t('subs.submitted')} {sortKey === 'date' ? (sortDir === 1 ? '↑' : '↓') : ''}</button></th>
        </tr>
      </thead>
      <tbody>
        {#each shown as s (s.id)}
          <tr class="border-b border-neutral-100 last:border-0 hover:bg-neutral-50 dark:border-neutral-800 dark:hover:bg-neutral-800/40 {selected.has(s.id) ? 'bg-brand-50/60 dark:bg-brand-950/30' : ''}">
            <td><label class="flex size-[44px] cursor-pointer items-center justify-center"><input type="checkbox" class="h-4 w-4" checked={selected.has(s.id)} onchange={() => toggle(s.id)} aria-label={t('subs.select', { name: s.name })} /></label></td>
            <td class="max-w-56 px-3">
              <button class="block min-h-[44px] max-w-full truncate text-left font-medium text-brand-800 hover:underline dark:text-brand-200" onclick={() => openEdit(s)}>{s.name}</button>
              {#if s.comment}<span class="-mt-2 block max-w-full truncate pb-2 text-xs text-neutral-600 dark:text-neutral-400" title={s.comment}>{s.comment}</span>{/if}
            </td>
            {#each Array(cols) as _, i (i)}
              {@const pid = s.ranking[i] ?? undefined}
              <td class="max-w-44 truncate px-3 py-1.5 {pid !== undefined && withdrawn.has(pid) ? 'line-through opacity-60' : ''}" title={pid !== undefined ? titles.get(pid) : ''}>{pid !== undefined ? titles.get(pid) : ''}</td>
            {/each}
            <td class="px-3 py-1.5 text-right tabular-nums">{countChoices(s.ranking)}</td>
            <td class="px-3 py-1.5 whitespace-nowrap">
              {#if isRandomEntry(s)}<span class="badge bg-brand-100 text-brand-800 dark:bg-brand-950 dark:text-brand-200">{t('subs.random')}</span>{/if}
              {#if !s.locked}<span class="badge bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">{t('subs.unlocked')}</span>{/if}
              {#if s.source === 'admin'}<span class="badge bg-neutral-100 text-neutral-700 dark:text-neutral-300 dark:bg-neutral-800">{t('subs.byAdmin')}</span>{/if}
            </td>
            <td class="px-3 py-1.5 whitespace-nowrap text-neutral-600 dark:text-neutral-400">{formatDate(s.updatedAt, i18n.locale, survey.timezone)}</td>
          </tr>
        {:else}
          <tr><td colspan={cols + 5} class="px-4 py-8 text-center text-neutral-600 dark:text-neutral-400"><p>{t('subs.noMatch')}</p><button class="btn-secondary mt-3" onclick={() => { query = ''; filter = 'all'; }}>{t('common.clearFilters')}</button></td></tr>
        {/each}
      </tbody>
    </table>
  </div>
  {#if sorted.length > shown.length}
    <div class="text-center">
      <button class="btn-secondary" onclick={() => (limit += PAGE)}>{t('subs.showMore')} ({t('subs.showing', { shown: shown.length, total: sorted.length })})</button>
    </div>
  {/if}
  <p class="hint flex items-center gap-1.5">{t('subs.lockHint')} <InfoTip label={t('help.locked')} text={t('help.lockedText')} /></p>
    <details class="mt-4">
      <summary class="link py-3 no-underline">{t('demand.title')}</summary>
      <p class="hint mb-3">{t('demand.hint')}</p>
      <DemandTable {subs} projects={survey.projects} ranks={Math.min(survey.maxRank, 5)} />
    </details>
  {/if}
</div>

<Modal bind:open={editOpen} title={editing.id === null ? t('subs.add') : ro ? editing.name : t('subs.edit')} wide>
  <fieldset class="space-y-4" disabled={ro}>
    <div class="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto]">
      <div>
        <label class="label" for="sn">{t('student.name')}</label>
        <input id="sn" class="input" bind:value={editing.name} maxlength="100" onblur={named.blur} oninput={named.clear} aria-invalid={!!named.error} aria-describedby="sn-error" />
        <FieldError text={named.error} id="sn" />
      </div>
      {#if editing.id !== null}
        <label class="check sm:mt-7"><input type="checkbox" bind:checked={editing.locked} /> {t('subs.locked')}</label>
      {/if}
    </div>
    <div>
      <label class="check"><input type="checkbox" bind:checked={editing.random} /> {t('subs.random')}</label>
      <p class="hint">{t('subs.randomHint')}</p>
    </div>
    {#if !editing.random}
      <RankingEditor projects={activeProjects} bind:ranking={editing.ranking} min={1} max={activeProjects.length} showDetails={false} disabled={ro} keepGaps={editing.id !== null} />
      {#if editing.id !== null && !ro}<p class="hint">{t('subs.gapHint')}</p>{/if}
    {/if}
    {#if removedNow.length}
      <fieldset>
        <legend class="label">{t('subs.removed')}</legend>
        <div class="flex flex-wrap gap-x-4 gap-y-1">
          {#each removedNow as id (id)}
            <label class="check">
              <input type="checkbox" checked={!allowed.includes(id)} onchange={(e) => (allowed = e.currentTarget.checked ? allowed.filter((x) => x !== id) : [...allowed, id])} />
              <span class="break-anywhere">{titles.get(id)}</span>
            </label>
          {/each}
        </div>
        <p class="hint">{t('subs.removedHint')}</p>
      </fieldset>
    {/if}
    <div>
      <label class="label" for="sc">{t('student.comment')}</label>
      <textarea id="sc" class="input" rows="2" bind:value={editing.comment} maxlength="2000"></textarea>
    </div>
    {#if act.error}<p class="alert-error" role="alert">{act.error}</p>{/if}
  </fieldset>
  {#snippet footer()}
    {#if editing.id !== null && !ro}<button class="btn-ghost mr-auto text-red-600 dark:text-red-400" disabled={act.busy} onclick={removeOne}>{t('common.delete')}</button>{/if}
    <button class="btn-secondary" onclick={() => (editOpen = false)}>{ro ? t('common.close') : t('common.cancel')}</button>
    {#if !ro}<button class="btn-primary" disabled={act.busy} onclick={save}>{t('common.save')}</button>{/if}
  {/snippet}
</Modal>

<AnswerImportDialog bind:open={importOpen} {survey} {subs} onimported={refresh} />
<MissingStudentsDialog bind:open={missingOpen} {survey} {subs} onchanged={refresh} />
