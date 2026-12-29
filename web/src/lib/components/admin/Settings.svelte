<script lang="ts">
  import { onDestroy, tick, untrack } from 'svelte';
  import { goto } from '$app/navigation';
  import type { AdminSurveyDto } from '@matwa/shared';
  import { Action } from '$lib/action.svelte';
  import { api, ApiError } from '$lib/api';
  import { ask } from '$lib/ask.svelte';
  import { ImageSession } from '$lib/imageSession';
  import { downloadText } from '$lib/format';
  import { t } from '$lib/i18n/index.svelte';
  import { surveyFormFrom, surveyPayload } from '$lib/surveyForm';
  import { adminLink } from '$lib/links';
  import { Check } from '$lib/check.svelte';
  import { Problems, rulesProblem, titleProblem } from '$lib/problems.svelte';
  import FieldError from '../FieldError.svelte';
  import CopyField from '../CopyField.svelte';
  import StepIntro from './StepIntro.svelte';
  import Modal from '../Modal.svelte';
  import Fold from '../Fold.svelte';
  import SurveyAccess from '../SurveyAccess.svelte';
  import SurveyBasics from '../SurveyBasics.svelte';
  import SurveyExtras from '../SurveyExtras.svelte';
  import SurveyRules from '../SurveyRules.svelte';

  let { survey, reload }: { survey: AdminSurveyDto; reload: () => Promise<void> } = $props();

  // Local editable copy of the loaded survey; re-initialised after saving or resetting.
  let f = $state(untrack(() => surveyFormFrom(survey)));
  // The revision the form was loaded from: the admin page reloads in the background, so `survey.rev` may be newer.
  let baseRev = untrack(() => survey.rev);
  // Images still uploading into the description: saving now would store their placeholders.
  let uploading = $state(false);
  // Pasted images are uploaded right away; those the saved description does not use are deleted again.
  const images = new ImageSession(untrack(() => survey.slug));
  const dropUnused = async (keep: string) => {
    if (await images.drop(keep)) await reload();
  };
  onDestroy(() => void dropUnused(survey.descriptionMd));
  let saved = $state(false);
  let rotated = $state<{ adminToken: string; pin: string } | null>(null);
  let rekeyed = $state(false);
  let credentialsOpen = $state(untrack(() => survey.keysFromUpgrade));
  let deleteOpen = $state(false);
  let confirmSlug = $state('');
  const act = new Action();
  const rotatedLink = $derived(rotated ? adminLink(window.location.origin, survey.slug, rotated.adminToken) : '');
  const rotatedLinkWithPin = $derived(rotated ? adminLink(window.location.origin, survey.slug, rotated.adminToken, rotated.pin) : '');

  let form: HTMLFormElement | undefined = $state();
  let accessOpen = $state(false);
  const problem = () => titleProblem(f) ?? rulesProblem(f);
  const problems = new Problems(problem);
  const slugCheck = new Check(() => (confirmSlug.trim() === survey.slug ? null : t('settings.slugMismatch', { slug: survey.slug })));

  async function save(e: SubmitEvent) {
    e.preventDefault();
    if (uploading) return;
    saved = false;
    act.error = null;
    const p = problem();
    problems.current = p;
    if (p) {
      if (p.fields.some((x) => /Code$/.test(x))) accessOpen = true;
      await tick();
      form?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
      return;
    }
    const payload = surveyPayload(f);
    saved = await act.run(
      async () => {
        await api.patch(`/api/admin/${survey.slug}`, { rev: baseRev, ...payload });
        await reload();
        f = surveyFormFrom(survey);
        baseRev = survey.rev;
        await dropUnused(survey.descriptionMd);
      },
      (e) =>
        e instanceof ApiError && e.code === 'VALIDATION' && Array.isArray(e.details)
          ? `${t('error.VALIDATION')} (${(e.details as { path: (string | number)[] }[]).map((d) => d.path.join('.')).join(', ')})`
          : null,
    );
  }

  async function reset() {
    await reload();
    await dropUnused(survey.descriptionMd);
    f = surveyFormFrom(survey);
    baseRev = survey.rev;
    act.error = null;
    problems.clear();
  }

  function rotate() {
    void ask({
      title: t('settings.rotate'),
      text: t('settings.rotateConfirm'),
      action: t('settings.rotate'),
      danger: true,
      run: async () => (rotated = await api.post(`/api/admin/${survey.slug}/credentials/rotate`)),
    });
  }

  function rekey() {
    void ask({
      title: t('settings.rekey'),
      text: t('settings.rekeyConfirm'),
      action: t('settings.rekey'),
      danger: true,
      run: async () => {
        rotated = await api.post(`/api/admin/${survey.slug}/rekey`);
        rekeyed = true;
        await reload().catch(() => {}); // the new credentials are on the page: do not re-encrypt again
      },
    });
  }

  async function del() {
    if (!slugCheck.passes('del-slug')) return;
    deleteOpen = false;
    if (await act.run(() => api.del(`/api/admin/${survey.slug}`, { confirmSlug: confirmSlug.trim() }))) await goto('/');
  }
