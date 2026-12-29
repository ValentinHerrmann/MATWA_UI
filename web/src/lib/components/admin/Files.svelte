<script lang="ts">
  import { tick } from 'svelte';
  import { guessKindByName, type AdminSurveyDto, type FileDto, type FileVisibility, type PublicConfigDto } from '@matwa/shared';
  import { Action } from '$lib/action.svelte';
  import { ask } from '$lib/ask.svelte';
  import { api, ApiError, uploadFile } from '$lib/api';
  import { formatBytes } from '$lib/format';
  import { t, tError } from '$lib/i18n/index.svelte';
  import Icon from '../Icon.svelte';
  import FileViewer from '../FileViewer.svelte';
  import InfoTip from '../InfoTip.svelte';
  import StepIntro from './StepIntro.svelte';

  let { survey, reload, config }: { survey: AdminSurveyDto; reload: () => Promise<void>; config: PublicConfigDto } = $props();
  let visibility = $state<FileVisibility>('both');
  let projectId = $state<number | null>(null);
  let queue = $state<{ name: string; size: number; progress: number; error: string | null; warnings: string[] }[]>([]);
  let input: HTMLInputElement | undefined = $state();

  const used = $derived(survey.counts.fileBytes);

  let dragging = $state(false);
  let openPreview = $state<string | null>(null);
  const onPick = (e: Event) => upload(Array.from((e.target as HTMLInputElement).files ?? []));
  function onDrop(e: DragEvent) {
    e.preventDefault();
    dragging = false;
    upload(Array.from(e.dataTransfer?.files ?? []));
  }
  const projectTitle = $derived(new Map(survey.projects.map((p) => [p.id, p.title])));
  /** Survey-wide files first, then by project order, then by name. */
  const groups = $derived.by(() => {
    const order = [null, ...survey.projects.map((p) => p.id)];
    return order
      .map((pid) => ({ pid, files: survey.files.filter((f) => f.projectId === pid).sort((a, b) => a.filename.localeCompare(b.filename)) }))
      .filter((g) => g.files.length);
  });

  async function upload(files: File[]) {
    if (!files.length) return;
    let total = used;
    const entries = files.map((f) => {
      const warnings: string[] = [];
      if (guessKindByName(f.name) === 'other') warnings.push(t('files.warnType', { name: f.name }));
      if (f.size > config.limits.fileWarnBytes) warnings.push(t('files.warnSize', { size: formatBytes(config.limits.fileWarnBytes) }));
      total += f.size;
      if (total > config.limits.surveyWarnBytes) warnings.push(t('files.warnTotal', { size: formatBytes(config.limits.surveyWarnBytes) }));
      return { file: f, warnings };
    });
    const warned = entries.filter((x) => x.warnings.length);
    const text = warned.map((w) => `${w.file.name}:\n- ${w.warnings.join('\n- ')}`).join('\n\n');
    if (warned.length && !(await ask({ title: t('files.confirmUpload'), text, action: t('files.uploadAnyway') }))) {
      if (input) input.value = '';
      return;
    }
    for (const { file, warnings } of entries) {
      const item = { name: file.name, size: file.size, progress: 0, error: null as string | null, warnings };
      queue.push(item);
      const idx = queue.length - 1;
      if (file.size > config.limits.fileMaxBytes) {
        queue[idx]!.error = t('files.tooLarge', { size: formatBytes(config.limits.fileMaxBytes) });
        continue;
      }
      try {
        await uploadFile(survey.slug, file, { visibility, projectId }, (p) => (queue[idx]!.progress = p));
        queue[idx]!.progress = 1;
      } catch (err) {
        queue[idx]!.error = tError((err as ApiError).code);
      }
    }
    if (input) input.value = '';
    await reload();
    queue = queue.filter((q) => q.error);
  }

  const act = new Action();
  const patch = (f: FileDto, body: Record<string, unknown>) =>
    act.run(async () => { await api.patch(`/api/admin/${survey.slug}/files/${f.uuid}`, body); await reload(); });
  function remove(f: FileDto) {
    void ask({
      title: t('files.confirmDelete', { name: f.filename }),
      text: t('common.cannotUndo'),
      action: t('common.delete'),
      danger: true,
      run: async () => {
        await api.del(`/api/admin/${survey.slug}/files/${f.uuid}`);
        await reload().catch(() => {});
      },
    });
  }
  // Renaming happens in the row: Enter or leaving the field saves, Escape or an empty name does not.
  // The field stays open until the new name is stored, so that a failure does not lose it.
  let renaming = $state<string | null>(null);
  let newName = $state('');
  let renameInput: HTMLInputElement | undefined = $state();
  let saving = $state(false);
  let nameFailed = $state(false);
  let savingDone: Promise<unknown> = Promise.resolve();
  async function rename(f: FileDto) {
    // Leaving another name for this button saves that one first; if that fails, it stays open.
    if (saving) await savingDone;
    if (nameFailed && renameInput) return renameInput.focus();
    nameFailed = false;
    newName = f.filename;
    renaming = f.uuid;
    await tick();
    renameInput?.focus();
    renameInput?.setSelectionRange(0, newName.lastIndexOf('.') > 0 ? newName.lastIndexOf('.') : newName.length);
  }
  function closeName() {
    if (nameFailed) act.error = null;
    nameFailed = false;
    renaming = null;
  }
  async function stopRenaming(f: FileDto) {
    closeName();
    await tick();
    document.getElementById(`rename-${f.uuid}`)?.focus();
  }
  async function saveName(f: FileDto, byKey = false) {
    if (renaming !== f.uuid || saving) return;
    const filename = newName.trim();
    if (filename && filename !== f.filename) {
      saving = true;
      const done = patch(f, { filename });
      savingDone = done;
      nameFailed = !(await done);
      saving = false;
      if (nameFailed) return;
    }
    // Whoever moved on meanwhile keeps the focus where it is.
    const here = document.activeElement === renameInput || document.activeElement === document.body;
    if (byKey && here) await stopRenaming(f);
    else closeName();
  }
