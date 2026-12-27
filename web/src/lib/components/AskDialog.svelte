<script lang="ts">
  import { untrack } from 'svelte';
  import { asker } from '$lib/ask.svelte';
  import { t } from '$lib/i18n/index.svelte';
  import Modal from './Modal.svelte';

  const q = $derived(asker.question);
  const act = asker.act;
  let input: HTMLInputElement | undefined = $state();
  $effect(() => {
    if (!asker.open) untrack(() => asker.closed());
  });
  $effect(() => {
    if (asker.open) input?.select();
  });
</script>

<!-- Going back leaves the page the question belongs to. -->
<svelte:window onpopstate={() => (asker.open = false)} />

<Modal bind:open={asker.open} title={q?.title ?? ''} compact>
  {#if q?.text}<p class="break-anywhere whitespace-pre-line">{q.text}</p>{/if}
  {#if q?.input}
    <label class="label" for="ask-input">{q.input.label}</label>
    <input id="ask-input" class="input" bind:this={input} bind:value={asker.value} autocomplete="off" onkeydown={(e) => e.key === 'Enter' && !e.isComposing && asker.submit()} />
  {/if}
  {#if act.error}<p class="alert-error mt-3" role="alert">{act.error}</p>{/if}
  {#snippet footer()}
    <button class="btn-secondary" disabled={act.busy} onclick={() => (asker.open = false)}>{t('common.cancel')}</button>
    <button class={q?.danger ? 'btn-danger' : 'btn-primary'} disabled={act.busy || (!!q?.input && !asker.value.trim())} onclick={() => asker.submit()}>{q?.action}</button>
  {/snippet}
</Modal>
