<script lang="ts">
  import type { AdminSurveyDto, AllocationDto } from '@matwa/shared';
  import { t, type MessageKey } from '$lib/i18n/index.svelte';
  import { STEPS, type Section, type Step } from './sections';

  let {
    survey,
    allocations,
    current,
    due,
    goto,
  }: { survey: AdminSurveyDto; allocations: AllocationDto[]; current: Section; due: Step; goto: (s: Section) => void } = $props();

  const options = $derived(survey.projects.filter((p) => !p.withdrawn).length);
  const answers = $derived(survey.counts.submissions);
  const fresh = $derived(allocations.filter((a) => !a.stale).length);

  const info = $derived.by((): Record<Step, { done: boolean; status: string; warn?: boolean }> => {
    const s = survey.effectiveState;
    const collectStatus: Record<typeof s, MessageKey> = {
      draft: 'steps.collect.notStarted',
      open: 'steps.collect.running',
      deadline_passed: 'steps.collect.deadline',
      closed: 'steps.collect.closed',
      published: 'steps.collect.closed',
    };
    return {
      options: { done: options > 0, status: options ? t('steps.options.count', { n: options }) : t('steps.none') },
      collect: { done: (s === 'closed' || s === 'published') && answers > 0, status: t(collectStatus[s], { n: answers }) },
      allocate: {
        done: fresh > 0,
        status: allocations.length ? (fresh ? t('steps.allocate.count', { n: allocations.length }) : t('steps.allocate.outdated')) : t('steps.allocate.none'),
        warn: allocations.length > 0 && !fresh,
      },
      publish: {
        done: survey.status === 'published' && !survey.publishedStale,
        status: survey.status === 'published' ? (survey.publishedStale ? t('steps.publish.stale') : t('steps.publish.done')) : t('steps.publish.notYet'),
        warn: survey.publishedStale,
      },
    };
  });
</script>

<!-- Tabs on the lower edge of the tinted band: the current step opens into the page below. Phones: two by two. -->
<nav aria-label={t('admin.sections')} class="no-print">
  <ol class="grid grid-cols-2 gap-1 sm:-mb-px sm:grid-cols-4">
    {#each STEPS as step, i (step)}
      {@const it = info[step]}
      {@const active = current === step}
      <li class="min-w-0">
        <a
          href="?tab={step}"
          aria-current={active ? 'step' : undefined}
          class="flex h-full items-start gap-2 rounded-md border px-2.5 py-2 sm:rounded-b-none sm:border-b-0 sm:px-4 sm:pt-3 sm:pb-4 {active
            ? 'border-neutral-200 bg-white dark:border-neutral-800 dark:bg-neutral-950'
            : 'border-transparent hover:bg-brand-100/70 dark:hover:bg-neutral-800'}"
          onclick={(e) => {
            e.preventDefault();
            goto(step);
          }}
        >
          <span
            class="w-4 shrink-0 text-sm leading-snug font-semibold tabular-nums sm:text-base sm:leading-snug {it.done || active
              ? 'text-brand-700 dark:text-brand-300'
              : 'text-neutral-600 dark:text-neutral-400'}"
            aria-hidden="true">{it.done ? '✓' : i + 1}</span
          >
          <span class="min-w-0 flex-1">
            <span class="block text-sm leading-snug break-anywhere hyphens-auto sm:text-base sm:leading-snug {active ? 'font-semibold text-neutral-900 dark:text-white' : 'font-medium text-neutral-700 dark:text-neutral-300'}">
              <span class="sr-only">{t('steps.stepN', { n: i + 1 })}:</span>
              {t(`steps.${step}`)}
            </span>
            <span class="block text-xs break-anywhere hyphens-auto {it.warn ? 'text-amber-800 dark:text-amber-400' : 'text-neutral-600 dark:text-neutral-400'}">
              {it.status}{#if it.done}<span class="sr-only"> ({t('nav.done')})</span>{/if}
            </span>
            {#if due === step && !active && !it.done && i > STEPS.indexOf(current as Step)}
              <span class="block text-xs font-semibold text-brand-700 dark:text-brand-300">{t('steps.dueNow')}</span>
            {/if}
          </span>
        </a>
      </li>
    {/each}
  </ol>
</nav>