</script>

<div class="space-y-4">
  <StepIntro headline={t('admin.tab.files')} text={survey.demo ? t('demo.filesReadonly') : t('files.intro')} />
  {#if !survey.demo}
  <section class="card space-y-4">
    <h3 class="section-title">{t('files.upload')}</h3>
    <div class="grid gap-3 sm:grid-cols-2">
      <div>
        <span class="mb-1 flex items-center gap-1.5"><label class="label !mb-0" for="vis">{t('files.visibility')}</label><InfoTip label={t('help.visibility')} text={t('help.visibilityText')} /></span>
        <select id="vis" class="input" bind:value={visibility}>
          <option value="both">{t('files.vis.both')}</option>
          <option value="survey_page">{t('files.vis.survey_page')}</option>
          <option value="results">{t('files.vis.results')}</option>
        </select>
      </div>
      <div>
        <label class="label" for="proj">{t('files.attachTo')}</label>
        <select id="proj" class="input" bind:value={projectId}>
          <option value={null}>{t('files.wholeSurvey')}</option>
          {#each survey.projects as p (p.id)}<option value={p.id}>{p.title}</option>{/each}
        </select>
      </div>
    </div>
    <div
      role="region"
      aria-label={t('files.upload')}
      class="flex flex-wrap items-center justify-center gap-2 rounded-md border border-dashed px-4 py-6 text-sm text-neutral-600 dark:text-neutral-400 {dragging
        ? 'border-brand-500 bg-brand-50 dark:bg-brand-950/30'
        : 'border-neutral-300 dark:border-neutral-700'}"
      ondragover={(e) => { e.preventDefault(); dragging = true; }}
      ondragleave={() => (dragging = false)}
      ondrop={onDrop}
    >
      <span>{t('files.drop')}</span>
      <button type="button" class="btn-secondary" onclick={() => input?.click()}>{t('files.choose')}</button>
      <input bind:this={input} type="file" multiple class="hidden" onchange={onPick} aria-label={t('files.upload')} />
    </div>
    <p class="hint">{t('files.usage', { used: formatBytes(used), max: formatBytes(config.limits.surveyMaxBytes), n: survey.counts.files, maxN: config.limits.maxFilesPerSurvey })}</p>
    {#each queue as q, i (i)}
      <div class="text-sm">
        <div class="flex justify-between gap-2"><span class="min-w-0 truncate">{q.name}</span><span class="shrink-0">{formatBytes(q.size)}</span></div>
        {#if q.error}<p class="text-red-600 dark:text-red-400">{q.error}</p>{:else}<progress class="w-full" max="1" value={q.progress}></progress>{/if}
      </div>
    {/each}
  </section>
  {/if}

  {#if act.error}<p id="files-error" class="alert-error" role="alert">{act.error}</p>{/if}

  <section class="card">
  {#if survey.files.length === 0}
    <p class="text-neutral-600 dark:text-neutral-400">{t('files.empty')}</p>
  {:else}
    <!-- Phones: each file is a stacked block (name | size, then the two settings and actions full width). -->
    <div class="sheet scroll-x">
      <table class="w-full text-left text-sm max-sm:block">
        <thead class="border-b border-neutral-200 bg-neutral-50 text-xs text-neutral-600 dark:text-neutral-400 max-sm:hidden dark:border-neutral-800 dark:bg-neutral-900/60">
          <tr>
            <th class="px-3 py-2.5 font-medium">{t('files.name')}</th>
            <th class="px-3 py-2.5 text-right font-medium">{t('files.size')}</th>
            <th class="px-3 py-2.5 font-medium">{t('files.attachTo')}</th>
            <th class="px-3 py-2.5 font-medium">{t('files.visibility')}</th>
            <th class="px-3 py-2.5"><span class="sr-only">{t('subs.actions')}</span></th>
          </tr>
        </thead>
        {#each groups as g (g.pid)}
          <tbody class="max-sm:block">
            <tr class="bg-neutral-50/60 max-sm:block dark:bg-neutral-900/40">
              <th colspan="5" class="px-3 pt-3 pb-1 text-xs break-anywhere max-sm:block font-semibold text-neutral-600 dark:text-neutral-300">{g.pid === null ? t('files.wholeSurvey') : projectTitle.get(g.pid)}</th>
            </tr>
            {#each g.files as f (f.uuid)}
              <tr class="border-b border-neutral-100 max-sm:grid max-sm:grid-cols-[minmax(0,1fr)_auto] max-sm:gap-x-2 max-sm:gap-y-1.5 max-sm:px-3 max-sm:py-2.5 dark:border-neutral-800">
                <td class="max-w-xs px-3 py-1.5 max-sm:max-w-none max-sm:min-w-0 max-sm:p-0">
                  <!-- The field lies exactly over the name, so that nothing around it moves. -->
                  <div class="relative min-w-48">
                  <button
                    class="flex min-h-[44px] max-w-full items-center gap-1 text-left {renaming === f.uuid ? 'invisible' : ''} text-brand-800 hover:underline dark:text-brand-200"
                    aria-expanded={openPreview === f.uuid}
                    aria-label={t('files.togglePreview', { name: f.filename })}
                    onclick={() => (openPreview = openPreview === f.uuid ? null : f.uuid)}
                  >
                    <Icon name="down" class="h-4 w-4 {openPreview === f.uuid ? '' : '-rotate-90'}" /><span class="truncate">{f.filename}</span>
                  </button>
                  {#if renaming === f.uuid}
                    <input
                      class="input absolute inset-0 h-full"
                      bind:this={renameInput}
                      bind:value={newName}
                      maxlength="200"
                      aria-label={t('files.rename')}
                      readonly={saving}
                      aria-invalid={nameFailed}
                      aria-describedby={nameFailed ? 'files-error' : undefined}
                      onblur={(e) => {
                        // Only the window lost the focus: the person is still typing here.
                        if (document.activeElement !== e.currentTarget) void saveName(f);
                      }}
                      onkeydown={(e) => {
                        // While an input method is composing, these keys belong to it.
                        if (e.isComposing || (e.key !== 'Enter' && e.key !== 'Escape')) return;
                        e.preventDefault(); // the focus goes to "Rename": the same key must not press it
                        if (e.key === 'Enter') void saveName(f, true);
                        else if (!saving) void stopRenaming(f);
                      }}
                    />
                  {/if}
                  </div>
                </td>
                <td class="px-3 py-1.5 text-right whitespace-nowrap text-neutral-600 dark:text-neutral-400 tabular-nums max-sm:p-0">{formatBytes(f.size)}</td>
                <td class="px-3 py-1.5 max-sm:col-span-2 max-sm:p-0">
                  <select class="input w-auto max-w-56 max-sm:w-full max-sm:max-w-none" disabled={survey.demo} value={f.projectId ?? ''} onchange={(e) => { const v = (e.target as HTMLSelectElement).value; patch(f, { projectId: v ? Number(v) : null }); }} aria-label={t('files.attachTo')}>
                    <option value="">{t('files.wholeSurvey')}</option>
                    {#each survey.projects as p (p.id)}<option value={p.id}>{p.title}</option>{/each}
                  </select>
                </td>
                <td class="px-3 py-1.5 max-sm:col-span-2 max-sm:p-0">
                  <select class="input w-auto max-sm:w-full" disabled={survey.demo} value={f.visibility} onchange={(e) => patch(f, { visibility: (e.target as HTMLSelectElement).value })} aria-label={t('files.visibility')}>
                    <option value="both">{t('files.vis.both')}</option>
                    <option value="survey_page">{t('files.vis.survey_page')}</option>
                    <option value="results">{t('files.vis.results')}</option>
                  </select>
                </td>
                <td class="px-3 py-1.5 max-sm:col-span-2 max-sm:p-0 {survey.demo ? 'max-sm:hidden' : ''}">
                  <div class="flex justify-end gap-1 max-sm:justify-start" class:hidden={survey.demo}>
                    <button class="btn-ghost btn-sm" id="rename-{f.uuid}" onclick={() => rename(f)}>{t('files.renameShort')}</button>
                    <button class="btn-ghost btn-sm text-red-600 dark:text-red-400" onclick={() => remove(f)}>{t('common.delete')}</button>
                  </div>
                </td>
              </tr>
              {#if openPreview === f.uuid}
                <tr class="border-b border-neutral-100 max-sm:block dark:border-neutral-800"><td colspan="5" class="px-3 py-3 max-sm:block"><FileViewer file={f} /></td></tr>
              {/if}
            {/each}
          </tbody>
        {/each}
      </table>
    </div>
  {/if}
    {#if survey.demo}<p class="hint mt-3">{t('files.usage', { used: formatBytes(used), max: formatBytes(config.limits.surveyMaxBytes), n: survey.counts.files, maxN: config.limits.maxFilesPerSurvey })}</p>{/if}
  </section>
</div>
