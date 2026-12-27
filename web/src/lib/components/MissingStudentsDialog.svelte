<script lang="ts">
  import { tick } from 'svelte';
  import { normalizeName, type AdminSurveyDto, type BulkSubmissionResultDto, type SubmissionDto } from '@matwa/shared';
  import { Action } from '$lib/action.svelte';
  import { api, ApiError } from '$lib/api';
  import { decodeText } from '$lib/importer';
  import { t } from '$lib/i18n/index.svelte';
  import { compareWithList, guessLastNameFirst, readNames, suggestName } from '$lib/missingStudents';
  import Modal from './Modal.svelte';

  /** Adds random entries for students who have not answered: from typed names, or by comparing with the full class list. */
  let {
    open = $bindable(false),
    survey,
    subs,
    onchanged,
  }: { open?: boolean; survey: AdminSurveyDto; subs: SubmissionDto[]; onchanged: () => Promise<unknown> } = $props();

  type Mode = 'names' | 'list';
  let mode = $state<Mode>('names');
  let texts = $state<Record<Mode, string>>({ names: '', list: '' });
  /** Set once the teacher changes the guessed order of the name columns. */
  let lastNameFirst = $state<boolean | null>(null);
  /** Submission id -> name on the list it belongs to. */
  let matches = $state<Record<number, string>>({});
  let left = $state<Set<string>>(new Set());
  let done = $state<string | null>(null);
  let fileInput: HTMLInputElement | undefined = $state();
  const act = new Action();

  const text = $derived(texts[mode]);
  const order = $derived(lastNameFirst ?? guessLastNameFirst(text));
  const input = $derived(readNames(text, order));
  const existing = $derived(new Set(subs.map((s) => normalizeName(s.name))));
  const comparison = $derived(mode === 'list' && input.names.length ? compareWithList(input.names, subs) : null);

  const already = $derived(mode === 'names' ? input.names.filter((n) => existing.has(normalizeName(n))) : []);
  const candidates = $derived(comparison ? comparison.missing : mode === 'names' ? input.names.filter((n) => !existing.has(normalizeName(n))) : []);
  // Only matches that still fit: the list or the answers may have changed since they were chosen.
  const renames = $derived(
    comparison
      ? comparison.unmatched.flatMap((sub) => {
          const name = matches[sub.id];
          return name && comparison.missing.includes(name) ? [{ sub, name }] : [];
        })
      : [],
  );
  const taken = $derived(new Set(renames.map((r) => r.name)));
  const missing = $derived(candidates.filter((n) => !taken.has(n)));
  const toAdd = $derived(missing.filter((n) => !left.has(n)));

  function reset() {
    matches = {};
    left = new Set();
    lastNameFirst = null;
    act.error = null;
  }
  function setMode(m: Mode) {
    mode = m;
    done = null;
    reset();
  }
  function onInput() {
    done = null;
    reset();
  }
  async function pickFile(e: Event) {
    const f = (e.target as HTMLInputElement).files?.[0];
    if (!f) return;
    texts[mode] = decodeText(new Uint8Array(await f.arrayBuffer()));
    if (fileInput) fileInput.value = '';
    onInput();
  }
  function match(id: number, name: string) {
    const next = { ...matches };
    if (name) next[id] = name;
    else delete next[id];
    matches = next;
  }
  function toggle(name: string) {
    const next = new Set(left);
    if (!next.delete(name)) next.add(name);
    left = next;
  }

  async function apply() {
    const [rename, add] = [renames, toAdd];
    const total = { added: 0, renamed: 0 };
    const ok = await act.run(
      async () => {
        try {
          // First the matches: if one fails, nobody is added who may already have answered.
          for (const r of rename) {
            await api.patch(`/api/admin/${survey.slug}/submissions/${r.sub.id}`, { name: r.name });
            total.renamed++;
          }
          if (add.length) {
            const res = await api.post<BulkSubmissionResultDto>(`/api/admin/${survey.slug}/submissions/bulk`, {
              items: add.map((name) => ({ name, ranking: [], comment: null })),
              onConflict: 'skip',
              // Whoever answers after all, while the survey accepts answers, replaces the entry.
              locked: false,
            });
            total.added = res.created;
          }
        } finally {
          await onchanged();
        }
      },
      (e) => (e instanceof ApiError && e.code === 'NAME_TAKEN' ? t('missing.renameTaken') : null),
    );
    if (!ok) return;
    texts[mode] = '';
    reset();
    await tick();
    done = t('missing.done', total);
  }

  const applyLabel = $derived(
    renames.length && toAdd.length
      ? t('missing.applyBoth', { m: renames.length, n: toAdd.length })
      : renames.length
        ? t('missing.applyMatches', { n: renames.length })
        : t('missing.apply', { n: toAdd.length }),
  );
  const seg = (on: boolean) =>
    `px-3 py-1.5 text-sm font-medium ${on ? 'bg-brand-700 text-white dark:bg-brand-500' : 'bg-white text-neutral-700 hover:bg-neutral-50 dark:bg-neutral-900 dark:text-neutral-300 dark:hover:bg-neutral-800'}`;
</script>

