<script lang="ts">
  import FieldError from './FieldError.svelte';
  import { timezones } from '$lib/format';
  import { t } from '$lib/i18n/index.svelte';
  import { maxExpiryDate, type SurveyForm } from '$lib/surveyForm';

  /** Settings that already have a sensible value: comment, random places, time zone, deletion date. */
  let { f = $bindable(), invalid = () => false, note = () => null }: { f: SurveyForm; invalid?: (field: string) => boolean; note?: (field: string) => string | null } = $props();
  const tzList = timezones();
</script>

<label class="check"><input type="checkbox" class="h-4 w-4" bind:checked={f.commentEnabled} /> {t('field.commentEnabled')}</label>
<div>
  <label class="check"><input type="checkbox" class="h-4 w-4" bind:checked={f.randomEnabled} /> {t('field.randomEnabled')}</label>
  <p class="hint !mt-0">{t('field.randomEnabledHint')}</p>
</div>
<div class="grid gap-4 sm:grid-cols-2">
  <div>
    <label class="label" for="sf-tz">{t('field.timezone')}</label>
    <select id="sf-tz" class="input" bind:value={f.timezone}>
      {#each tzList as z (z)}<option value={z}>{z}</option>{/each}
    </select>
  </div>
  <div>
    <label class="label" for="sf-exp">{t('field.expiry')}</label>
    <input id="sf-exp" type="date" class="input" bind:value={f.expiryDate} max={maxExpiryDate(f.timezone)} required data-field="expiresAt" aria-invalid={invalid('expiresAt')} aria-describedby="sf-exp-error" />
    <FieldError text={note('expiresAt')} id="sf-exp" />
    <p class="hint">{t('field.expiryHint')}</p>
  </div>
</div>
