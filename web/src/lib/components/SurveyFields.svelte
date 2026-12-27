<script lang="ts">
  import type { Snippet } from 'svelte';
  import { timezones } from '$lib/format';
  import { t } from '$lib/i18n/index.svelte';
  import { maxExpiryDate, randomCode, type SurveyForm } from '$lib/surveyForm';
  import Markdown from './Markdown.svelte';
  import InfoTip from './InfoTip.svelte';
  import MarkdownTextarea from './MarkdownTextarea.svelte';

  /**
   * The fields shared by "New survey" (mode create) and Settings (mode edit), as two children of the caller's `form-split`
   * grid: what the survey is about, and beside it the rules, which already have sensible values.
   */
  let {
    f = $bindable(),
    mode,
    invalid = () => false,
    afterBasics,
    upload,
    busy = $bindable(),
  }: {
    f: SurveyForm;
    mode: 'create' | 'edit';
    invalid?: (field: string) => boolean;
    afterBasics?: Snippet;
    /** Uploads a pasted/dropped image and returns its URL; enables images in the description. */
    upload?: (file: File) => Promise<string>;
    /** True while images are uploading; the caller must not save meanwhile. */
    busy?: boolean;
  } = $props();

  let preview = $state(false);
  const tzList = timezones();
</script>

<div class="min-w-0 space-y-12">
<div class="space-y-5">
  <div>
    <label class="label" for="sf-title">{t('field.title')}</label>
    <input id="sf-title" class="input py-2.5 text-lg" bind:value={f.title} required maxlength="200" aria-invalid={invalid('title')} />
  </div>
  <div>
    <div class="flex items-center justify-between">
      <span class="mb-1 flex items-center gap-1.5"><label class="label !mb-0" for="sf-desc">{t('field.description')}</label><InfoTip label={t('help.markdown')} text={t('help.markdownText')} example={t('help.markdownExample')} after={t('help.markdownAfter')} /></span>
      <button type="button" class="btn-ghost btn-sm" onclick={() => (preview = !preview)}>{preview ? t('common.edit') : t('common.preview')}</button>
    </div>
    {#if preview}<Markdown source={f.descriptionMd || '—'} />{/if}
    <!-- Stays mounted during preview so running uploads still land in the text. -->
    <div class:hidden={preview}>
      <MarkdownTextarea id="sf-desc" class="input font-mono {mode === 'edit' ? 'min-h-48 lg:min-h-[32rem]' : 'min-h-32'}" bind:value={f.descriptionMd} bind:busy {upload} />
      {#if upload}<p class="hint">{t('field.markdownImageHint')}</p>{/if}
    </div>
  </div>
</div>

{@render afterBasics?.()}
</div>

<div class="panel form-side space-y-8">
<section class="space-y-4">
  <h2 class="panel-title">{t('create.rules')}</h2>
  <div class="grid grid-cols-2 items-end gap-4">
    <div>
      <span class="mb-1 flex items-center gap-1.5"><label class="label !mb-0" for="sf-min">{t('field.minRank')}</label><InfoTip label={t('help.ranks')} text={t('help.ranksText')} /></span>
      <input id="sf-min" type="number" class="input" min="1" max="200" bind:value={f.minRank} aria-invalid={invalid('minRank')} />
    </div>
    <div>
      <label class="label" for="sf-max">{t('field.maxRank')}</label>
      <input id="sf-max" type="number" class="input" min="1" max="200" bind:value={f.maxRank} aria-invalid={invalid('maxRank')} />
    </div>
  </div>
  {#if mode === 'edit'}<p class="hint !-mt-2">{t('settings.rankChangeHint')}</p>{/if}
  <label class="flex items-center gap-2 text-sm"><input type="checkbox" class="h-4 w-4" bind:checked={f.commentEnabled} /> {t('field.commentEnabled')}</label>
  <div>
    <label class="flex items-center gap-2 text-sm"><input type="checkbox" class="h-4 w-4" bind:checked={f.randomEnabled} /> {t('field.randomEnabled')}</label>
    <p class="hint">{t('field.randomEnabledHint')}</p>
  </div>
  <div class="space-y-4">
    <div>
      <span class="mb-1 flex items-center gap-1.5"><label class="label !mb-0" for="sf-deadline">{t('field.deadline')}</label><InfoTip label={t('help.deadline')} text={t('help.deadlineText')} /></span>
      <div class="flex gap-2">
        <input id="sf-deadline" type="datetime-local" class="input" bind:value={f.deadline} aria-invalid={invalid('closesAt')} />
        {#if f.deadline}<button type="button" class="btn-ghost btn-sm" onclick={() => (f.deadline = '')} aria-label={t('common.remove')}>✕</button>{/if}
      </div>
    </div>
    <div>
      <label class="label" for="sf-tz">{t('field.timezone')}</label>
      <select id="sf-tz" class="input" bind:value={f.timezone}>
        {#each tzList as z (z)}<option value={z}>{z}</option>{/each}
      </select>
    </div>
    <div>
      <label class="label" for="sf-exp">{t('field.expiry')}</label>
      <input id="sf-exp" type="date" class="input" bind:value={f.expiryDate} max={maxExpiryDate(f.timezone)} required aria-invalid={invalid('expiresAt')} />
      <p class="hint">{t('field.expiryHint')}</p>
    </div>
  </div>
</section>

<section class="space-y-4">
  <h2 class="panel-title">{t('create.access')}</h2>
  {@render codeField('accessCode', t('field.accessCode'), mode === 'create' ? t('field.accessCodeHint') : t('settings.codeChangeHint'))}
  <fieldset>
    <legend class="label flex items-center gap-1.5">{t('field.resultsMode')} <InfoTip label={t('help.resultsMode')} text={t('help.resultsModeText')} /></legend>
    <div class="space-y-2">
      {#each ['code', 'public', 'private'] as const as m (m)}
        <label class="flex items-start gap-2 text-sm">
          <input type="radio" name="sf-rm" value={m} bind:group={f.resultsMode} class="mt-1" />
          <span>{t(`resultsMode.${m}`)}<span class="block text-xs text-neutral-600 dark:text-neutral-400">{t(`resultsMode.${m}.hint`)}</span></span>
        </label>
      {/each}
    </div>
  </fieldset>
  {#if f.resultsMode === 'code'}{@render codeField('resultsCode', t('field.resultsCode'))}{/if}
</section>
</div>

{#snippet codeField(key: 'accessCode' | 'resultsCode', label: string, hint?: string)}
  <div>
    <span class="mb-1 flex items-center gap-1.5">
      <label class="label !mb-0" for="sf-{key}">{label}</label>
      {#if key === 'accessCode'}<InfoTip label={t('help.accessCode')} text={t('help.accessCodeText')} />{/if}
    </span>
    <div class="flex gap-2">
      <input id="sf-{key}" class="input font-mono" bind:value={f[key]} minlength="6" maxlength="64" aria-invalid={invalid(key)} />
      <button type="button" class="btn-secondary shrink-0 whitespace-nowrap" onclick={() => (f[key] = randomCode())}>{t('common.generate')}</button>
    </div>
    {#if hint}<p class="hint">{hint}</p>{/if}
  </div>
{/snippet}
