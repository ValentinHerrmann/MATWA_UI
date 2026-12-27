<script lang="ts">
  import { Action, reasonMessage } from '$lib/action.svelte';
  import type { AdminData } from '$lib/adminData.svelte';
  import { api } from '$lib/api';
  import { t, tCount } from '$lib/i18n/index.svelte';
  import SharePanel from './SharePanel.svelte';
  import StepIntro from './StepIntro.svelte';
  import Submissions from './Submissions.svelte';
  import type { Section } from './sections';

  let { data, goto }: { data: AdminData; goto: (s: Section) => void } = $props();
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
        ? t('collect.open')
        : state === 'deadline_passed'
          ? t('collect.deadline')
          : t('collect.closed'),
  );
</script>

<div class="space-y-12">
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

  <section class="panel space-y-3">
    <h3 class="panel-title">{t('collect.shareTitle')}</h3>
    {#if state === 'draft'}<p class="max-w-prose text-sm">{t('collect.shareDraft')}</p>{/if}
    <SharePanel {survey} reload={data.reloadSurvey} due={state === 'open' && !n} />
  </section>

  <section>
    <div class="section-head">
      <h3 class="section-title">{t('collect.answersTitle')}</h3>
    </div>
    {#if n > capacity && capacity > 0}<p class="alert-warn mb-4">{t('overview.capacityWarning', { n: n - capacity })}</p>{/if}
    <Submissions {data} />
  </section>
</div>
