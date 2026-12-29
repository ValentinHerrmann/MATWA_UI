<script lang="ts">
  import type { FileKind } from '@matwa/shared';
  import { formatBytes } from '$lib/format';
  import { t } from '$lib/i18n/index.svelte';
  import Markdown from './Markdown.svelte';

  let { file }: { file: { uuid: string; filename: string; size: number; kind: FileKind; missing?: boolean } } = $props();
  let open = $state(false);
  let mdText = $state<string | null>(null);
  let mdError = $state(false);
  const href = $derived(`/api/files/${file.uuid}`);

  async function toggle() {
    open = !open;
    if (open && file.kind === 'markdown' && mdText === null) {
      try {
        const res = await fetch(href, { credentials: 'same-origin' });
        if (!res.ok) throw new Error();
        const text = await res.text();
        mdText = text.length > 1_000_000 ? text.slice(0, 1_000_000) : text;
      } catch {
        mdError = true;
      }
    }
  }
</script>

<!-- Name first, actions always on the line below, so that a list of files lines up. -->
<div>
  <div class="px-4 py-3">
    <p class="flex items-baseline justify-between gap-3">
      <span class="min-w-0 truncate text-sm font-medium" title={file.filename}>{file.filename}</span>
      <span class="shrink-0 text-xs text-neutral-600 dark:text-neutral-400">{formatBytes(file.size)}</span>
    </p>
    <div class="mt-1 flex flex-wrap items-center gap-x-4">
      {#if file.missing}
        <span class="text-sm text-red-700 dark:text-red-400">{t('files.missing')}</span>
      {:else}
        {#if file.kind === 'other'}
          <span class="text-sm text-amber-800 dark:text-amber-300" title={t('files.unusualHint')}>{t('files.unusual')}</span>
        {:else}
          <button type="button" class="link py-3" onclick={toggle} aria-expanded={open}>{open ? t('common.hide') : t('files.view')}</button>
        {/if}
        {#if file.kind === 'pdf'}
          <a class="link py-3" href={href} target="_blank" rel="noopener noreferrer">{t('files.openTab')}</a>
        {/if}
        <a class="link py-3" href="{href}?download=1" download={file.filename}>{t('files.download')}</a>
      {/if}
    </div>
  </div>
  {#if open}
    <div class="border-t border-neutral-200 p-3 dark:border-neutral-800">
      {#if file.kind === 'pdf'}
        <iframe src={href} title={file.filename} class="h-[85vh] w-full border border-neutral-200 bg-white dark:border-neutral-700"></iframe>
        <p class="hint">{t('files.pdfFallback')}</p>
      {:else if mdError}
        <p class="alert-error">{t('files.loadError')}</p>
      {:else if mdText === null}
        <p class="text-sm text-neutral-600 dark:text-neutral-400">{t('common.loading')}</p>
      {:else}
        <Markdown source={mdText} />
      {/if}
    </div>
  {/if}
</div>