<Modal bind:open title={t('missing.title')} wide>
  <div class="space-y-4">
    {#if done}<p class="alert-success" role="status">{done}</p>{/if}
    <p class="text-sm text-neutral-600 dark:text-neutral-400">{t('missing.intro')}</p>
    <div class="inline-flex overflow-hidden rounded border border-neutral-300 max-sm:w-full max-sm:[&>button]:flex-1 dark:border-neutral-700" role="group" aria-label={t('missing.mode')}>
      <button type="button" class={seg(mode === 'names')} aria-pressed={mode === 'names'} onclick={() => setMode('names')}>{t('missing.modeNames')}</button>
      <button type="button" class="{seg(mode === 'list')} border-l border-neutral-300 dark:border-neutral-700" aria-pressed={mode === 'list'} onclick={() => setMode('list')}>{t('missing.modeList')}</button>
    </div>

    <div>
      <label class="label" for="missing-text">{mode === 'names' ? t('missing.namesLabel') : t('missing.listLabel')}</label>
      <textarea id="missing-text" class="input min-h-32 text-sm" bind:value={texts[mode]} oninput={onInput} placeholder={'Ada Lovelace\nAlan Turing'}></textarea>
      {#if mode === 'list'}
        <div class="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
          <input bind:this={fileInput} type="file" accept=".csv,.tsv,.txt,text/csv,text/plain,text/tab-separated-values" class="hidden" onchange={pickFile} />
          <button type="button" class="btn-secondary btn-sm" onclick={() => fileInput?.click()}>{t('aimport.file')}</button>
          <p class="hint !mt-0">{t('missing.listHint')}</p>
        </div>
      {/if}
    </div>
    {#if input.guessedOrder}
      <label class="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={order} onchange={(e) => (lastNameFirst = (e.target as HTMLInputElement).checked)} />
        {t('missing.lastNameFirst')}
      </label>
    {/if}

    {#if comparison}
      <p class="text-sm font-medium" role="status">{t('missing.summaryList', { list: input.names.length, matched: comparison.matched.length + renames.length, missing: missing.length })}</p>
    {/if}
    {#if already.length}<p class="alert-info">{t('missing.exists', { names: already.join(', ') })}</p>{/if}
    {#if input.duplicates.length}<p class="alert-info">{t('missing.duplicates', { names: input.duplicates.join(', ') })}</p>{/if}
    {#if input.invalid.length}<p class="alert-warn break-anywhere">{t('missing.invalid', { names: input.invalid.join(', ') })}</p>{/if}

    {#if comparison?.unmatched.length}
      <fieldset class="min-w-0 space-y-2 rounded-md border border-amber-300 p-3 dark:border-amber-800">
        <legend class="px-1 text-sm font-semibold">{t('missing.unmatchedTitle', { n: comparison.unmatched.length })}</legend>
        <p class="hint !mt-0">{t('missing.unmatchedHint')}</p>
        {#each comparison.unmatched as s (s.id)}
          {@const chosen = taken.has(matches[s.id] ?? '') ? matches[s.id]! : ''}
          {@const suggestion = chosen ? null : suggestName(s.name, missing)}
          <div class="grid items-center gap-x-3 gap-y-1 sm:grid-cols-2">
            <span class="min-w-0 text-sm font-medium break-anywhere">{s.name}</span>
            <div class="min-w-0">
              <select class="input py-1 max-sm:py-2" aria-label={t('missing.assign', { name: s.name })} value={chosen} onchange={(e) => match(s.id, (e.target as HTMLSelectElement).value)}>
                <option value="">{t('missing.noMatch')}</option>
                {#each comparison.missing as n (n)}{#if n === chosen || !taken.has(n)}<option value={n}>{n}</option>{/if}{/each}
              </select>
              {#if suggestion}<button type="button" class="link mt-1 text-left text-sm" onclick={() => match(s.id, suggestion)}>{t('missing.suggest', { name: suggestion })}</button>{/if}
            </div>
          </div>
        {/each}
      </fieldset>
    {/if}

    {#if missing.length}
      <fieldset class="min-w-0 rounded-md border border-neutral-200 p-3 dark:border-neutral-800">
        <legend class="px-1 text-sm font-semibold">{t('missing.toAdd', { n: toAdd.length })}</legend>
        <ul class="grid max-h-72 gap-x-4 overflow-y-auto text-sm sm:grid-cols-2 lg:grid-cols-3">
          {#each missing as n (n)}
            <li class="min-w-0"><label class="flex items-start gap-2 py-1"><input type="checkbox" class="mt-1" checked={!left.has(n)} onchange={() => toggle(n)} /> <span class="min-w-0 break-anywhere">{n}</span></label></li>
          {/each}
        </ul>
      </fieldset>
    {:else if comparison}
      <p class="alert-success">{t('missing.none')}</p>
    {/if}
    {#if act.error}<p class="alert-error" role="alert">{act.error}</p>{/if}
  </div>
  {#snippet footer()}
    <button class="btn-secondary" onclick={() => (open = false)}>{t('common.close')}</button>
    <button class="btn-primary" disabled={act.busy || (!toAdd.length && !renames.length)} onclick={apply}>{act.busy ? t('common.saving') : applyLabel}</button>
  {/snippet}
</Modal>
