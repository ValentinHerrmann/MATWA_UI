<script lang="ts">
  import { t } from '$lib/i18n/index.svelte';
  import { randomCode, type SurveyForm } from '$lib/surveyForm';
  import { changed } from '$lib/problems.svelte';
  import FieldError from './FieldError.svelte';
  import InfoTip from './InfoTip.svelte';

  /** Who gets in: the code for the survey, and who may see the results. */
  let { f = $bindable(), mode, invalid = () => false, note = () => null }: { f: SurveyForm; mode: 'create' | 'edit'; invalid?: (field: string) => boolean; note?: (field: string) => string | null } = $props();
</script>

{@render codeField('accessCode', t('field.accessCode'), mode === 'create' ? t('field.accessCodeHint') : t('settings.codeChangeHint'))}
<fieldset>
  <legend class="label flex items-center gap-1.5">{t('field.resultsMode')} <InfoTip label={t('help.resultsMode')} text={t('help.resultsModeText')} /></legend>
  <div>
    {#each ['code', 'public', 'private'] as const as m (m)}
      <label class="flex min-h-[44px] items-start gap-2 py-1 text-sm">
        <input type="radio" name="sf-rm" value={m} bind:group={f.resultsMode} class="mt-1" />
        <span>{t(`resultsMode.${m}`)}<span class="block text-xs text-neutral-600 dark:text-neutral-400">{t(`resultsMode.${m}.hint`)}</span></span>
      </label>
    {/each}
  </div>
</fieldset>
{#if f.resultsMode === 'code'}{@render codeField('resultsCode', t('field.resultsCode'))}{/if}

{#snippet codeField(key: 'accessCode' | 'resultsCode', label: string, hint?: string)}
  <div class="max-w-md">
    <span class="mb-1 flex items-center gap-1.5">
      <label class="label !mb-0" for="sf-{key}">{label}</label>
      {#if key === 'accessCode'}<InfoTip label={t('help.accessCode')} text={t('help.accessCodeText')} />{/if}
    </span>
    <div class="flex gap-2">
      <input id="sf-{key}" class="input font-mono" bind:value={f[key]} minlength="6" maxlength="64" data-field={key} aria-invalid={invalid(key)} aria-describedby="sf-{key}-error" />
      <button type="button" class="btn-secondary shrink-0 whitespace-nowrap" onclick={(e) => { f[key] = randomCode(); changed(e); }}>{t('common.generate')}</button>
    </div>
    <FieldError text={note(key)} id="sf-{key}" />
    {#if hint}<p class="hint">{hint}</p>{/if}
  </div>
{/snippet}
