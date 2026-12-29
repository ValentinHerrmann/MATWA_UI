<script lang="ts">
  import { onDestroy, onMount, tick, type Snippet } from 'svelte';
  import { goto } from '$app/navigation';
  import type { AdminSurveyDto, CreatedSurveyDto, PublicConfigDto } from '@matwa/shared';
  import { Check } from '$lib/check.svelte';
  import { api, ApiError, uploadImage } from '$lib/api';
  import { includedOptions, uploadPlanFiles, type ImportFile, type ImportPlan } from '$lib/importer';
  import ImportDialog from '$components/ImportDialog.svelte';
  import { downloadText, formatBytes, formatDate } from '$lib/format';
  import { adminLink as buildAdminLink } from '$lib/links';
  import { i18n, t, tCount, tError } from '$lib/i18n/index.svelte';
  import { applyManifestSurvey, newSurveyForm, surveyPayload } from '$lib/surveyForm';
  import { changed, hasNote, Problems, rulesProblem, titleProblem, validPlaces, type Problem } from '$lib/problems.svelte';
  import { ask } from '$lib/ask.svelte';
  import { openDraft, type DraftSlot } from '$lib/surveyDraft';
  import { ignoreDoubleClick, Wizard } from '$lib/wizard.svelte';
  import CopyField from '$components/CopyField.svelte';
  import FieldError from '$components/FieldError.svelte';
  import Icon from '$components/Icon.svelte';
  import InfoTip from '$components/InfoTip.svelte';
  import Fold from '$components/Fold.svelte';
  import StepPanel from '$components/StepPanel.svelte';
  import Stepper from '$components/Stepper.svelte';
  import SurveyAccess from '$components/SurveyAccess.svelte';
  import SurveyBasics from '$components/SurveyBasics.svelte';
  import SurveyExtras from '$components/SurveyExtras.svelte';
  import SurveyRules from '$components/SurveyRules.svelte';
  import MarkdownTextarea from '$components/MarkdownTextarea.svelte';
  import { blobUrls, removeImages, replaceUrls } from '$lib/markdownImages';
  import { fileHash } from '$lib/imageCompress';

  let config = $state<PublicConfigDto | null>(null);
  let creationKey = $state('');
  // What was typed last time comes back after a reload or a visit to another page.
  let draft = $state.raw<DraftSlot | null>(null);
  let restored = $state(false);
  let filesMissing = $state(false);
  let f = $state(newSurveyForm());
  type Row = { key: number; title: string; descriptionMd: string; capacity: number; files?: ImportFile[]; open?: boolean };
  // Stable row keys: removing a row must not shift another row's text field (and its running image uploads).
  let nextKey = 0;
  const emptyRow = (): Row => ({ key: nextKey++, title: '', descriptionMd: '', capacity: 1 });
  function removeRow(i: number) {
    const [row] = projects.splice(i, 1);
    if (row) delete imageBusy[`p${row.key}`];
  }
  /** Three empty rows to start with: the options are the heart of the survey and should be obvious. */
  let projects = $state<Row[]>([emptyRow(), emptyRow(), emptyRow()]);
  let attachInput: HTMLInputElement | undefined = $state();
  let attachRow = $state(0);
  let attachWarning = $state<string | null>(null);

  function pickAttachments(i: number) {
    attachRow = i;
    attachInput?.click();
  }
  /** Files picked for an option are kept in the browser and uploaded right after the survey has been created. */
  async function onAttach(e: Event) {
    const input = e.target as HTMLInputElement;
    const row = projects[attachRow];
    attachWarning = null;
    if (!row) return;
    const tooLarge: string[] = [];
    for (const file of Array.from(input.files ?? [])) {
      if (config && file.size > config.limits.fileMaxBytes) {
        tooLarge.push(file.name);
        continue;
      }
      const data = new Uint8Array(await file.arrayBuffer());
      row.files = [...(row.files ?? []), { path: file.name, name: file.name, data, include: true }];
    }
    if (tooLarge.length && config) attachWarning = `${tooLarge.join(', ')}: ${t('files.tooLarge', { size: formatBytes(config.limits.fileMaxBytes) })}`;
    input.value = '';
  }
  // Attachments from an import; uploaded right after the survey has been created.
  let surveyFiles = $state<ImportFile[]>([]);
  let importOpen = $state(false);
  let uploadStatus = $state<string | null>(null);
  let uploadFailed = $state<{ name: string; code: string }[]>([]);
  // Images pasted into descriptions before the survey exists: shown via blob: URLs, uploaded after creating.
  const heldImages = new Map<string, File>();
  let imagesFailed = $state<{ name: string; code: string }[]>([]);
  const holdImage = (file: File) => {
    const url = URL.createObjectURL(file);
    heldImages.set(url, file);
    return Promise.resolve(url);
  };
  let busy = $state(false);
  let error = $state<string | null>(null);
  let fieldErrors = $state<string[]>([]);
  let turnstileEl: HTMLDivElement | undefined = $state();
  let turnstileToken = $state('');
  let turnstileId: string | undefined;
  let created = $state<CreatedSurveyDto | null>(null);
  let saved = $state(false);
  const savedCheck = new Check(() => (saved ? null : t('create.saveFirst')));

  let left = false;
  onDestroy(() => {
    left = true;
    draft?.close();
  });
  onMount(async () => {
    const slot = await openDraft();
    if (left) return slot.close();
    const d = slot.load();
    if (d) {
      f = d.form;
      if (d.options.length) projects = d.options.map((o) => ({ ...emptyRow(), ...o }));
      filesMissing = d.filesMissing;
      restored = true;
    }
    draft = slot;
  });
  onMount(async () => {
    config = await api.get<PublicConfigDto>('/api/config');
  });

  $effect(() => {
    if (!created) draft?.save({ form: f, options: projects, filesMissing: filesMissing || surveyFiles.length > 0 || projects.some((p) => !!p.files?.length) });
  });
  async function discardDraft() {
    const title = f.title.trim();
    if (!(await ask({ title: title ? t('draft.confirmTitle', { title }) : t('draft.confirmUntitled'), text: t('common.cannotUndo'), action: t('draft.discard'), danger: true }))) return;
    clearError();
    f = newSurveyForm();
    projects = [emptyRow(), emptyRow(), emptyRow()];
    surveyFiles = [];
    imageBusy = {};
    releaseHeldImages();
    restored = filesMissing = false;
    wizard.restart();
    await tick();
    document.getElementById('sf-title')?.focus();
  }

  // ------------------------------------------------------------------ steps
  const [NAME, OPTIONS, RULES, CHECK] = [0, 1, 2, 3];
  const wizard = new Wizard(4);
  const step = $derived(wizard.step);
  const steps = $derived(
    [t('create.stepName'), t('create.stepOptions'), t('create.stepRules'), t('create.stepCheck')].map((label, i) => ({
      label,
      done: i < wizard.reached && i !== step,
      disabled: i > wizard.reached,
    })),
  );
  let moreOpen = $state(false);

  /** What is wrong in a step, and which fields; null if one can go on. */
  function problem(s: number): Problem | null {
    if (s === NAME) return titleProblem(f);
    if (s === OPTIONS) {
      const bad = named.filter((p) => !validPlaces(p.capacity));
      if (bad.length) return { text: t('create.badPlaces'), fields: bad.map((p) => `projects.${p.key}.capacity`) };
    }
    if (s === RULES) return rulesProblem(f);
    return null;
  }
  const problems = new Problems(() => problem(step));
  async function showProblem(p: Problem) {
    problems.current = p;
    if (!hasNote(p.fields[0]!)) error = p.text;
    if (p.fields.some((x) => !x.startsWith('projects') && !['title', 'minRank', 'maxRank', 'closesAt'].includes(x))) moreOpen = true;
    await tick();
    document.querySelector<HTMLElement>('section:not([hidden]) [aria-invalid="true"]')?.focus();
  }
  const clearError = () => {
    error = null;
    fieldErrors = [];
    problems.clear();
  };
  /** Leads to the first step before `to` that is not fine; true if there is none. */
  function fine(from: number, to: number): boolean {
    clearError();
    for (let s = from; s < to; s++) {
      const p = problem(s);
      if (!p) continue;
      if (s !== step) wizard.go(s, { returning: to === CHECK });
      void showProblem(p);
      return false;
    }
    return true;
  }
  /** Going back is always possible; going on only past steps that are fine. */
  function goTo(to: number, opts: { returning?: boolean } = {}) {
    if (fine(step, to)) wizard.go(to, opts);
  }
  /** The step a field of the server's answer belongs to. */
  const stepOf = (path: string) => (/^(title|descriptionMd)/.test(path) ? NAME : path.startsWith('projects') ? OPTIONS : RULES);

  // The security check has to be visible when it is set up.
  $effect(() => {
    if (step === CHECK && config?.turnstileSiteKey && turnstileEl && turnstileId === undefined) loadTurnstile(config.turnstileSiteKey);
  });

  const ranksText = $derived(f.minRank === f.maxRank ? t('create.sumRanksExact', { n: f.minRank }) : t('create.sumRanks', { min: f.minRank, max: f.maxRank }));
  const named = $derived(projects.filter((p) => p.title.trim()));
  const dateText = $derived.by(() => {
    try {
      const at = surveyPayload(f).closesAt;
      return at ? formatDate(at, i18n.locale, f.timezone) : t('overview.noDeadline');
    } catch {
      return '–';
    }
  });

  function loadTurnstile(sitekey: string) {
    const render = () => {
      if (!turnstileEl || !window.turnstile || turnstileId !== undefined) return;
      turnstileId = window.turnstile.render(turnstileEl, {
        sitekey,
        action: 'create',
        callback: (tok: string) => (turnstileToken = tok),
        'expired-callback': () => (turnstileToken = ''),
      });
    };
    if (window.turnstile) return render();
    const s = document.createElement('script');
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    s.async = true;
    s.onload = render;
    document.head.appendChild(s);
  }

  const projectCount = $derived(projects.filter((p) => p.title.trim()).length);
  const pendingFiles = $derived(projects.filter((p) => p.title.trim()).reduce((n, p) => n + (p.files?.length ?? 0), 0) + surveyFiles.length);

  const pendingBytes = $derived(
    projects.filter((p) => p.title.trim()).reduce((n, p) => n + (p.files ?? []).reduce((m, x) => m + x.data.byteLength, 0), 0) +
      surveyFiles.reduce((n, x) => n + x.data.byteLength, 0),
  );

  function applyImport(plan: ImportPlan, opts: { append: boolean }) {
    // Each file keeps the visibility of its own import, also when several imports are appended.
    const withVisibility = (x: ImportFile): ImportFile => ({ ...x, visibility: x.visibility ?? plan.visibility });
    const rows: Row[] = includedOptions(plan).map((o) => ({
      key: nextKey++,
      title: o.title.trim(),
      descriptionMd: o.descriptionMd,
      capacity: Number(o.capacity) || 1,
      files: o.files.filter((x) => x.include).map(withVisibility),
    }));
    const filled = projects.filter((p) => p.title.trim() || p.descriptionMd.trim());
    const imported = plan.surveyFiles.filter((x) => x.include).map(withVisibility);
    if (opts.append) {
      projects = [...filled, ...rows];
      surveyFiles = [...surveyFiles, ...imported];
    } else {
      projects = rows;
      surveyFiles = imported;
    }
    // Rows that were replaced no longer upload anything.
    const keep = new Set(['survey', ...projects.map((p) => `p${p.key}`)]);
    for (const k of Object.keys(imageBusy)) if (!keep.has(k)) delete imageBusy[k];
    f = applyManifestSurvey(f, plan.survey);
    if (!f.title.trim() && plan.surveyTitle) f.title = plan.surveyTitle.slice(0, 200);
    importOpen = false;
  }

  /** Uploads the imported attachments; creating the survey already started an admin session. */
  async function uploadPending(c: { slug: string }, submitted: Row[]) {
    uploadFailed = [];
    try {
      const s = await api.get<AdminSurveyDto>(`/api/admin/${c.slug}`);
      const plan: ImportPlan = {
        source: 'manifest',
        visibility: 'both',
        options: submitted.map((p) => ({ ...p, include: true, files: p.files ?? [] })),
        surveyFiles,
        warnings: [],
      };
      uploadFailed = await uploadPlanFiles(c.slug, plan, s.projects.map((p) => p.id), (done, total) => {
        uploadStatus = done < total ? t('import.uploading', { done, total }) : t('import.uploadDone', { n: total });
      });
      if (uploadFailed.length) uploadStatus = null;
    } catch (err) {
      uploadStatus = null;
      uploadFailed = [{ name: '—', code: (err as ApiError).code ?? 'INTERNAL' }];
    }
  }

  /**
   * Uploads the held images that are still referenced and points the descriptions at the uploaded files.
   * Identical images (same bytes) are uploaded once; an image used by a single project only follows that
   * project's visibility.
   */
  async function uploadHeldImages(c: { slug: string }, submitted: Row[]) {
    imagesFailed = [];
    const surveyUrls = new Set(blobUrls(f.descriptionMd));
    const projectUrls = submitted.map((p) => new Set(blobUrls(p.descriptionMd)));
    const urls = [...heldImages.keys()].filter((u) => surveyUrls.has(u) || projectUrls.some((x) => x.has(u)));
    if (!urls.length) return;
    const map = new Map<string, string>();
    try {
      const s = await api.get<AdminSurveyDto>(`/api/admin/${c.slug}`);
      const byHash = new Map<string, string>();
      for (const [n, url] of urls.entries()) {
        uploadStatus = t('markdown.uploadingHeld', { done: n, total: urls.length });
        const file = heldImages.get(url)!;
        const users = projectUrls.flatMap((x, i) => (x.has(url) ? [i] : []));
        const projectId = !surveyUrls.has(url) && users.length === 1 ? (s.projects[users[0]!]?.id ?? null) : null;
        const hash = `${projectId}:${(await fileHash(file).catch(() => null)) ?? url}`;
        try {
          const known = byHash.get(hash);
          const uploaded = known ?? (await uploadImage(c.slug, file, projectId));
          byHash.set(hash, uploaded);
          map.set(url, uploaded);
        } catch (err) {
          imagesFailed.push({ name: file.name, code: (err as ApiError).code ?? 'INTERNAL' });
        }
      }
      uploadStatus = null;
      // The survey was created without the held images; put back the ones that uploaded (failed ones stay out).
      const survey = withUploaded(f.descriptionMd, map);
      if (survey !== withoutHeld(f.descriptionMd)) await api.patch(`/api/admin/${c.slug}`, { rev: s.rev, descriptionMd: survey });
      for (const [i, p] of submitted.entries()) {
        const md = withUploaded(p.descriptionMd, map);
        const id = s.projects[i]?.id;
        if (md !== withoutHeld(p.descriptionMd) && id !== undefined) await api.patch(`/api/admin/${c.slug}/projects/${id}`, { descriptionMd: md });
      }
    } catch (err) {
      uploadStatus = null;
      imagesFailed.push({ name: '—', code: (err as ApiError).code ?? 'INTERNAL' });
    } finally {
      releaseHeldImages();
    }
  }

  /** The text without the locally held images: what is stored when the survey is created. */
  const withoutHeld = (md: string) => removeImages(md, blobUrls(md));
  /** The text with the uploaded images linked; images that could not be uploaded are left out. */
  const withUploaded = (md: string, uploaded: Map<string, string>) => withoutHeld(replaceUrls(md, uploaded));

  function releaseHeldImages() {
    for (const url of heldImages.keys()) URL.revokeObjectURL(url);
    heldImages.clear();
  }
  onDestroy(releaseHeldImages);

  // Leaving while the images and attachments are still uploading would lose them.
  const finishing = $derived(created !== null && busy);
  $effect(() => {
    if (!finishing) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  });

  // Images still being shrunk into the descriptions; creating now would miss them.
  let imageBusy = $state<Record<string, boolean>>({});
  const imagesBusy = $derived(Object.values(imageBusy).some(Boolean));

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    if (step !== CHECK) return goTo(wizard.returning ? CHECK : step + 1);
    if (imagesBusy) return;
    // The browser's own Back and Forward change steps without checking them.
    if (!fine(NAME, CHECK)) return;
    if (config?.turnstileSiteKey && !turnstileToken) {
      error = t('create.turnstileMissing');
      return;
    }
    const payload = surveyPayload(f);
    busy = true;
    const submitted = projects.filter((p) => p.title.trim());
    try {
      created = await api.post('/api/surveys', {
        creationKey,
        turnstileToken,
        ...payload,
        // Images pasted before the survey existed are added once they are uploaded (see uploadHeldImages).
        descriptionMd: withoutHeld(payload.descriptionMd),
        projects: submitted.map((p) => ({ title: p.title, descriptionMd: withoutHeld(p.descriptionMd), capacity: p.capacity })),
      });
      draft?.clear();
      await tick();
      window.scrollTo({ top: 0 });
      if (heldImages.size) await uploadHeldImages(created!, submitted);
      if (pendingFiles) await uploadPending(created!, submitted);
    } catch (err) {
      const ae = err as ApiError;
      error = tError(ae.code);
      if (ae.code === 'VALIDATION' && Array.isArray(ae.details)) {
        fieldErrors = (ae.details as { path: (string | number)[] }[]).map((d) =>
          // The server counts the options sent; here a row is known by its key.
          d.path.map((x, i) => (i === 1 && d.path[0] === 'projects' ? (submitted[Number(x)]?.key ?? x) : x)).join('.'),
        );
      }
      if (turnstileId && window.turnstile) {
        window.turnstile.reset(turnstileId);
        turnstileToken = '';
      }
    } finally {
      busy = false;
    }
  }

  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const adminLink = $derived(created ? buildAdminLink(origin, created.slug, created.adminToken) : '');
  const adminLinkWithPin = $derived(created ? buildAdminLink(origin, created.slug, created.adminToken, created.pin) : '');
  const studentLink = $derived(created ? `${origin}/s/${created.slug}#k=${created.studentLinkKey}` : '');
  const resultsLink = $derived(created ? `${origin}/r/${created.slug}#k=${created.resultsLinkKey}` : '');

  function downloadCredentials() {
    if (!created) return;
    downloadText(
      `survey-${created.slug}.txt`,
      [
        `${t('create.doneTitle')} – ${f.title}`,
        '',
        `${t('create.adminLink')}: ${adminLink}`,
        `${t('create.pin')}: ${created.pin}`,
        `${t('create.adminLinkWithPin')}: ${adminLinkWithPin}`,
        '',
        `${t('create.studentLink')}: ${studentLink}`,
        `${t('field.accessCode')}: ${f.accessCode}`,
        '',
        `${t('create.resultsLink')}: ${resultsLink}`,
        f.resultsMode === 'code' ? `${t('field.resultsCode')}: ${f.resultsCode}` : '',
      ].join('\n'),
    );
    saved = true;
    savedCheck.clear();
  }
  const has = (f: string) => problems.has(f) || fieldErrors.some((p) => p === f || p.startsWith(f + '.'));
