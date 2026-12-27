<script lang="ts">
  import { onDestroy, tick } from 'svelte';
  import { extractMatching, fillRandomly, isRandomEntry, parseMatching, ParseError, rankProfile, type AllocationDto, type InstanceDto, type PublicConfigDto } from '@matwa/shared';
  import { Action, reasonMessage } from '$lib/action.svelte';
  import type { AdminData } from '$lib/adminData.svelte';
  import { api, ApiError } from '$lib/api';
  import { ask } from '$lib/ask.svelte';
  import { CalcProgress, type VariantResult } from '$lib/calcProgress.svelte';
  import { copyText, downloadText, formatDate } from '$lib/format';
  import { isLocalAlgorithm, LOCAL_ALGORITHMS, type LocalAlgorithm } from '$lib/localSolver';
  import { SolverLoadError, startSolver } from '$lib/solverClient';
  import { checkInstance, isUnreachable, runAlgorithm } from '$lib/matws';
  import { allocationKind, allocationLabels, allocationName } from '$lib/allocationNames';
  import { i18n, t, tError } from '$lib/i18n/index.svelte';
  import Modal from '../Modal.svelte';
  import InfoTip from '../InfoTip.svelte';
  import ProfileBar from '../ProfileBar.svelte';
  import CalcProgressPanel from './CalcProgress.svelte';
  import AllocationView from './AllocationView.svelte';
  import StepIntro from './StepIntro.svelte';
  import type { Section } from './sections';

  let { data, config, goto }: { data: AdminData; config: PublicConfigDto; goto: (s: Section) => void } = $props();
  const survey = $derived(data.survey!);
  const subs = $derived(data.subs);
  const allocations = $derived(data.allocations.slice().reverse());
  const activeProjects = $derived(survey.projects.filter((p) => !p.withdrawn));
  const names = $derived(new Map(subs.map((s) => [s.id, s.name])));
  const titles = $derived(new Map(survey.projects.map((p) => [p.id, p.title])));
  const rankings = $derived(new Map(subs.map((s) => [s.id, s.ranking])));
  const randomIds = $derived(new Set(subs.filter(isRandomEntry).map((s) => s.id)));
  const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });
  const surveyOpen = $derived(survey.effectiveState === 'open' || survey.effectiveState === 'draft');
  /** People with a random option who got a place. */
  const randomPlaced = (a: Pick<AllocationDto, 'assignments'>) => a.assignments.filter((x) => x.projectId !== null && randomIds.has(x.submissionId)).length;
  /** The demo survey shows stored MATWA results; nothing new can be saved. */
  const ro = $derived(survey.demo);
  const anyRanked = $derived(subs.some((s) => !isRandomEntry(s)));
  const canCalculate = $derived(activeProjects.length > 0 && anyRanked && !ro);

  /** MATWA/parse errors carry a readable message; API errors are translated. */
  const errorText = (e: unknown) => (e instanceof ApiError ? tError(e.code) : e instanceof Error ? e.message : String(e));

  // ------------------------------------------------------------------ calculating
  let inst = $state<InstanceDto | null>(null);
  /** People whose options were all withdrawn. */
  const noValid = $derived(inst?.excluded.filter((e) => e.reason === 'no_valid_preferences') ?? []);
  const instPeople = $derived(inst ? Object.keys(inst.studentMap).length + inst.excluded.length : 0);
  let algs = $state<Record<string, string> | null>(null);
  let selected = $state<Record<string, boolean>>({});
  let runState = $state<Record<string, { status: 'running' | 'done' | 'error'; message?: string }>>({});
  let running = $state(false);
  /** What the last calculation did or is doing, shown step by step. */
  const progress = new CalcProgress();
  onDestroy(() => progress.stopTicker());
  let panel = $state<HTMLElement>();
  /** Shown when MATWA did not (fully) do the last calculation. */
  let notice = $state<'local' | 'partial' | null>(null);
  /** Ids of the results of the last calculation, marked as new. */
  let fresh = $state<Set<number>>(new Set());
  const calc = new Action();
  const advanced = new Action();
  const paste = new Action();

  async function buildInstance() {
    // The options too: the random places are drawn here, so capacities must be the ones the instance is built from.
    await data.reloadAll();
    inst = await api.post<InstanceDto>(`/api/admin/${survey.slug}/instance`, {});
  }

  /**
   * Stores a matching. Whoever has no place yet, and everyone with a random entry, gets one of the places left.
   * Returns how many people got which choice.
   */
  async function saveAllocation(source: 'matws' | 'paste', algorithm: string, text: string, stats: Record<string, string>, raw?: unknown): Promise<VariantResult> {
    if (!inst) throw new Error('no instance');
    const parsed = parseMatching(text, inst.studentMap, inst.projectMap, inst.placeholders);
    const excluded = (random: boolean) => inst!.excluded.filter((e) => (e.reason === 'random') === random).map((e) => e.submissionId);
    const assignments = fillRandomly({
      assignments: [...Object.values(inst.studentMap), ...excluded(false)].map((sid) => ({ submissionId: sid, projectId: parsed.assigned.get(sid) ?? null })),
      randomIds: excluded(true),
      projects: activeProjects.map((p) => ({ projectId: p.id, capacity: p.capacity })),
      seed: inst.seed,
      removed: new Map(subs.map((s) => [s.id, s.removed])),
    });
    await api.post(`/api/admin/${survey.slug}/allocations`, {
      instanceHash: inst.instanceHash,
      seed: inst.seed,
      algorithm,
      source,
      assignments,
      matwaStats: stats,
      ...(raw !== undefined ? { rawResult: raw } : {}),
    });
    return { ...rankProfile(assignments, rankings), random: randomPlaced({ assignments }) };
  }

  async function runMatwa(algorithm: string) {
    const raw = await runAlgorithm(config.matwsUrl, algorithm, inst!.text, (a) => progress.attempt(algorithm, a));
    progress.answered(algorithm);
    const { text, stats } = extractMatching(raw);
    return saveAllocation('matws', algorithm, text, stats, raw);
  }

  /** Runs the algorithms one after another with `run`, which stores the result; returns the errors. */
  async function runAlgorithms(list: string[], step: 'matwa' | 'browser' = 'matwa', run: (algorithm: string) => Promise<VariantResult> = runMatwa): Promise<unknown[]> {
    const before = new Set(data.allocations.map((a) => a.id));
    const errors: unknown[] = [];
    running = true;
    progress.beginStep(step, list);
    try {
      for (const [i, a] of list.entries()) {
        runState[a] = { status: 'running' };
        progress.beginVariant(a);
        try {
          progress.endVariant(a, await run(a));
          runState[a] = { status: 'done' };
        } catch (e) {
          runState[a] = { status: 'error', message: errorText(e) };
          progress.endVariant(a, null);
          errors.push(e);
          // No connection at all: the other algorithms would only run into the same timeout.
          if (isUnreachable(e) && e.status === 0) {
            for (const skipped of list.slice(i + 1)) runState[skipped] = { status: 'error', message: errorText(e) };
            break;
          }
        }
      }
      const unreachable = errors.some(isUnreachable);
      progress.endStep(step, unreachable || errors.length === list.length ? 'failed' : 'done', unreachable);
      await data.reloadAllocations();
      fresh = new Set([...fresh, ...data.allocations.map((a) => a.id).filter((id) => !before.has(id))]);
    } finally {
      running = false;
    }
    return errors;
  }

  /** Asks MATWA which methods fit and runs all of them. Returns the variants this browser has to add because MATWA is down. */
  async function calculateWithMatwa(): Promise<readonly LocalAlgorithm[]> {
    algs = null;
    progress.beginStep('contact');
    try {
      algs = await checkInstance(config.matwsUrl, inst!.text, (a) => progress.attempt(null, a));
    } catch (e) {
      if (!isUnreachable(e)) throw e;
      progress.endStep('contact', 'failed', true);
      notice = 'local';
      return LOCAL_ALGORITHMS;
    }
    const list = Object.keys(algs);
    selected = Object.fromEntries(list.map((k) => [k, true]));
    if (!list.length) throw new Error(t('alloc.noMethod'));
    progress.endStep('contact');
    const errors = await runAlgorithms(list);
    const done = list.filter((a) => runState[a]?.status === 'done');
    if (!errors.some(isUnreachable)) {
      if (!done.length) throw errors[0];
      return [];
    }
    notice = done.length ? 'partial' : 'local';
    const kind = (algorithm: string) => allocationKind({ source: 'matws', algorithm });
    return LOCAL_ALGORITHMS.filter((a) => !done.some((d) => kind(d) === kind(a.name)));
  }

  async function calculateInBrowser(variants: readonly LocalAlgorithm[]) {
    progress.beginStep('solver');
    const solver = await startSolver();
    progress.endStep('solver');
    try {
      const goals = new Map(variants.map((a) => [a.name, a.goal]));
      const errors = await runAlgorithms([...goals.keys()], 'browser', async (name) =>
        saveAllocation('matws', name, await solver.solve(inst!.text, goals.get(name)!), {}),
      );
      if (errors.length === goals.size) throw errors[0];
    } finally {
      solver.stop();
    }
  }

  /** Whether a variant failed or was skipped and this browser did not calculate one of the same kind instead. */
  function variantMissing(): boolean {
    const kind = (algorithm: string) => allocationKind({ source: 'matws', algorithm });
    const names = Object.keys(runState);
    const replaced = new Set(names.filter((a) => isLocalAlgorithm(a) && runState[a]!.status === 'done').map(kind));
    return names.some((a) => runState[a]!.status === 'error' && !replaced.has(kind(a)));
  }

  /** The one-button path: prepare the data and let MATWA calculate, or this browser if MATWA is down. */
  async function calculate() {
    advanced.error = null;
    runState = {};
    notice = null;
    fresh = new Set();
    progress.start();
    // "Recalculate" is also offered further down the page.
    void tick().then(() => panel?.scrollIntoView({ block: 'nearest' }));
    const ok = await calc.run(
      async () => {
        progress.beginStep('prepare');
        await buildInstance();
        progress.size = { people: instPeople, options: Object.keys(inst!.projectMap).length };
        progress.endStep('prepare');
        const missing = await calculateWithMatwa();
        if (missing.length) await calculateInBrowser(missing);
      },
      (e) => (e instanceof SolverLoadError ? t('alloc.solverLoadError') : null) ?? reasonMessage('instance')(e) ?? (e instanceof ApiError ? null : t('alloc.calcError', { msg: errorText(e) })),
    );
    progress.finish(ok && !variantMissing());
    running = false;
  }

  // Advanced (MATWA tools): the same steps, one at a time.
  const prepare = () =>
    advanced.run(async () => {
      algs = null;
      runState = {};
      notice = null;
      await buildInstance();
    }, reasonMessage('instance'));
  const check = () =>
    advanced.run(async () => {
      algs = await checkInstance(config.matwsUrl, inst!.text);
      selected = Object.fromEntries(Object.keys(algs).map((k) => [k, true]));
    }, (e) => t('matching.matwsError', { msg: errorText(e) }));
  const runSelected = () =>
    advanced.run(async () => {
      notice = null;
      fresh = new Set();
      progress.start();
      let ok = false;
      try {
        ok = !(await runAlgorithms(Object.keys(algs ?? {}).filter((a) => selected[a]))).length;
      } finally {
        progress.finish(ok);
      }
    });

  let showText = $state(false);
  let pasteOpen = $state(false);
  let pasteText = $state('');
  let pasteAlg = $state('');
  async function submitPaste() {
    const ok = await paste.run(
      () => saveAllocation('paste', pasteAlg.trim() || t('matching.pasted'), pasteText, {}),
      (e) => (e instanceof ParseError ? t('matching.parseError', { msg: e.message }) : null),
    );
    if (ok) {
      pasteOpen = false;
      pasteText = '';
    }
    await data.reloadAllocations();
  }
  const legend = $derived(
    inst
      ? [
          `# ${survey.title}`,
          '# Students (MATWA id -> name)',
          ...Object.entries(inst.studentMap).map(([k, v]) => `${k}\t${names.get(v) ?? v}`),
          '# Projects (MATWA id -> title)',
          ...Object.entries(inst.projectMap).map(([k, v]) => `${k}\t${titles.get(v) ?? v}`),
          ...(inst.placeholders ? [`# The last ${inst.placeholders} student(s) and project(s) are placeholders for empty ranks`] : []),
        ].join('\n')
      : '',
  );

  // ------------------------------------------------------------------ comparing
  /** Fewest people without a place, then fewest placed on something they did not choose, then most first choices, then most second choices, …, then lowest average. */
  function better(a: AllocationDto, b: AllocationDto): number {
    if (a.stats.unmatched !== b.stats.unmatched) return a.stats.unmatched - b.stats.unmatched;
    if (a.stats.unranked !== b.stats.unranked) return a.stats.unranked - b.stats.unranked;
    const n = Math.max(a.stats.profile.length, b.stats.profile.length);
    for (let i = 0; i < n; i++) {
      const d = (b.stats.profile[i] ?? 0) - (a.stats.profile[i] ?? 0);
      if (d) return d;
    }
    return (a.stats.averageRank ?? Infinity) - (b.stats.averageRank ?? Infinity) || b.id - a.id;
  }
  const recommended = $derived.by(() => {
    const pool = allocations.filter((a) => !a.stale);
    return (pool.length ? pool : allocations).slice().sort(better)[0] ?? null;
  });
  /** Shown at once: the published one, the recommended one and the teacher's own adjustments, in this order. Others are folded. */
  const featured = $derived(
    allocations
      .filter((a) => a === recommended || a.published || (a.source === 'manual' && !a.stale))
      .sort((a, b) => Number(b.published) - Number(a.published) || Number(b === recommended) - Number(a === recommended)),
  );
  /** The one result the page is about: what the class sees now, or else what we suggest to publish. */
  const lead = $derived(featured.find((a) => a.published && !a.stale) ?? recommended);
  const compared = $derived(featured.filter((a) => a !== lead));
  const others = $derived(allocations.filter((a) => !featured.includes(a)));
  let othersOpen = $state(false);

  /** Answers that were added or changed after the allocation was calculated. */
  const changedSince = (a: AllocationDto) => subs.filter((s) => s.updatedAt > a.createdAt).length;
  const time = (ms: number) => formatDate(ms, i18n.locale, survey.timezone);
  /** Alternatives are named by what they are good at; the MATWA algorithm is a muted detail. */
  const labels = $derived(allocationLabels(data.allocations));
  const nameOf = (a: AllocationDto): string => allocationName(a, labels, t);
  const explain = (a: AllocationDto): string | null => {
    const kind = labels.get(a.id)?.kind;
    return kind && kind !== 'other' && kind !== 'pasted' && kind !== 'manual' ? t(`alloc.kindText.${kind}`) : null;
  };
  const originText = (a: AllocationDto) => {
    if (a.source === 'manual') {
      const parent = data.allocations.find((p) => p.id === a.parentId);
      return parent ? t('alloc.origin.manual', { name: nameOf(parent) }) : t('alloc.kind.manual');
    }
    if (a.source === 'paste') return t('alloc.origin.paste') + (a.algorithm ? ` · ${a.algorithm}` : '');
    if (isLocalAlgorithm(a.algorithm)) return t('alloc.origin.local');
    return `MATWA: ${a.algorithm}`;
  };

  // ------------------------------------------------------------------ actions
  const main = new Action();

  // Publishing asks in the page itself: see $lib/ask.svelte. This is a dialog of its own because its text
  // follows the state of the survey, which can change while it is open.
  const pub = new Action();
  let pubOpen = $state(false);
  let toPublish = $state<AllocationDto | null>(null);
  function askPublish(a: AllocationDto) {
    toPublish = a;
    pub.error = null;
    pubOpen = true;
  }
  async function publish() {
    const a = toPublish;
    if (!a || pub.busy) return;
    const closing = surveyOpen; // what the dialog announced
    const ok = await pub.run(async () => {
      await data.reloadSurvey(); // it may have been closed meanwhile, e.g. by an attempt that failed halfway
      if (closing && surveyOpen) await api.post(`/api/admin/${survey.slug}/transition`, { to: 'closed' });
      await api.post(`/api/admin/${survey.slug}/publish`, { allocationId: a.id });
    }, reasonMessage('transition'));
    await data.reloadAll().catch(() => {});
    if (!ok) return;
    pubOpen = false;
    goto('publish');
  }
  function remove(a: AllocationDto) {
    void ask({
      title: nameOf(a),
      text: t('matching.confirmDelete'),
      action: t('common.delete'),
      danger: true,
      run: async () => {
        await api.del(`/api/admin/${survey.slug}/allocations/${a.id}`);
        await data.reloadAll().catch(() => {}); // it is deleted: a failed reload is no reason to try again
      },
    });
  }

  let detail = $state<AllocationDto | null>(null);
  let detailOpen = $state(false);

  // ------------------------------------------------------------------ adjust
  const edit = new Action();
  let editOpen = $state(false);
  let editBase = $state<AllocationDto | null>(null);
  let editInst = $state<InstanceDto | null>(null);
  let editAssign = $state<Record<number, number | null>>({});
  let editQuery = $state('');
  let editOnlyIssues = $state(false);
  /** Rows matched by "only issues", fixed when the filter is switched on, so a row does not vanish while it is edited. */
  let issueIds = $state<Set<number>>(new Set());
  function setOnlyIssues(on: boolean) {
    issueIds = on ? new Set(Object.keys(editAssign).map(Number).filter((sid) => rankOf(sid, editAssign[sid] ?? null) !== 1)) : new Set();
    editOnlyIssues = on;
  }
  function showDetail(a: AllocationDto) {
    detail = a;
    detailOpen = true;
  }

  async function openEdit(a: AllocationDto) {
    edit.error = null;
    editBase = a;
    editQuery = '';
    setOnlyIssues(false);
    if (!(await main.run(async () => (editInst = await api.post<InstanceDto>(`/api/admin/${survey.slug}/instance`, { seed: a.seed }))))) return;
    const included = new Set([...Object.values(editInst!.studentMap), ...editInst!.excluded.map((e) => e.submissionId)]);
    editAssign = Object.fromEntries(a.assignments.filter((x) => included.has(x.submissionId)).map((x) => [x.submissionId, x.projectId]));
    for (const sid of included) if (!(sid in editAssign)) editAssign[sid] = null;
    editOpen = true;
  }
  const rankOf = (sid: number, pid: number | null) => {
    if (pid === null) return null;
    const i = (rankings.get(sid) ?? []).indexOf(pid);
    return i < 0 ? null : i + 1;
  };
  const editLoad = $derived.by(() => {
    const m = new Map<number, number>();
    for (const v of Object.values(editAssign)) if (v !== null) m.set(v, (m.get(v) ?? 0) + 1);
    return m;
  });
  const editOver = $derived(activeProjects.some((p) => (editLoad.get(p.id) ?? 0) > p.capacity));
  const editRows = $derived.by(() => {
    const q = editQuery.trim().toLowerCase();
    return Object.keys(editAssign)
      .map(Number)
      .filter((sid) => !q || (names.get(sid) ?? '').toLowerCase().includes(q))
      .filter((sid) => !editOnlyIssues || issueIds.has(sid))
      .sort((x, y) => collator.compare(names.get(x) ?? '', names.get(y) ?? ''));
  });
  async function saveEdit() {
    if (!editInst || !editBase) return;
    const [base, ei] = [editBase, editInst];
    const ok = await edit.run(() =>
      api.post(`/api/admin/${survey.slug}/allocations`, {
        instanceHash: ei.instanceHash,
        seed: ei.seed,
        algorithm: t('matching.manual'),
        source: 'manual',
        parentId: base.id,
        label: `${t('matching.basedOn')} #${base.id}`,
        assignments: Object.entries(editAssign).map(([sid, pid]) => ({ submissionId: Number(sid), projectId: pid })),
      }),
    );
    if (ok) editOpen = false;
    await data.reloadAllocations();
  }
