<script lang="ts">
  import { t } from '$lib/i18n/index.svelte';
  import type { SurveyForm } from '$lib/surveyForm';
  import InfoTip from './InfoTip.svelte';

  /** How many choices, and until when. */
  let { f = $bindable(), mode, invalid = () => false }: { f: SurveyForm; mode: 'create' | 'edit'; invalid?: (field: string) => boolean } = $props();
</script>

<div>
  <div class="grid max-w-lg grid-cols-2 items-end gap-4">
    <div>
      <span class="mb-1 flex items-center gap-1.5"><label class="label !mb-0" for="sf-min">{t('field.minRank')}</label><InfoTip label={t('help.ranks')} text={t('help.ranksText')} /></span>
      <input id="sf-min" type="number" class="input" min="1" max="200" bind:value={f.minRank} aria-invalid={invalid('minRank')} />
    </div>
    <div>
      <label class="label" for="sf-max">{t('field.maxRank')}</label>
      <input id="sf-max" type="number" class="input" min="1" max="200" bind:value={f.maxRank} aria-invalid={invalid('maxRank')} />
    </div>
  </div>
  {#if mode === 'edit'}<p class="hint">{t('settings.rankChangeHint')}</p>{/if}
</div>
<div class="max-w-sm">
  <span class="mb-1 flex items-center gap-1.5"><label class="label !mb-0" for="sf-deadline">{t('field.deadline')}</label><InfoTip label={t('help.deadline')} text={t('help.deadlineText')} /></span>
  <div class="flex gap-2">
    <input id="sf-deadline" type="datetime-local" class="input" bind:value={f.deadline} aria-invalid={invalid('closesAt')} />
    {#if f.deadline}<button type="button" class="btn-ghost btn-sm" onclick={() => (f.deadline = '')} aria-label={t('common.remove')}>✕</button>{/if}
  </div>
</div>
