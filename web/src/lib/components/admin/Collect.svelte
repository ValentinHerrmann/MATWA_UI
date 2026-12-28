<script lang="ts">
  import { Action, reasonMessage } from '$lib/action.svelte';
  import type { AdminData } from '$lib/adminData.svelte';
  import { api } from '$lib/api';
  import { formatDate } from '$lib/format';
  import { i18n, t, tCount } from '$lib/i18n/index.svelte';
  import Icon from '../Icon.svelte';
  import SharePanel from './SharePanel.svelte';
  import StepIntro from './StepIntro.svelte';
  import Submissions from './Submissions.svelte';
  import type { Section } from './sections';

  /** `answers`: the list of all answers instead of the overview; it has an address of its own. */
  let { data, goto, answers, showAnswers }: { data: AdminData; goto: (s: Section) => void; answers: boolean; showAnswers: (on: boolean) => void } = $props();
  const survey = $derived(data.survey!);
  const n = $derived(survey.counts.submissions);
  const options = $derived(survey.projects.filter((p) => !p.withdrawn));
  const capacity = $derived(options.reduce((a, p) => a + p.capacity, 0));
  const state = $derived(survey.effectiveState);

  const act = new Action();
  const transition = (to: 'open' | 'closed') =>
    act.run(async () => {
      await api.post(`/api/admin/${survey.slug}/transition`, { to });
      await data.reloadAll();
    }, reasonMessage('transition'));

  const headline = $derived(n ? tCount('answers', n) : state === 'draft' ? t('collect.headDraft') : t('collect.headNone'));
  const text = $derived(
    state === 'draft'
      ? options.length
        ? t('collect.draft')
        : t('collect.draftNoOptions')
      : state === 'open'
        ? n
          ? t('collect.open')
          : t('collect.openNone')
        : state === 'deadline_passed'
          ? t('collect.deadline')
          : t('collect.closed'),
  );
  const latest = $derived(data.subs.reduce<(typeof data.subs)[number] | null>((a, s) => (!a || s.updatedAt > a.updatedAt ? s : a), null));
</script>

{#if answers}
  <div class="space-y-4">
    <button class="btn-ghost -ml-3 !px-3" onclick={() => showAnswers(false)}><Icon name="back" class="h-4 w-4" /> {t('steps.collect')}</button>
    <section class="card space-y-4 sm:!p-4">
      <h2 class="page-title">{n ? tCount('answers', n) : t('collect.headNone')}</h2>
      {@render tooMany()}
      <Submissions {data} />
    </section>
  </div>
{:else}
<div class="space-y-4">
  <StepIntro {headline} {text}>
    {#snippet actions()}
      {#if state === 'draft'}
        {#if options.length}
          <button class="btn-primary btn-lg" disabled={act.busy} onclick={() => transition('open')}>{t('overview.open')}</button>
        {:else}
          <button class="btn-primary btn-lg" onclick={() => goto('options')}>{t('next.addProjects')}</button>
        {/if}
      {:else if state === 'open' || state === 'deadline_passed'}
        {#if n}<button class="btn-primary btn-lg" onclick={() => goto('allocate')}>{t('collect.toAllocate')}</button>{/if}
        <button class="btn-secondary" disabled={act.busy || survey.demo} onclick={() => transition('closed')}>{t('overview.close')}</button>
      {:else}
        <button class="btn-primary btn-lg" onclick={() => goto(state === 'published' ? 'publish' : 'allocate')}>{state === 'published' ? t('steps.publish') : t('collect.toAllocate')}</button>
        {#if state === 'closed'}<button class="link" disabled={act.busy} onclick={() => transition('open')}>{t('overview.reopen')}</button>{/if}
      {/if}
    {/snippet}
  </StepIntro>
  {#if act.error}<p class="alert-error" role="alert">{act.error}</p>{/if}

  {@render tooMany()}

  <div class="grid items-start gap-4 lg:grid-cols-2 [&>*]:min-w-0">
    <section class="card space-y-4">
      <div>
        <h3 class="section-title">{t('collect.shareTitle')}</h3>
        <p class="mt-1 text-sm">{state === 'draft' ? `${t('collect.shareDraft')} ` : ''}{t('field.accessCode')}: <span class="font-mono font-semibold">{survey.accessCode}</span></p>
      </div>
      <SharePanel {survey} reload={data.reloadSurvey} due={state === 'open' && !n} />
    </section>

    <section class="card space-y-4">
      <div>
        <h3 class="section-title">{t('collect.answersTitle')}</h3>
        <p class="mt-1 text-sm break-anywhere">{latest ? t('collect.latest', { name: latest.name, date: formatDate(latest.updatedAt, i18n.locale, survey.timezone) }) : t('collect.answersNone')}</p>
      </div>
      <a
        class="btn-tonal"
        href="?tab=collect&view=answers"
        onclick={(e) => {
          e.preventDefault();
          showAnswers(true);
        }}>{n ? t('collect.openAnswers') : t('collect.addAnswers')} <Icon name="next" class="h-4 w-4" /></a
      >
    </section>
  </div>
</div>
{/if}

{#snippet tooMany()}
  {#if n > capacity && capacity > 0}<p class="alert-warn">{t('overview.capacityWarning', { n: n - capacity })}</p>{/if}
{/snippet}
