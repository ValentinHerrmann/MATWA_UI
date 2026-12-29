<script lang="ts">
  import { Action } from '$lib/action.svelte';
  import { api } from '$lib/api';
  import { Check } from '$lib/check.svelte';
  import { t } from '$lib/i18n/index.svelte';
  import FieldError from './FieldError.svelte';

  /** Access-code form: POSTs `{ code }` to `endpoint` (with optional extra headers, e.g. the link key), then calls `onunlocked`. */
  let {
    endpoint,
    label,
    submit,
    onunlocked,
    headers = {},
    initial = '',
  }: { endpoint: string; label: string; submit: string; onunlocked: () => Promise<void>; headers?: Record<string, string>; initial?: string } = $props();
  // svelte-ignore state_referenced_locally
  let code = $state(initial);
  const act = new Action();
  const filled = new Check(() => (code.trim() ? null : t('code.missing')));

  async function unlock(e: SubmitEvent) {
    e.preventDefault();
    if (!filled.passes('access-code')) return;
    await act.run(async () => {
      await api.post(endpoint, { code }, headers);
      await onunlocked();
    });
  }
</script>

<form class="space-y-3" onsubmit={unlock} novalidate>
  <label class="label" for="access-code">{label}</label>
  <input id="access-code" class="input font-mono" bind:value={code} autocomplete="off" autocapitalize="characters" required onblur={filled.blur} oninput={filled.clear} aria-invalid={!!filled.error} aria-describedby="access-code-error" />
  <FieldError text={filled.error} id="access-code" />
  {#if act.error}<p class="alert-error" role="alert">{act.error}</p>{/if}
  <button class="btn-primary w-full" disabled={act.busy}>{submit}</button>
</form>
