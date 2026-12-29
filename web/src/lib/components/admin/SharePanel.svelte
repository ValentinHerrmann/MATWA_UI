<script lang="ts">
  import type { AdminSurveyDto } from '@matwa/shared';
  import { api } from '$lib/api';
  import { ask } from '$lib/ask.svelte';
  import { copyText } from '$lib/format';
  import { t } from '$lib/i18n/index.svelte';
  import { resultsLink, studentLink } from '$lib/links';
  import CopyField from '../CopyField.svelte';
  import Fold from '../Fold.svelte';
  import Icon from '../Icon.svelte';

  /**
   * The links for students: `survey` = where they answer, `results` = where they see the allocation. `due`: sending the
   * link is the next thing to do, so its button is the main one of the page.
   */
  let { survey, reload, which = 'survey', due = false }: { survey: AdminSurveyDto; reload: () => Promise<void>; which?: 'survey' | 'results'; due?: boolean } = $props();
  const origin = window.location.origin;
  const sLink = $derived(studentLink(origin, survey.slug, survey.studentLinkKey));
  const rLink = $derived(resultsLink(origin, survey.slug, survey.resultsLinkKey));
  let copied = $state(false);
  const rotateLink = (target: 'student' | 'results') => {
    const label = target === 'student' ? t('overview.rotateStudent') : t('overview.rotateResults');
    void ask({
      title: label,
      text: t('overview.rotateConfirm'),
      action: label,
      danger: true,
      run: async () => {
        await api.post(`/api/admin/${survey.slug}/links/rotate`, { target });
        await reload();
      },
    });
  };

  /** Ready-to-paste text for an e-mail, a learning platform or the class chat. */
  const invitation = $derived(
    which === 'survey'
      ? t('share.invitation', { title: survey.title, link: sLink, code: survey.accessCode })
      : t('share.resultsInvitation', { title: survey.title, link: rLink }) +
          (survey.resultsMode === 'code' && survey.resultsCode ? '\n' + t('share.resultsCodeLine', { code: survey.resultsCode }) : ''),
  );
  async function copyInvitation() {
    copied = await copyText(invitation);
    setTimeout(() => (copied = false), 1500);
  }
</script>

<div class="space-y-4">
  {#if survey.legacyLinks.student || survey.legacyLinks.results}<p class="alert-warn">{t('overview.legacyLinks')}</p>{/if}
  {#if survey.keysFromUpgrade}<p class="alert-warn">{t('overview.keysFromUpgrade')}</p>{/if}
  {#if which === 'results' && survey.resultsMode === 'private'}
  <p class="alert-warn">{t('publish.private')}</p>
  {:else}
  <div class="flex flex-wrap items-center gap-x-5 gap-y-3">
    <button class={due ? 'btn-primary' : 'btn-tonal'} onclick={copyInvitation}><Icon name={copied ? 'check' : 'share'} class="h-4 w-4" />{copied ? t('common.copied') : t(which === 'survey' ? 'share.copyInvitation' : 'share.copyResults')}</button>
    <!-- Once published, the page's main button already leads to the results. -->
    {#if which === 'survey'}<a class="link" href={sLink} target="_blank" rel="noopener">{t('collect.preview')} <Icon name="external" class="inline h-4 w-4" /></a>
    {:else if survey.status !== 'published'}<a class="link" href={rLink} target="_blank" rel="noopener">{t('overview.viewResults')} <Icon name="external" class="inline h-4 w-4" /></a>{/if}
  </div>
  {/if}
  <Fold title={t('share.fields')}>
    <div class="space-y-4">
      {#if which === 'survey'}
        <CopyField label={t('create.studentLink')} value={sLink} hint={t('overview.linksHint')} />
        <CopyField label={t('field.accessCode')} value={survey.accessCode} />
      {:else}
        <CopyField label={t('create.resultsLink')} value={rLink} hint={survey.resultsMode === 'code' ? t('overview.linksHint') : t(`resultsMode.${survey.resultsMode}.hint`)} />
        {#if survey.resultsMode === 'code' && survey.resultsCode}<CopyField label={t('field.resultsCode')} value={survey.resultsCode} />{/if}
      {/if}
      <div class="border-t border-neutral-200 pt-4 text-sm dark:border-neutral-700">
        <p class="font-medium">{t('share.leaked')}</p>
        <p class="mt-1 text-neutral-600 dark:text-neutral-400">{t('share.leakedHint')}</p>
        <button class="btn-secondary btn-sm mt-2" disabled={survey.demo} onclick={() => rotateLink(which === 'survey' ? 'student' : 'results')}>
          {which === 'survey' ? t('overview.rotateStudent') : t('overview.rotateResults')}
        </button>
      </div>
    </div>
  </Fold>
</div>
