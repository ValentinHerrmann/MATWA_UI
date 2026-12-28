<script lang="ts">
  import type { AdminSurveyDto, AllocationDto } from '@matwa/shared';
  import { t, type MessageKey } from '$lib/i18n/index.svelte';
  import Stepper from '../Stepper.svelte';
  import { STEPS, type Section, type Step } from './sections';

  let {
    survey,
    allocations,
    current,
    goto,
  }: { survey: AdminSurveyDto; allocations: AllocationDto[]; current: Section; goto: (s: Section) => void } = $props();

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
  const steps = $derived(STEPS.map((step) => ({ label: t(`steps.${step}`), href: `?tab=${step}`, ...info[step] })));
</script>

<Stepper {steps} current={(STEPS as readonly Section[]).indexOf(current)} label={t('admin.sections')} onselect={(i) => goto(STEPS[i]!)} />
