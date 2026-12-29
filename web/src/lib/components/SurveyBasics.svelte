<script lang="ts">
  import { untrack } from 'svelte';
  import { t } from '$lib/i18n/index.svelte';
  import type { SurveyForm } from '$lib/surveyForm';
  import FieldError from './FieldError.svelte';
  import InfoTip from './InfoTip.svelte';
  import Markdown from './Markdown.svelte';
  import MarkdownTextarea from './MarkdownTextarea.svelte';

  /** Title and description. New surveys start with the title only; the description opens on request. */
  let {
    f = $bindable(),
    mode,
    invalid = () => false,
    note = () => null,
    upload,
    busy = $bindable(),
  }: {
    f: SurveyForm;
    mode: 'create' | 'edit';
    invalid?: (field: string) => boolean;
    /** The message to show below a field. */
    note?: (field: string) => string | null;
    /** Uploads a pasted/dropped image and returns its URL; enables images in the description. */
    upload?: (file: File) => Promise<string>;
    /** True while images are uploading; the caller must not save meanwhile. */
    busy?: boolean;
  } = $props();

  let preview = $state(false);
  let wanted = $state(untrack(() => mode === 'edit'));
  // An import can bring a description along; from then on the field stays, also while it is empty.
  $effect(() => {
    if (f.descriptionMd) wanted = true;
  });
</script>

<div>
  <label class="label" for="sf-title">{t('field.title')}</label>
  <input id="sf-title" class="input py-2.5 text-lg" bind:value={f.title} required maxlength="200" placeholder={mode === 'create' ? t('create.titlePlaceholder') : ''} data-field="title" aria-invalid={invalid('title')} aria-describedby="sf-title-error" />
  <FieldError text={note('title')} id="sf-title" />
</div>
{#if wanted}
  <div>
    <div class="flex items-center justify-between">
      <span class="mb-1 flex items-center gap-1.5"><label class="label !mb-0" for="sf-desc">{t('field.description')}</label><InfoTip label={t('help.markdown')} text={t('help.markdownText')} example={t('help.markdownExample')} after={t('help.markdownAfter')} /></span>
      <button type="button" class="btn-ghost btn-sm" onclick={() => (preview = !preview)}>{preview ? t('common.edit') : t('common.preview')}</button>
    </div>
    {#if preview}<Markdown source={f.descriptionMd || '—'} />{/if}
    <!-- Stays mounted during preview so running uploads still land in the text. -->
    <div class:hidden={preview}>
      <MarkdownTextarea id="sf-desc" class="input font-mono {mode === 'edit' ? 'min-h-64' : 'min-h-40'}" bind:value={f.descriptionMd} bind:busy {upload} />
      {#if upload}<p class="hint">{t('field.markdownImageHint')}</p>{/if}
    </div>
  </div>
{:else}
  <button type="button" class="link" onclick={() => (wanted = true)}>+ {t('create.addDescription')}</button>
{/if}