</script>

<div class="mx-auto max-w-3xl space-y-4">
  <StepIntro headline={t('admin.tab.settings')} text={survey.demo ? t('demo.settingsReadonly') : ''} />
  <form bind:this={form} class="space-y-4" onsubmit={save} onfocusout={problems.blur} oninput={problems.clear} novalidate>
    <!-- The demo survey shows its settings, but they cannot be changed. -->
    <fieldset class="space-y-4 [&>*]:min-w-0" disabled={survey.demo}>
      <section class="card space-y-5"><SurveyBasics bind:f mode="edit" invalid={problems.has} note={problems.note} bind:busy={uploading} upload={images.upload} /></section>
      <section class="card space-y-5">
        <h3 class="section-title">{t('create.rules')}</h3>
        <SurveyRules bind:f mode="edit" invalid={problems.has} note={problems.note} />
        <SurveyExtras bind:f invalid={problems.has} note={problems.note} />
      </section>
      <Fold card title={t('create.access')} value={t('settings.accessValue', { code: f.accessCode, mode: t(`resultsMode.${f.resultsMode}`) })} bind:open={accessOpen}>
        <div class="space-y-5"><SurveyAccess bind:f mode="edit" invalid={problems.has} note={problems.note} /></div>
      </Fold>
    </fieldset>
    {#if !survey.demo}
    <div class="sticky bottom-3 z-10 flex flex-wrap items-center justify-end gap-2 rounded-xl border border-neutral-200 bg-white p-3 shadow-md dark:border-neutral-700 dark:bg-neutral-900">
      {#if act.error}<p class="alert-error mr-auto" role="alert">{act.error}</p>{/if}
      {#if saved}<p class="mr-auto text-sm text-emerald-700 dark:text-emerald-400" role="status">{t('settings.saved')}</p>{/if}
      <button type="button" class="btn-ghost" onclick={reset}>{t('settings.reset')}</button>
      <button class="btn-primary" disabled={act.busy || uploading}>{act.busy ? t('common.saving') : t('common.save')}</button>
    </div>
    {/if}
  </form>

  <Fold card title={t('settings.credentials')} value={t('settings.credentialsValue')} bind:open={credentialsOpen}>
    <div class="max-w-prose space-y-3">
    <p class="text-sm text-neutral-600 dark:text-neutral-400">{t('settings.rotateHint')}</p>
    {#if rotated}
      <CopyField label={t('create.adminLink')} value={rotatedLink} secret />
      <CopyField label={t('create.pin')} value={rotated.pin} secret />
      <CopyField label={t('create.adminLinkWithPin')} value={rotatedLinkWithPin} secret hint={t('create.adminLinkWithPinHint')} />
      <p class="alert-warn">{t('create.saveWarning')}</p>
      {#if rekeyed}<p class="alert-warn">{t('settings.rekeyDone')}</p>{/if}
      <button
        class="btn-secondary"
        onclick={() =>
          downloadText(`survey-${survey.slug}-admin.txt`, `${survey.title}\n\n${t('create.adminLink')}: ${rotatedLink}\n${t('create.pin')}: ${rotated!.pin}\n${t('create.adminLinkWithPin')}: ${rotatedLinkWithPin}\n`)}
        >{t('create.downloadTxt')}</button
      >
    {:else}
      <button class="btn-secondary" disabled={act.busy || survey.demo} onclick={rotate}>{t('settings.rotate')}</button>
      <p class="text-sm text-neutral-600 dark:text-neutral-400">{t('settings.rekeyHint')}</p>
      {#if survey.keysFromUpgrade}<p class="alert-warn">{t('overview.keysFromUpgrade')}</p>{/if}
      <button class="btn-secondary" disabled={act.busy || survey.demo} onclick={rekey}>{t('settings.rekey')}</button>
    {/if}
    </div>
  </Fold>

  <Fold card title={t('settings.delete')} value={t('settings.deleteHint')}>
    <div class="space-y-3">
    <button class="btn-danger" disabled={survey.demo} onclick={() => { confirmSlug = ''; slugCheck.clear(); deleteOpen = true; }}>{t('settings.delete')}</button>
    </div>
  </Fold>
</div>

<Modal bind:open={deleteOpen} title={t('settings.confirmDeleteTitle', { title: survey.title })}>
  <p class="mb-3 text-sm">{t('common.cannotUndo')}</p>
  <label class="label" for="del-slug">{t('settings.deleteConfirm', { slug: survey.slug })}</label>
  <input id="del-slug" class="input font-mono" bind:value={confirmSlug} onblur={slugCheck.blur} oninput={slugCheck.clear} aria-invalid={!!slugCheck.error} aria-describedby="del-slug-error" autocomplete="off" />
  <FieldError text={slugCheck.error} id="del-slug" />
  {#snippet footer()}
    <button class="btn-secondary" data-autofocus onclick={() => (deleteOpen = false)}>{t('common.cancel')}</button>
    <button class="btn-danger" onclick={del}>{t('settings.delete')}</button>
  {/snippet}
</Modal>