</script>

<svelte:head><title>{t('create.title')} · {t('app.name')}</title></svelte:head>

{#if created}
  <div class="mx-auto max-w-2xl space-y-4">
    <section class="card space-y-5">
      <div>
        <h1 class="page-title">{t('create.doneTitle')}</h1>
        <h2 class="mt-3 flex items-center gap-2 font-semibold text-neutral-900 dark:text-white">{t('create.doneNext')} <InfoTip label={t('help.adminLink')} text={t('help.adminLinkText')} /></h2>
        <p class="mt-1">{t('create.saveWarning')}</p>
      </div>
      {#if uploadStatus}<p class="text-sm" role="status">{uploadStatus}</p>{/if}
      {#if imagesFailed.length}
        <div class="alert-error" role="alert">
          <p>{t('markdown.pendingImagesFailed', { n: imagesFailed.length })}</p>
          <ul class="mt-1 list-disc pl-5 text-sm">{#each imagesFailed as x, i (i)}<li>{x.name}: {tError(x.code)}</li>{/each}</ul>
        </div>
      {/if}
      {#if uploadFailed.length}
        <div class="alert-error" role="alert">
          <p>{t('import.uploadFailed', { n: uploadFailed.length })}</p>
          <ul class="mt-1 list-disc pl-5 text-sm">{#each uploadFailed as x, i (i)}<li>{x.name}: {tError(x.code)}</li>{/each}</ul>
        </div>
      {/if}
      <button class="{saved ? 'btn-secondary' : 'btn-primary'} btn-lg max-sm:w-full" onclick={downloadCredentials}>{t('create.downloadTxt')}</button>
      <CopyField label={t('create.adminLinkWithPin')} value={adminLinkWithPin} secret hint={t('create.adminLinkWithPinHint')} />
      <Fold title={t('create.separately')}>
        <div class="space-y-4">
          <CopyField label={t('create.adminLink')} value={adminLink} secret hint={t('create.adminLinkHint')} />
          <CopyField label={t('create.pin')} value={created.pin} secret />
        </div>
      </Fold>
      <div class="flex flex-wrap items-center justify-between gap-x-6 gap-y-4 border-t border-neutral-200 pt-5 dark:border-neutral-800">
        <div>
          <label class="check">
            <input id="saved" type="checkbox" bind:checked={saved} onchange={savedCheck.clear} class="h-4 w-4" aria-invalid={!!savedCheck.error} aria-describedby="saved-error" />
            {t('create.confirmSaved')}
          </label>
          <FieldError text={savedCheck.error} id="saved" />
        </div>
        <button class="{saved ? 'btn-primary' : 'btn-secondary'} btn-lg max-sm:w-full" disabled={finishing} onclick={() => savedCheck.passes('saved') && goto(`/a/${created!.slug}`)}>{t('create.toDashboard')}</button>
      </div>
    </section>
    <Fold card title={t('create.classLinks')} value={t('create.forStudentsHint')}>
      <div class="grid gap-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <CopyField label={t('create.studentLink')} value={studentLink} />
        <CopyField label={t('field.accessCode')} value={f.accessCode} />
        <CopyField label={t('create.resultsLink')} value={resultsLink} />
        {#if f.resultsMode === 'code'}<CopyField label={t('field.resultsCode')} value={f.resultsCode} />{/if}
      </div>
    </Fold>
  </div>
{:else if draft}
  <form class="mx-auto max-w-2xl space-y-5" onsubmit={submit} onfocusout={problems.blur} oninput={clearError} novalidate>
    <Stepper {steps} current={step} label={t('create.steps')} onselect={(i) => goTo(i)} />

    {#if restored}
      <div class="alert-info flex flex-wrap items-center justify-between gap-x-6 gap-y-1" data-testid="draft">
        <p class="min-w-0 flex-1 basis-60">{t('draft.restored')}{#if filesMissing}{' '}{t('draft.files')}{/if}</p>
        <button type="button" class="link py-3" onclick={discardDraft}>{t('draft.discard')}</button>
      </div>
    {/if}

    <div class="card">
      <StepPanel active={step === NAME} title={t('create.qName')}>
        <SurveyBasics bind:f mode="create" invalid={has} note={problems.note} upload={holdImage} bind:busy={imageBusy.survey} />
        {#if config?.creationKeyRequired}<p class="hint">{t('create.needKey')}</p>{/if}
      </StepPanel>

      <StepPanel active={step === OPTIONS} title={t('create.qOptions')}>
        <!-- One line per option; description and files are behind "Details". -->
        <div>
          <div class="mb-1 flex gap-2 text-sm font-medium text-neutral-700 dark:text-neutral-300">
            <span class="flex-1">{t('field.title')}</span>
            <span class="flex w-20 items-center gap-1.5">{t('field.capacity')} <InfoTip label={t('help.capacity')} text={t('help.capacityText')} /></span>
            <span class="w-20 max-sm:hidden"></span>
            <span class="w-[44px]"></span>
          </div>
          <ol class="space-y-2">
            {#each projects as p, i (p.key)}
              <li>
                <div class="flex flex-wrap items-center gap-2">
                  <input
                    class="input min-w-0 flex-1"
                    placeholder={t('create.optionPlaceholder', { n: i + 1 })}
                    bind:value={p.title}
                    maxlength="200"
                    aria-label={t('field.projectTitle')}
                    aria-invalid={has(`projects.${p.key}.title`)}
                  />
                  <input type="number" class="input !w-20" min="1" max="1000" bind:value={p.capacity} aria-label={t('field.capacity')} data-field={`projects.${p.key}.capacity`} aria-invalid={has(`projects.${p.key}.capacity`)} aria-describedby="places-{p.key}-error" />
                  <button
                    type="button"
                    class="link w-20 text-center no-underline max-sm:order-last max-sm:w-full max-sm:text-left"
                    aria-expanded={!!p.open}
                    aria-label={t('create.rowDetails', { n: i + 1 })}
                    onclick={() => (p.open = !p.open)}>{p.open ? t('common.less') : t('common.details')}{#if !p.open && p.files?.length}&nbsp;({p.files.length}){/if}</button
                  >
                  <button type="button" class="btn-icon" onclick={(e) => { removeRow(i); changed(e); }} aria-label={t('create.removeOption', { n: i + 1 })} data-tip={t('create.removeOption', { n: i + 1 })}><Icon name="close" /></button>
                </div>
                <FieldError text={problems.note(`projects.${p.key}.capacity`)} id="places-{p.key}" />
                <!-- Stays mounted, so images still being added to the text are not lost. -->
                <div class="mt-2 mb-4 space-y-4 rounded-lg bg-brand-50 p-3 dark:bg-neutral-800" hidden={!p.open}>
                  <div>
                    <span class="mb-1 flex items-center gap-1.5"><span class="label !mb-0">{t('field.projectDescription')}</span><InfoTip label={t('help.markdown')} text={t('help.markdownText')} example={t('help.markdownExample')} after={t('help.markdownAfter')} /></span>
                    <MarkdownTextarea class="input w-full font-mono" rows={3} ariaLabel={t('field.projectDescription')} bind:value={p.descriptionMd} upload={holdImage} bind:busy={imageBusy[`p${p.key}`]} />
                  </div>
                  {#if p.files?.length}
                    <ul class="space-y-0.5 text-sm">
                      {#each p.files as file, k (k)}
                        <li class="flex items-center gap-2">
                          <span class="min-w-0 truncate">{file.name}</span>
                          <span class="shrink-0 text-neutral-600 dark:text-neutral-400">{formatBytes(file.data.byteLength)}</span>
                          <button type="button" class="link py-3 !text-red-700 dark:!text-red-400" onclick={() => (p.files = p.files!.filter((_, x) => x !== k))}>{t('common.remove')}</button>
                        </li>
                      {/each}
                    </ul>
                  {/if}
                  <button type="button" class="link" onclick={() => pickAttachments(i)}>+ {t('options.addAttachment')}</button>
                </div>
              </li>
            {/each}
          </ol>
        </div>
        <input bind:this={attachInput} type="file" multiple class="hidden" onchange={onAttach} aria-label={t('options.addAttachment')} />
        {#if attachWarning}<p class="alert-warn">{attachWarning}</p>{/if}
        <div class="flex flex-wrap items-center gap-x-5 gap-y-2">
          <button type="button" class="btn-tonal" onclick={() => projects.push(emptyRow())}>+ {t('create.addProject')}</button>
          {#if config}<button type="button" class="link" onclick={() => (importOpen = true)}>{t('import.button')}</button>{/if}
        </div>
        {#if pendingFiles}<p class="hint">{t('import.pendingFiles', { n: pendingFiles })}</p>{/if}
      </StepPanel>

      <StepPanel active={step === RULES} title={t('create.qRules')}>
        <SurveyRules bind:f mode="create" invalid={has} note={problems.note} />
        <Fold title={t('create.more')} value={t('create.moreHint')} bind:open={moreOpen}>
          <div class="space-y-5">
            <SurveyAccess bind:f mode="create" invalid={has} note={problems.note} />
            <SurveyExtras bind:f invalid={has} note={problems.note} />
          </div>
        </Fold>
      </StepPanel>

      <StepPanel active={step === CHECK} title={t('create.qCheck')}>
        <dl class="rows border-y border-neutral-200 dark:border-neutral-800">
          {@render summary(t('field.title'), NAME, f.title)}
          {#snippet optionList()}
            {#if named.length}
              {tCount('options', named.length)}, {tCount('places', named.reduce((n, p) => n + (Number(p.capacity) || 0), 0))}
              <span class="block text-sm text-neutral-600 dark:text-neutral-400">{named.slice(0, 5).map((p) => p.title).join(' · ')}{named.length > 5 ? ' …' : ''}</span>
            {:else}{t('create.sumNoOptions')}{/if}
          {/snippet}
          {@render summary(t('create.projects'), OPTIONS, optionList)}
          {@render summary(t('create.sumRanksLabel'), RULES, ranksText)}
          {@render summary(t('student.deadline'), RULES, dateText)}
          {@render summary(t('create.sumResults'), RULES, t(`resultsMode.${f.resultsMode}`))}
        </dl>
        {#if config?.creationKeyRequired}
          <div>
            <label class="label" for="ck">{t('field.creationKey')}</label>
            <input id="ck" type="password" class="input max-w-sm" bind:value={creationKey} autocomplete="off" />
            <p class="hint">{t('field.creationKeyHint')}</p>
          </div>
        {/if}
        {#if config?.turnstileSiteKey}<div bind:this={turnstileEl}></div>{/if}
        <p class="hint"><a class="hit underline underline-offset-2" href="/datenschutz" target="_blank" rel="noopener">{t('legal.createHint')}</a></p>
      </StepPanel>

      {#if error}
        <p class="alert-error mt-5" role="alert">
          {error}{#if step === CHECK && fieldErrors.length} <button type="button" class="hit ml-1 font-medium underline" onclick={() => { const fields = fieldErrors; const text = error!; clearError(); wizard.go(stepOf(fields[0]!), { returning: true }); void showProblem({ text, fields }); }}>{t('common.change')}</button>{/if}
        </p>
      {/if}
      <div class="mt-7 flex items-center justify-between gap-3">
        {#if step > 0}<button type="button" class="btn-ghost -ml-3 !px-3" onclick={() => goTo(step - 1)}><Icon name="back" class="h-4 w-4" /> {t('common.back')}</button>
        {:else if config?.demo}<a class="link" href="/demo">{t('home.demo')}</a>{:else}<span></span>{/if}
        {#if step === CHECK}
          <button class="btn-primary btn-lg" onclick={ignoreDoubleClick} disabled={busy || imagesBusy}>{busy ? t('common.saving') : t('create.submit')}</button>
        {:else}
          <button class="btn-primary btn-lg" onclick={ignoreDoubleClick}>{t('common.next')}</button>
        {/if}
      </div>
    </div>
  </form>
{/if}

{#snippet summary(label: string, to: number, value: string | Snippet)}
  <div class="flex items-start justify-between gap-4 py-3">
    <div class="min-w-0">
      <dt class="text-sm text-neutral-600 dark:text-neutral-400">{label}</dt>
      <dd class="font-medium break-anywhere text-neutral-900 dark:text-white">{#if typeof value === 'string'}{value}{:else}{@render value()}{/if}</dd>
    </div>
    <button type="button" class="link shrink-0" aria-label={`${t('common.change')}: ${label}`} onclick={() => goTo(to, { returning: true })}>{t('common.change')}</button>
  </div>
{/snippet}

{#if config}
  <ImportDialog
    bind:open={importOpen}
    limits={config.limits}
    existing={{ projects: projectCount, files: pendingFiles, bytes: pendingBytes }}
    replaceable
    onapply={applyImport}
  />
{/if}