</script>

<div class="space-y-12">
  {#if !lead}
    <StepIntro headline={t('alloc.noResults')} text={t('alloc.intro')}>
      {@render interim()}
      {#snippet actions()}{@render calculateButton(true)}{/snippet}
    </StepIntro>
  {/if}

  {#if progress.startedAt !== null || calc.error || main.error || notice || randomIds.size || noValid.length || (inst && instPeople > inst.totalCapacity)}
    <div class="space-y-4">
      {#if progress.startedAt !== null}<div bind:this={panel}><CalcProgressPanel {progress} /></div>{/if}
      {#if calc.error}<p class="alert-error" role="alert">{calc.error}</p>{/if}
      {#if notice && !calc.busy && !calc.error}<p class="alert-info" role="status">{t(`alloc.notice.${notice}`)}</p>{/if}
      {#if randomIds.size}<p class="alert-info">{t('alloc.randomHint', { n: randomIds.size })}</p>{/if}
      {#if noValid.length}
        <p class="alert-warn">{t('matching.excludedHint', { names: noValid.map((e) => names.get(e.submissionId) ?? e.submissionId).join(', ') })}</p>
      {/if}
      {#if inst && instPeople > inst.totalCapacity}
        <p class="alert-warn">{t('overview.capacityWarning', { n: instPeople - inst.totalCapacity })}</p>
      {/if}
      {#if main.error}<p class="alert-error" role="alert">{main.error}</p>{/if}
    </div>
  {/if}

  {#if lead}
    {@const total = lead.stats.matched + lead.stats.unmatched}
    <div class="grid gap-x-12 gap-y-8 lg:grid-cols-[minmax(0,1fr)_19rem]">
      <article class="min-w-0">
        <p class="flex flex-wrap items-center gap-2">
          <span class="font-semibold break-anywhere">{nameOf(lead)}</span>
          {@render badges(lead)}
        </p>
        <h2 class="page-title mt-1">
          {t('alloc.summary', { n: lead.stats.profile[0] ?? 0, total })}{#if lead.stats.unmatched}<span class="text-red-700 dark:text-red-400">{', '}{t('alloc.summaryUnmatched', { n: lead.stats.unmatched })}</span>{/if}
        </h2>
        <div class="mt-5"><ProfileBar large profile={lead.stats.profile} unmatched={lead.stats.unmatched} unranked={lead.stats.unranked} random={randomPlaced(lead)} {total} /></div>
        {#if explain(lead)}<p class="mt-5 max-w-prose">{explain(lead)}</p>{/if}
        {@render staleNote(lead)}
        <div class="mt-5 flex flex-wrap items-center gap-x-4 gap-y-3">
          {#if !lead.published}
            <button class="btn-primary btn-lg max-sm:w-full" disabled={main.busy || lead.stale || ro} onclick={() => askPublish(lead)}>
              {surveyOpen ? t('alloc.closeAndPublish') : t('matching.publish')}
            </button>
          {/if}
          <button class="btn-secondary btn-lg max-sm:w-full" onclick={() => showDetail(lead)}>{t('alloc.showList')}</button>
          {@render quiet(lead)}
        </div>
        {@render origin(lead)}
      </article>
      <aside class="panel space-y-3 self-start text-sm">
        <p>{t('alloc.intro')}</p>
        {@render interim()}
        {@render calculateButton(false)}
      </aside>
    </div>
  {/if}

  {#if compared.length || others.length}
    <section>
      <div class="section-head">
        <h3 class="section-title flex items-center gap-2">{t('alloc.resultsTitle')} <InfoTip label={t('help.recommended')} text={t('help.recommendedText')} /></h3>
      </div>
      {#if ro}<p class="mb-3 max-w-prose text-sm text-neutral-600 dark:text-neutral-400">{t('demo.compareHint')}</p>{/if}
      {#if compared.length}
        <ul class="rows border-y border-neutral-200 dark:border-neutral-800">
          {#each compared as a (a.id)}{@render row(a)}{/each}
        </ul>
      {/if}
      {#if others.length}
        <button class="link mt-3" aria-expanded={othersOpen} onclick={() => (othersOpen = !othersOpen)}>
          {othersOpen ? t('alloc.hideOthers') : t('alloc.showOthers', { n: others.length })}
        </button>
        {#if othersOpen}
          <ul class="rows mt-3 border-y border-neutral-200 dark:border-neutral-800">
            {#each others as a (a.id)}{@render row(a)}{/each}
          </ul>
        {/if}
      {/if}
    </section>
  {/if}

  <details class="group">
    <summary class="cursor-pointer text-sm font-medium text-neutral-600 dark:text-neutral-400">{t('alloc.advanced')}</summary>
    <div class="mt-4 space-y-4 text-sm">
      <p class="text-neutral-600 dark:text-neutral-400">{t('alloc.advancedHint')}</p>
      <div class="flex flex-wrap gap-2">
        <button class="btn-secondary btn-sm" onclick={prepare} disabled={advanced.busy || calc.busy || running || !activeProjects.length || !anyRanked}>{inst ? t('matching.rebuild') : t('matching.build')}</button>
        {#if inst}
          <button class="btn-secondary btn-sm" onclick={() => (showText = !showText)}>{showText ? t('common.hide') : t('matching.showText')}</button>
          <button class="btn-secondary btn-sm" onclick={() => copyText(inst!.text)}>{t('matching.copyText')}</button>
          <button class="btn-secondary btn-sm" onclick={() => downloadText(`matwa-${survey.slug}.txt`, inst!.text)}>{t('matching.downloadText')}</button>
          <button class="btn-secondary btn-sm" onclick={() => downloadText(`matwa-${survey.slug}-legend.tsv`, legend)}>{t('matching.downloadLegend')}</button>
          {#if !ro}<button class="btn-secondary btn-sm" onclick={() => (pasteOpen = true)}>{t('matching.pasteManual')}</button>{/if}
        {/if}
        <a class="btn-ghost btn-sm" href="https://matwa.optimalmatching.com/" target="_blank" rel="noopener noreferrer">{t('matching.openMatwa')} ↗</a>
      </div>
      {#if inst && showText}
        <div class="grid gap-3 md:grid-cols-2">
          <pre class="max-h-72 min-w-0 overflow-auto rounded-md bg-neutral-100 p-3 text-xs dark:bg-neutral-800">{inst.text}</pre>
          <pre class="max-h-72 min-w-0 overflow-auto rounded-md bg-neutral-100 p-3 text-xs dark:bg-neutral-800">{legend}</pre>
        </div>
      {/if}
      {#if inst}
        {#if !algs}
          <button class="btn-secondary btn-sm" onclick={check} disabled={advanced.busy || calc.busy}>{t('matching.check')}</button>
        {:else}
          <fieldset class="space-y-2">
            <legend class="label">{t('matching.algorithms')}</legend>
            {#each Object.entries(algs) as [name, desc] (name)}
              <label class="flex items-start gap-2">
                <input type="checkbox" class="mt-1" bind:checked={selected[name]} disabled={running} />
                <span class="flex-1"><span class="font-medium">{name}</span><br /><span class="text-xs text-neutral-600 dark:text-neutral-400">{desc}</span></span>
                {#if runState[name]}
                  <span class="text-xs {runState[name].status === 'error' ? 'text-red-600 dark:text-red-400' : runState[name].status === 'done' ? 'text-emerald-600 dark:text-emerald-400' : 'text-neutral-600 dark:text-neutral-400'}">
                    {runState[name].status === 'running' ? t('matching.running') : runState[name].status === 'done' ? '✓ ' + t('matching.done') : '✕ ' + runState[name].message}
                  </span>
                {/if}
              </label>
            {/each}
          </fieldset>
          <button class="btn-secondary btn-sm" onclick={runSelected} disabled={advanced.busy || calc.busy || running || ro || !Object.values(selected).some(Boolean)}>{running ? t('matching.running') : t('matching.run')}</button>
        {/if}
      {/if}
      {#if advanced.error}<p class="alert-error" role="alert">{advanced.error}</p>{/if}
      <p class="hint">{t('matching.privacy')}</p>
    </div>
  </details>
</div>

{#snippet interim()}
  {#if survey.effectiveState === 'open'}<p class={lead ? '' : 'mt-2 max-w-prose text-neutral-600 dark:text-neutral-400'}>{t('alloc.interim')}</p>{/if}
{/snippet}

<!-- The main action only while there is nothing to publish; next to a result it steps back. -->
{#snippet calculateButton(first: boolean)}
  <button class={first || lead?.stale ? 'btn-primary btn-lg' : 'btn-secondary'} onclick={calculate} disabled={calc.busy || advanced.busy || running || !canCalculate}>
    {running || calc.busy ? t('alloc.calculating') : allocations.length ? t('alloc.recalculate') : t('alloc.calculate')}
  </button>
  {#if ro}<p class="text-sm text-neutral-600 dark:text-neutral-400">{t('demo.calculated')}</p>
  {:else if !canCalculate}<p class="text-sm text-neutral-600 dark:text-neutral-400">{activeProjects.length ? t('alloc.needAnswers') : t('alloc.needOptions')}</p>{/if}
{/snippet}

{#snippet badges(a: AllocationDto)}
  {#if a === recommended && !a.stale}<span class="badge bg-brand-100 text-brand-800 dark:bg-brand-950 dark:text-brand-200">{t('alloc.recommended')}</span>{/if}
  {#if a.published}<span class="badge bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300">{t('matching.published')}</span>{/if}
  {#if a.stale}<span class="badge bg-amber-100 text-amber-900 dark:bg-amber-950/50 dark:text-amber-300">{t('matching.stale')}</span>{/if}
  {#if fresh.has(a.id)}<span class="badge bg-neutral-100 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300">{t('alloc.new')}</span>{/if}
{/snippet}

{#snippet quiet(a: AllocationDto)}
  <button class="link" disabled={a.stale || main.busy} onclick={() => openEdit(a)}>{t('matching.adjust')}</button>
  {#if !a.published && !ro}<button class="link !text-red-700 dark:!text-red-400" disabled={main.busy} onclick={() => remove(a)}>{t('common.delete')}</button>{/if}
{/snippet}

{#snippet origin(a: AllocationDto)}
  <p class="hint {a === lead ? '!mt-4' : ''}" data-testid="alloc-origin">{originText(a)} · {time(a.createdAt)}</p>
  {#if labels.get(a.id)?.sameAs}<p class="hint !mt-0">{t('alloc.sameAs', { name: nameOf(labels.get(a.id)!.sameAs!) })}</p>{/if}
{/snippet}

{#snippet staleNote(a: AllocationDto)}
  {#if a.stale}
    {@const changed = changedSince(a)}
    <p class="mt-2 max-w-prose text-sm text-amber-900 dark:text-amber-300">
      {changed ? t('alloc.staleChanged', { n: changed }) : t('alloc.staleOther')}
      {#if a !== lead}<button class="link ml-1" disabled={running || calc.busy || advanced.busy || !canCalculate} onclick={calculate}>{t('alloc.recalculate')}</button>{/if}
    </p>
  {/if}
{/snippet}

<!-- One alternative: what it does on the left, its bar on the right, so that the bars line up for comparing. -->
{#snippet row(a: AllocationDto)}
  <li class="grid gap-x-12 gap-y-3 py-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
    <div class="min-w-0">
      <p class="flex flex-wrap items-center gap-2">
        <span class="font-semibold break-anywhere text-neutral-900 dark:text-white">{nameOf(a)}</span>
        {@render badges(a)}
      </p>
      {#if explain(a)}<p class="text-sm">{explain(a)}</p>{/if}
      {@render origin(a)}
      {@render staleNote(a)}
    </div>
    <div class="min-w-0 lg:pt-1.5">
      <ProfileBar profile={a.stats.profile} unmatched={a.stats.unmatched} unranked={a.stats.unranked} random={randomPlaced(a)} total={a.stats.matched + a.stats.unmatched} />
      <div class="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        <button class="link" onclick={() => showDetail(a)}>{t('alloc.showList')}</button>
        {@render quiet(a)}
        {#if !a.published}
          <button class="btn-secondary btn-sm sm:ml-auto" disabled={main.busy || a.stale || ro} onclick={() => askPublish(a)}>
            {surveyOpen ? t('alloc.closeAndPublish') : t('matching.publish')}
          </button>
        {/if}
      </div>
    </div>
  </li>
{/snippet}

<Modal bind:open={detailOpen} title={detail ? nameOf(detail) : ''} wide>
  {#if detail}
    <AllocationView allocation={detail} {subs} projects={survey.projects} title={survey.title} />
    <details class="mt-6 text-xs">
      <summary class="cursor-pointer text-neutral-600 dark:text-neutral-400">{t('alloc.technical')}</summary>
      <dl class="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-3">
        <div><dt class="text-neutral-600 dark:text-neutral-400">{t('matching.algorithmName')}</dt><dd>{detail.algorithm}</dd></div>
        <div><dt class="text-neutral-600 dark:text-neutral-400">{t('matching.avgRank')}</dt><dd class="tabular-nums">{detail.stats.averageRank?.toFixed(2) ?? '–'}</dd></div>
        <div class="min-w-0"><dt class="text-neutral-600 dark:text-neutral-400">Seed</dt><dd class="font-mono break-all">{detail.seed}</dd></div>
        {#each Object.entries(detail.stats.matwa) as [k, v] (k)}<div class="min-w-0"><dt class="text-neutral-600 dark:text-neutral-400 break-all">{k}</dt><dd class="font-mono break-all">{v}</dd></div>{/each}
      </dl>
      {#if Object.keys(detail.stats.matwa).length && subs.some((s) => s.ranking.includes(null))}<p class="hint">{t('alloc.gapNote')}</p>{/if}
    </details>
  {/if}
</Modal>

<Modal bind:open={pubOpen} title={surveyOpen ? t('alloc.closeAndPublish') : t('matching.publish')} compact>
  {#if toPublish}<p>{t(surveyOpen ? 'alloc.confirmClosePublish' : 'alloc.confirmPublish', { name: nameOf(toPublish) })}</p>{/if}
  {#if pub.error}<p class="alert-error mt-3" role="alert">{pub.error}</p>{/if}
  {#snippet footer()}
    <button class="btn-secondary" onclick={() => (pubOpen = false)}>{t('common.cancel')}</button>
    <button class="btn-primary" disabled={pub.busy} onclick={publish}>{surveyOpen ? t('alloc.closeAndPublish') : t('matching.publish')}</button>
  {/snippet}
</Modal>

<Modal bind:open={editOpen} title={t('matching.adjustTitle')} wide>
  <div class="sticky -top-4 z-10 -mx-4 -mt-4 mb-3 border-b border-neutral-200 bg-white px-4 pt-4 pb-3 sm:-mx-5 sm:px-5 dark:border-neutral-800 dark:bg-neutral-900">
    <p class="mb-2 text-sm text-neutral-600 dark:text-neutral-400">{t('matching.adjustHint')}</p>
    <ul class="mb-3 grid max-h-28 gap-x-6 overflow-y-auto text-sm sm:grid-cols-2 lg:grid-cols-3" aria-label={t('matching.capacityBar')}>
      {#each activeProjects as p (p.id)}
        {@const load = editLoad.get(p.id) ?? 0}
        <li class="flex justify-between gap-2 border-b border-neutral-100 py-0.5 dark:border-neutral-800">
          <span class="truncate" title={p.title}>{p.title}</span>
          <span class="shrink-0 tabular-nums {load > p.capacity ? 'font-semibold text-red-700 dark:text-red-400' : load === p.capacity ? 'text-emerald-700 dark:text-emerald-400' : 'text-neutral-600 dark:text-neutral-400'}">{load}/{p.capacity}</span>
        </li>
      {/each}
    </ul>
    <div class="flex flex-wrap items-center gap-3">
      <input class="input py-1 sm:max-w-xs" type="search" bind:value={editQuery} placeholder={t('matching.searchName')} aria-label={t('matching.searchName')} />
      <label class="flex items-center gap-2 text-sm"><input type="checkbox" checked={editOnlyIssues} onchange={(e) => setOnlyIssues((e.target as HTMLInputElement).checked)} /> {t('matching.onlyIssues')}</label>
    </div>
  </div>
  <!-- Phones: name and rank on one line, the full-width choice below. -->
  <table class="w-full text-left text-sm max-sm:block">
    <tbody class="max-sm:block">
      {#each editRows as sid (sid)}
        {@const r = rankOf(sid, editAssign[sid] ?? null)}
        <tr class="border-t border-neutral-100 max-sm:grid max-sm:grid-cols-[minmax(0,1fr)_auto] max-sm:items-baseline max-sm:gap-x-2 max-sm:py-2 dark:border-neutral-800">
          <td class="py-1.5 pr-2 break-anywhere max-sm:p-0 max-sm:font-medium">{names.get(sid)}</td>
          <td class="w-24 text-xs max-sm:w-auto max-sm:text-right {r === 1 ? 'text-emerald-700 dark:text-emerald-400' : r === null && !randomIds.has(sid) ? 'text-red-600 dark:text-red-400' : 'text-neutral-600 dark:text-neutral-400'}">{randomIds.has(sid) ? t('subs.random') : r === null ? '—' : t('matching.choiceN', { n: r })}</td>
          <td class="py-1.5 max-sm:col-span-2 max-sm:pt-1 max-sm:pb-0">
            <select class="input py-1 max-sm:py-2" bind:value={editAssign[sid]} aria-label={names.get(sid)}>
              <option value={null}>{t('alloc.withoutPlace')}</option>
              {#each activeProjects as p (p.id)}
                {@const pr = rankOf(sid, p.id)}
                <option value={p.id}>{pr !== null ? `${pr}. ` : ''}{p.title} ({editLoad.get(p.id) ?? 0}/{p.capacity})</option>
              {/each}
            </select>
          </td>
        </tr>
      {/each}
    </tbody>
  </table>
  {#if editOver}<p class="alert-warn mt-3">{t('matching.overCapacity')}</p>{/if}
  {#if ro}<p class="alert-info mt-3">{t('demo.adjustReadonly')}</p>{/if}
  {#if edit.error}<p class="alert-error mt-3">{edit.error}</p>{/if}
  {#snippet footer()}
    <button class="btn-secondary" onclick={() => (editOpen = false)}>{t('common.cancel')}</button>
    <button class="btn-primary" disabled={editOver || edit.busy || ro} onclick={saveEdit}>{t('matching.saveAsNew')}</button>
  {/snippet}
</Modal>

<Modal bind:open={pasteOpen} title={t('matching.pasteTitle')} wide>
  <div class="space-y-3">
    <p class="text-sm text-neutral-600 dark:text-neutral-400">{t('matching.pasteHint')}</p>
    <div>
      <label class="label" for="palg">{t('matching.algorithmName')}</label>
      <input id="palg" class="input" bind:value={pasteAlg} placeholder="Greedy (1-sided preferences)" />
    </div>
    <textarea class="input min-h-48 font-mono text-xs" bind:value={pasteText} placeholder="Student 1 matched with project 2, supervised by Lecturer 1"></textarea>
    {#if paste.error}<p class="alert-error">{paste.error}</p>{/if}
  </div>
  {#snippet footer()}
    <button class="btn-secondary" onclick={() => (pasteOpen = false)}>{t('common.cancel')}</button>
    <button class="btn-primary" disabled={!pasteText.trim()} onclick={submitPaste}>{t('common.save')}</button>
  {/snippet}
</Modal>
