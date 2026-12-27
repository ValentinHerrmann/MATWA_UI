<script lang="ts">
  import { onMount } from 'svelte';
  import { page } from '$app/state';
  import { normalizeName, type FileKind, type ResultsInfoDto } from '@matwa/shared';
  import { api, ApiError } from '$lib/api';
  import { linkKeyFromHash, linkKeyHeaders } from '$lib/links';
  import { formatDate } from '$lib/format';
  import { i18n, t, tError } from '$lib/i18n/index.svelte';
  import CodeForm from '$components/CodeForm.svelte';
  import FileList from '$components/FileList.svelte';
  import { withoutEmbedded } from '$lib/markdownImages';
  import Markdown from '$components/Markdown.svelte';

  type RFile = { uuid: string; filename: string; size: number; mime: string; kind: FileKind; missing: boolean };
  interface Results {
    title: string;
    descriptionMd: string;
    publishedAt: number;
    projects: { projectId: number; title: string; descriptionMd: string; capacity: number; students: string[]; files: RFile[] }[];
    unmatched: string[];
    files: RFile[];
  }

  const slug = $derived(page.params.slug ?? '');
  let meta = $state<ResultsInfoDto | null>(null);
  let results = $state<Results | null>(null);
  // Images embedded in the descriptions are shown there, not again as downloads.
  const generalFiles = $derived(results ? withoutEmbedded(results.files, results.descriptionMd, ...results.projects.map((p) => p.descriptionMd)) : []);
  let notFound = $state(false);
  let unlockError = $state<string | null>(null);
  let query = $state('');
  // Secret part of the link (#k=...); sent as a header, never as part of a URL.
  let keyHeaders = $state<Record<string, string>>({});

  async function load() {
    keyHeaders = linkKeyHeaders(linkKeyFromHash());
    try {
      const m = await api.get<ResultsInfoDto>(`/api/r/${slug}`, keyHeaders);
      meta = m;
      if (!m.published) return;
      if (m.unlocked) await loadResults();
      else if (!m.needsCode && m.linkStatus !== 'invalid') {
        // Public results: the link key alone opens them; this starts a session so files can be opened too.
        try {
          await api.post(`/api/r/${slug}/unlock`, {}, keyHeaders);
        } catch (e) {
          // Only a rejected key means the link is wrong; anything else (e.g. too many attempts) is shown as it is.
          if ((e as ApiError).status === 401) meta = { ...m, linkStatus: 'invalid' };
          else unlockError = tError((e as ApiError).code);
          return;
        }
        await loadResults();
      }
    } catch (e) {
      if ((e as ApiError).status === 404) notFound = true;
    }
  }
  onMount(() => {
    load();
    // A corrected link (#k=...) pasted into the same tab only changes the hash: start over with the new key.
    const onHash = () => window.location.reload();
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  });

  const loadResults = async () => {
    results = await api.get(`/api/r/${slug}/results`);
  };

  const q = $derived(normalizeName(query));
  const hit = (n: string) => q.length > 0 && normalizeName(n).includes(q);
  const myProjects = $derived(results && q ? results.projects.filter((p) => p.students.some(hit)) : []);
  const meUnmatched = $derived(results && q ? results.unmatched.some(hit) : false);
</script>

<svelte:head><title>{results?.title ?? meta?.title ?? t('app.name')} · {t('results.title')}</title></svelte:head>

