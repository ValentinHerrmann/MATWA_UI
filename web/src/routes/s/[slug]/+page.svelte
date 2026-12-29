<script lang="ts">
  import { onMount } from 'svelte';
  import { page } from '$app/state';
  import type { StudentSurveyDto, StudentSurveyInfoDto, SubmissionReceiptDto } from '@matwa/shared';
  import { api, ApiError } from '$lib/api';
  import { Check } from '$lib/check.svelte';
  import { formatDate, localTz } from '$lib/format';
  import { linkKeyFromHash, linkKeyHeaders } from '$lib/links';
  import { i18n, t, tError } from '$lib/i18n/index.svelte';
  import CodeForm from '$components/CodeForm.svelte';
  import DemoBanner from '$components/DemoBanner.svelte';
  import FileList from '$components/FileList.svelte';
  import { withoutEmbedded } from '$lib/markdownImages';
  import Markdown from '$components/Markdown.svelte';
  import Icon from '$components/Icon.svelte';
  import InfoTip from '$components/InfoTip.svelte';
  import RankingEditor from '$components/RankingEditor.svelte';
  import FieldError from '$components/FieldError.svelte';
  import Skeleton from '$components/Skeleton.svelte';
  import StateBadge from '$components/StateBadge.svelte';
  import StepPanel from '$components/StepPanel.svelte';
  import Stepper from '$components/Stepper.svelte';
  import { ignoreDoubleClick, Wizard } from '$lib/wizard.svelte';

  const slug = $derived(page.params.slug ?? '');
  let info = $state<(StudentSurveyInfoDto & { unlocked: boolean }) | null>(null);
  let survey = $state<StudentSurveyDto | null>(null);
  // Images embedded in the descriptions are shown there, not again as downloads.
  const surveyFiles = $derived(survey ? withoutEmbedded(survey.files, survey.descriptionMd, ...survey.projects.map((p) => p.descriptionMd)) : []);
  let notFound = $state(false);
  let busy = $state(false);
  let name = $state('');
  let ranking = $state<number[]>([]);
  let comment = $state('');
  /** Asks for a random option instead of ranking; the ranking is kept in case the person changes their mind. */
  let random = $state(false);
  let submitError = $state<string | null>(null);
  let nameTaken = $state(false);
  let receipt = $state<SubmissionReceiptDto | null>(null);

  const draftKey = $derived(`draft:${slug}`);
  // Secret part of the link (#k=...); sent as a header, never as part of a URL.
  let linkKey = $state<string | null>(null);
  const keyHeaders = $derived(linkKeyHeaders(linkKey));
  const resultsHref = $derived(`/r/${slug}${info?.resultsLinkKey ? `#k=${info.resultsLinkKey}` : ''}`);

  async function load() {
    linkKey = linkKeyFromHash();
    try {
      const i = await api.get<StudentSurveyInfoDto & { unlocked: boolean }>(`/api/s/${slug}`, linkKeyHeaders(linkKey));
      info = i;
      if (i.unlocked) await loadSurvey();
    } catch (e) {
      if ((e as ApiError).status === 404) notFound = true;
    }
  }

  async function loadSurvey() {
    survey = await api.get(`/api/s/${slug}/survey`);
    try {
      const d = JSON.parse(localStorage.getItem(draftKey) ?? 'null') as { name: string; ranking: number[]; comment: string; random?: boolean } | null;
      if (d) {
        name = d.name ?? '';
        ranking = (d.ranking ?? []).filter((id) => survey!.projects.some((p) => p.id === id));
        comment = d.comment ?? '';
        random = survey!.randomEnabled && d.random === true;
      }
    } catch {
      /* ignore */
    }
  }

  $effect(() => {
    if (!survey || receipt) return;
    try {
      localStorage.setItem(draftKey, JSON.stringify({ name, ranking, comment, random }));
    } catch {
      /* ignore */
    }
  });

  onMount(() => {
    load();
    // A corrected link (#k=...) pasted into the same tab only changes the hash: start over with the new key.
    const onHash = () => window.location.reload();
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  });

  /** What is sent: an empty ranking stands for a random option. */
  const sent = $derived(random ? [] : ranking);
  const enough = $derived(!!survey && (random || (ranking.length >= survey.minRank && ranking.length <= survey.maxRank)));

  // ------------------------------------------------------------------ steps: read and name, choose, check and submit
  const [NAME, RANK, CHECK] = [0, 1, 2];
  const wizard = new Wizard(3);
  const step = $derived(wizard.step);
  const steps = $derived(
    [t('student.stepName'), t('student.stepRank'), t('student.stepCheck')].map((label, i) => ({
      label,
      done: i < wizard.reached && i !== step,
      disabled: i > wizard.reached,
    })),
  );
  let stepError = $state<string | null>(null);
  const named = new Check(() => (name.trim() ? null : t('student.nameMissing')));
  $effect(() => {
    void [ranking, random];
    stepError = null; // they are putting it right
  });
  const problem = (s: number) =>
    s === NAME && !name.trim()
      ? t('student.nameMissing')
      : s === RANK && !enough
        ? ranking.length > (survey?.maxRank ?? Infinity)
          ? t('student.rankTooMany', { n: ranking.length, max: survey!.maxRank })
          : t('student.rankMissing', { n: ranking.length, min: survey?.minRank ?? 1 })
        : null;
  /** Leads to the first step before `to` that is not filled in; true if there is none. */
  function complete(from: number, to: number): boolean {
    stepError = submitError = null;
    named.clear();
    for (let s = from; s < to; s++) {
      const p = problem(s);
      if (!p) continue;
      if (s !== step) wizard.go(s, { returning: to === CHECK });
      if (s === NAME) named.passes('name');
      else stepError = p;
      return false;
    }
    return true;
  }
  /** Going back is always possible; going on only past steps that are filled in. */
  function goTo(to: number, opts: { returning?: boolean } = {}) {
    if (complete(step, to)) wizard.go(to, opts);
  }
  function onsubmit(e: SubmitEvent) {
    e.preventDefault();
    if (step !== CHECK) goTo(wizard.returning ? CHECK : step + 1);
    // The browser's own Back and Forward change steps without checking them.
    else if (!busy && complete(NAME, CHECK)) void submit();
  }

  async function submit() {
    busy = true;
    submitError = null;
    // The demo saves nothing: show what a student would see after sending.
    if (survey?.demo) {
      receipt = { name: name.trim(), ranking: sent.map((id) => ({ id, title: titleOf(id) })), comment: survey.commentEnabled ? comment.trim() || null : null, submittedAt: Date.now() };
      busy = false;
      localStorage.removeItem(draftKey);
      window.scrollTo({ top: 0 });
      return;
    }
    try {
      receipt = await api.post(`/api/s/${slug}/submissions`, { name, ranking: sent, comment: survey?.commentEnabled ? comment : null });
      localStorage.removeItem(draftKey);
      window.scrollTo({ top: 0 });
    } catch (err) {
      const ae = err as ApiError;
      nameTaken = ae.code === 'NAME_TAKEN';
      submitError = nameTaken ? t('student.nameTaken') : tError(ae.code);
    } finally {
      busy = false;
    }
  }

  /** Demo: start over with the same answer. */
  function again() {
    receipt = null;
    wizard.go(NAME);
  }

  const tz = localTz();
  const titleOf = (id: number) => survey?.projects.find((p) => p.id === id)?.title ?? '';
</script>

<svelte:head><title>{survey?.title ?? info?.title ?? t('app.name')}</title></svelte:head>

{#if notFound}
  <div class="mx-auto max-w-lg">
    <h1 class="text-xl font-semibold">{t('student.notFound')}</h1>
    <p class="mt-2 text-neutral-600 dark:text-neutral-400">{t('student.notFoundHint')}</p>
  </div>
{:else if !info}
  <Skeleton />
{:else if !survey && info.linkStatus === 'invalid' && !info.unlocked}
  <div class="mx-auto max-w-lg">
    <h1 class="text-xl font-semibold">{t('student.linkInvalid')}</h1>
    <p class="mt-2 text-neutral-600 dark:text-neutral-400">{t('student.linkInvalidHint')}</p>
  </div>
{:else if !survey}
  {#if info.demo}<div class="mx-auto mb-6 max-w-3xl"><DemoBanner view="student" accessCode={info.demo.accessCode} /></div>{/if}
  <div class="card mx-auto max-w-md">
    <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
      <h1 class="min-w-0 text-xl font-semibold">{info.title ?? t('student.protectedTitle')}</h1>
      <StateBadge state={info.effectiveState} />
    </div>
    <!-- Reload the info after unlocking: the results link (with its key) is only handed out to unlocked students. -->
    <CodeForm endpoint="/api/s/{slug}/unlock" headers={keyHeaders} label={t('student.enterCode')} submit={t('student.unlock')} onunlocked={load} initial={info.demo?.accessCode ?? ''} />
  </div>
{:else if receipt}
  <div class="mx-auto max-w-2xl space-y-4">
    {#if survey.demo}<DemoBanner view="student" />{/if}
    <div class="alert-success" role="status">
      <h1 class="text-lg font-semibold">{t('student.thanks', { name: receipt.name })}</h1>
      {#if survey.demo}<p class="mt-1" data-testid="demo-not-saved">{t('demo.notSaved')}</p>{:else}<p class="mt-1">{t('student.thanksText')}</p>{/if}
    </div>
    <div class="card">
      <h2 class="font-semibold">{survey.title}</h2>
      <p class="text-sm text-neutral-600 dark:text-neutral-400">{t('student.receiptAt', { date: formatDate(receipt.submittedAt, i18n.locale) })}</p>
      <ol class="mt-3 space-y-1">
        {#each receipt.ranking as r, i (r.id)}
          <li class="flex gap-3 text-sm"><span class="w-6 shrink-0 tabular-nums">{i + 1}.</span><span class="min-w-0 break-anywhere">{r.title}</span></li>
        {/each}
      </ol>
      {#if !receipt.ranking.length}<p class="mt-3 text-sm">{t('student.randomChosen')}</p>{/if}
      {#if receipt.comment}<p class="mt-3 text-sm whitespace-pre-line text-neutral-600 dark:text-neutral-400">{t('export.col.comment')}: {receipt.comment}</p>{/if}
      <button class="btn-secondary no-print mt-4" onclick={() => window.print()}>{t('student.print')}</button>
      {#if survey.demo}<button class="btn-ghost no-print mt-4 ml-2" onclick={again}>{t('demo.again')}</button>{/if}
    </div>
  </div>
{:else}
  <div class="mx-auto max-w-3xl space-y-4">
    {#if survey.demo}<DemoBanner view="student" />{/if}
    <header class="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
      <p class="min-w-0 text-lg font-semibold break-anywhere text-neutral-900 dark:text-white" role="heading" aria-level="1">{survey.title}</p>
      <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-neutral-600 dark:text-neutral-400">
        {#if survey.effectiveState !== 'open'}<StateBadge state={survey.effectiveState} />{/if}
        {#if survey.closesAt}
          <span>
            {t('student.deadline')}: <strong>{formatDate(survey.closesAt, i18n.locale)}</strong>
            {#if tz !== survey.timezone}({formatDate(survey.closesAt, i18n.locale, survey.timezone)} {survey.timezone}){/if}
          </span>
        {/if}
      </div>
    </header>

    {#if survey.effectiveState !== 'open'}
      <div class="alert-info">
        {#if survey.effectiveState === 'draft'}{t('student.notOpenYet')}{:else if survey.effectiveState === 'published'}
          {t('student.published')} <a class="underline" href={resultsHref}>{t('student.toResults')}</a>
        {:else}{t('student.closed')}{/if}
      </div>
      {@render about()}
    {:else}
      <Stepper {steps} current={step} label={t('create.steps')} onselect={(i) => goTo(i)} />
      <form class="space-y-4" {onsubmit} novalidate>
        <div hidden={step !== NAME}>{@render about()}</div>
        <div class="card">
          <StepPanel active={step === NAME} title={t('student.qName')}>
            <div>
              <label class="label" for="name">{t('student.name')}</label>
              <input id="name" class="input max-w-md" bind:value={name} maxlength="100" autocomplete="name" required onblur={named.blur} oninput={named.clear} aria-invalid={!!named.error} aria-describedby="name-error" />
              <FieldError text={named.error} id="name" />
              <p class="hint">{t('student.nameHint')}</p>
            </div>
          </StepPanel>

          <StepPanel active={step === RANK} title={t('student.qRank')}>
            {#if survey.randomEnabled}
              <fieldset>
                <legend class="sr-only">{t('student.step2')}</legend>
                <div>
                  {#each [false, true] as r (r)}
                    <label class="flex min-h-[44px] items-start gap-2 py-2 text-sm">
                      <input type="radio" name="mode" value={r} bind:group={random} class="mt-1" />
                      <span>{r ? t('student.modeRandom') : t('student.modeRank')}{#if r && random}<span class="block text-xs text-neutral-600 dark:text-neutral-400">{t('student.modeRandomHint')}</span>{/if}</span>
                    </label>
                  {/each}
                </div>
              </fieldset>
            {/if}
            {#if !random}
              <p>
                {survey.minRank === survey.maxRank
                  ? t('student.rankExact', { n: survey.minRank })
                  : t('student.rankRange', { min: survey.minRank, max: survey.maxRank })}
                {t('student.rankHow')}
                <InfoTip label={t('help.sort')} text={t('help.sortText')} />
              </p>
              <RankingEditor projects={survey.projects} bind:ranking min={survey.minRank} max={survey.maxRank} stacked />
            {/if}
          </StepPanel>

          <StepPanel active={step === CHECK} title={t('student.qCheck')}>
            <dl class="rows border-y border-neutral-200 dark:border-neutral-800">
              <div class="flex items-start justify-between gap-4 py-3">
                <div class="min-w-0">
                  <dt class="text-sm text-neutral-600 dark:text-neutral-400">{t('student.name')}</dt>
                  <dd class="font-medium break-anywhere text-neutral-900 dark:text-white">{name.trim()}</dd>
                </div>
                <button type="button" class="link shrink-0" aria-label={`${t('common.change')}: ${t('student.name')}`} onclick={() => goTo(NAME, { returning: true })}>{t('common.change')}</button>
              </div>
              <div class="flex items-start justify-between gap-4 py-3">
                <div class="min-w-0">
                  <dt class="text-sm text-neutral-600 dark:text-neutral-400">{t('student.step2')}</dt>
                  <dd class="font-medium text-neutral-900 dark:text-white">
                    {#if random}{t('student.randomChosen')}{:else}
                      <ol class="mt-1 space-y-1">
                        {#each sent as id, i (id)}
                          <li class="flex gap-3"><span class="w-5 shrink-0 tabular-nums">{i + 1}.</span><span class="min-w-0 break-anywhere">{titleOf(id)}</span></li>
                        {/each}
                      </ol>
                    {/if}
                  </dd>
                </div>
                <button type="button" class="link shrink-0" aria-label={`${t('common.change')}: ${t('student.step2')}`} onclick={() => goTo(RANK, { returning: true })}>{t('common.change')}</button>
              </div>
            </dl>
            {#if survey.commentEnabled}
              <div>
                <label class="label" for="comment">{t('student.comment')}</label>
                <textarea id="comment" class="input" rows="2" maxlength="2000" bind:value={comment}></textarea>
              </div>
            {/if}
            <p class="font-medium">{t('student.confirmFinal')}</p>
            <p class="hint">
              {t('legal.studentHint')}
              <a class="hit underline underline-offset-2" href="/datenschutz" target="_blank" rel="noopener">{t('legal.privacy')}</a>
            </p>
            {#if submitError}
              <p class="alert-error" role="alert">{submitError}{#if nameTaken} <button type="button" class="hit ml-1 font-medium underline" onclick={() => goTo(NAME, { returning: true })}>{t('student.changeName')}</button>{/if}</p>
            {/if}
          </StepPanel>

          {#if stepError}<p class="alert-error mt-5" role="alert">{stepError}</p>{/if}
          <div class="mt-7 flex items-center justify-between gap-3">
            {#if step > 0}<button type="button" class="btn-ghost -ml-3 !px-3" onclick={() => goTo(step - 1)}><Icon name="back" class="h-4 w-4" /> {t('common.back')}</button>{:else}<span></span>{/if}
            <button class="btn-primary btn-lg" disabled={busy} onclick={ignoreDoubleClick}>{step !== CHECK ? t('common.next') : busy ? t('common.saving') : t('student.submit')}</button>
          </div>
        </div>
      </form>
    {/if}
  </div>
{/if}

{#snippet about()}
  {#if survey && (survey.descriptionMd || surveyFiles.length)}
    <section class="card about space-y-4">
      {#if survey.descriptionMd}<Markdown source={survey.descriptionMd} />{/if}
      {#if surveyFiles.length}<FileList files={surveyFiles} />{/if}
    </section>
  {/if}
{/snippet}

<style>
  /* The description is text in a card here, not a sheet of paper. */
  .about :global(.prose-md) {
    border: 0;
    padding: 0;
    background: transparent;
  }
</style>
