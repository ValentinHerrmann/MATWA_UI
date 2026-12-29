<script lang="ts">
  import Icon from '../Icon.svelte';
  import type { AdminData } from '$lib/adminData.svelte';
  import { api } from '$lib/api';
  import { ask } from '$lib/ask.svelte';
  import { formatDate } from '$lib/format';
  import { i18n, t } from '$lib/i18n/index.svelte';
  import { resultsLink } from '$lib/links';
  import { allocationLabels, allocationName } from '$lib/allocationNames';
  import Fold from '../Fold.svelte';
  import AllocationView from './AllocationView.svelte';
  import SharePanel from './SharePanel.svelte';
  import StepIntro from './StepIntro.svelte';
  import type { Section } from './sections';

  let { data, goto }: { data: AdminData; goto: (s: Section) => void } = $props();
  const survey = $derived(data.survey!);
  const published = $derived(data.allocations.find((a) => a.published) ?? null);
  const isPublished = $derived(survey.status === 'published');

  function unpublish() {
    void ask({
      title: t('matching.unpublish'),
      text: t('publish.confirmUnpublish'),
      action: t('matching.unpublish'),
      danger: true,
      run: async () => {
        await api.post(`/api/admin/${survey.slug}/unpublish`);
        await data.reloadAll().catch(() => {});
      },
    });
  }
</script>

<div class="space-y-4">
  <StepIntro
    headline={isPublished ? t('results.publishedAt', { date: formatDate(survey.publishedAt ?? 0, i18n.locale, survey.timezone) }) : t('publish.headNotYet')}
    text={isPublished ? '' : t('publish.notYet')}
  >
    {#snippet actions()}
      {#if isPublished}
        {#if survey.resultsMode !== 'private'}<a class="btn-primary btn-lg" href={resultsLink(window.location.origin, survey.slug, survey.resultsLinkKey)} target="_blank" rel="noopener">{t('overview.viewResults')}<Icon name="external" class="h-4 w-4" /></a>{/if}
        <button class="link" onclick={unpublish}>{t('matching.unpublish')}</button>
      {:else}
        <button class="btn-primary btn-lg" onclick={() => goto('allocate')}>{t('publish.toAllocate')}</button>
      {/if}
    {/snippet}
  </StepIntro>
  {#if survey.publishedStale}
    <p class="alert-warn flex flex-wrap items-center justify-between gap-2">
      <span>{t('overview.publishedStale')}</span>
      <button class="btn-secondary btn-sm" onclick={() => goto('allocate')}>{t('next.republish')}</button>
    </p>
  {/if}

  {#if isPublished}
    <section class="card space-y-4">
      <h3 class="section-title">{t('publish.shareTitle')}</h3>
      <SharePanel {survey} reload={data.reloadSurvey} which="results" />
    </section>
  {:else}
    <Fold card title={t('publish.shareTitle')} value={t(survey.resultsMode === 'private' ? 'resultsMode.private.hint' : 'publish.shareBefore')}><SharePanel {survey} reload={data.reloadSurvey} which="results" /></Fold>
  {/if}

  {#if published}
    <section class="card">
      <div class="section-head">
        <h3 class="section-title">{t('publish.listTitle')}</h3>
        <span class="text-sm text-neutral-600 dark:text-neutral-400">{allocationName(published, allocationLabels(data.allocations), t)}</span>
      </div>
      <AllocationView allocation={published} subs={data.subs} projects={survey.projects} title={survey.title} print />
    </section>
  {/if}
</div>