{#if notFound}
  <div class="mx-auto max-w-lg">
    <h1 class="text-xl font-semibold">{t('student.notFound')}</h1>
    <p class="mt-2 text-neutral-600 dark:text-neutral-400">{t('student.notFoundHint')}</p>
  </div>
{:else if !meta}
  <p class="text-center text-neutral-600 dark:text-neutral-400">{t('common.loading')}</p>
{:else if !meta.unlocked && meta.linkStatus === 'invalid'}
  <div class="mx-auto max-w-lg">
    <h1 class="text-xl font-semibold">{t('student.linkInvalid')}</h1>
    <p class="mt-2 text-neutral-600 dark:text-neutral-400">{t('student.linkInvalidHint')}</p>
  </div>
{:else if !meta.published}
  <div class="mx-auto max-w-lg">
    <h1 class="text-xl font-semibold">{meta.title ?? t('results.title')}</h1>
    <p class="mt-2 text-neutral-600 dark:text-neutral-400">{t('results.notYet')}</p>
  </div>
{:else if !results && meta.needsCode}
  <div class="card mx-auto max-w-md">
    <h1 class="mb-3 text-xl font-semibold">{meta.title ?? t('results.title')}</h1>
    <CodeForm endpoint="/api/r/{slug}/unlock" headers={keyHeaders} label={t('results.enterCode')} submit={t('results.show')} onunlocked={loadResults} />
  </div>
{:else if !results && unlockError}
  <p class="alert-error mx-auto max-w-lg" role="alert">{unlockError}</p>
{:else if !results}
  <p class="text-center text-neutral-600 dark:text-neutral-400">{t('common.loading')}</p>
{:else}
  <div class="space-y-8">
    <header>
      <h1 class="page-title">{results.title}</h1>
      <p class="mt-1 text-sm text-neutral-600 dark:text-neutral-400">{t('results.publishedAt', { date: formatDate(results.publishedAt, i18n.locale) })}</p>
    </header>

    <div class="panel max-sm:bleed max-sm:rounded-none max-sm:px-safe lg:p-6">
      <label class="panel-title mb-2 block" for="search">{t('results.search')}</label>
      <input id="search" class="input max-w-md py-2.5 text-base" bind:value={query} placeholder={t('results.searchPlaceholder')} />
      {#if q}
        <div class="mt-4" aria-live="polite">
          {#if myProjects.length}
            {#each myProjects as p (p.projectId)}
              <p class="text-xl font-semibold break-anywhere text-emerald-800 dark:text-emerald-300">{t('results.foundIn', { project: p.title })}</p>
            {/each}
          {:else if meUnmatched}
            <p class="alert-warn">{t('results.foundUnmatched')}</p>
          {:else}
            <p class="text-sm text-neutral-600 dark:text-neutral-400">{t('results.noHit')}</p>
          {/if}
        </div>
      {/if}
    </div>

    {#if generalFiles.length}
      <section class="space-y-3">
        <h2 class="section-title">{t('results.files')}</h2>
        <FileList files={generalFiles} />
      </section>
    {/if}

    <section class="grid gap-x-8 gap-y-8 md:grid-cols-2 2xl:grid-cols-3 [&>*]:min-w-0">
      {#each results.projects as p (p.projectId)}
        <article class="space-y-3">
          <div class="flex items-baseline justify-between gap-3 border-b border-neutral-300 pb-1 dark:border-neutral-700">
            <h2 class="min-w-0 font-semibold">{p.title}</h2>
            <span class="shrink-0 text-sm text-neutral-600 dark:text-neutral-400 tabular-nums">{t('alloc.places', { n: p.students.length, max: p.capacity })}</span>
          </div>
          {#if p.students.length}
            <ul class="gap-x-6 text-sm sm:columns-2">
              {#each p.students as s, i (i)}
                <li class="py-0.5 break-anywhere">{#if hit(s)}<mark class="rounded-sm bg-amber-200 px-1 font-semibold text-neutral-900">{s}</mark>{:else}{s}{/if}</li>
              {/each}
            </ul>
          {:else}
            <p class="text-sm text-neutral-600 dark:text-neutral-400">{t('results.noStudents')}</p>
          {/if}
          {#if p.descriptionMd}
            <details class="text-sm"><summary class="cursor-pointer text-neutral-600 dark:text-neutral-400">{t('common.details')}</summary><Markdown source={p.descriptionMd} class="mt-2" /></details>
          {/if}
          <FileList files={withoutEmbedded(p.files, p.descriptionMd)} />
        </article>
      {/each}
    </section>

    {#if results.unmatched.length}
      <section>
        <h2 class="section-title">{t('results.unmatched')}</h2>
        <p class="mb-2 text-sm text-neutral-600 dark:text-neutral-400">{t('results.unmatchedHint')}</p>
        <ul class="gap-x-6 text-sm sm:columns-2 lg:columns-3">
          {#each results.unmatched as s, i (i)}
            <li class="py-0.5 break-anywhere">{#if hit(s)}<mark class="rounded-sm bg-amber-200 px-1 font-semibold text-neutral-900">{s}</mark>{:else}{s}{/if}</li>
          {/each}
        </ul>
      </section>
    {/if}
  </div>
{/if}
