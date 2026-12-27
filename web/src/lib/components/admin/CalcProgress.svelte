<script lang="ts">
  import { allocationKind } from '$lib/allocationNames';
  import type { CalcProgress, ProgressStatus, ProgressStep, ProgressVariant, Wait } from '$lib/calcProgress.svelte';
  import { t } from '$lib/i18n/index.svelte';
  import { isLocalAlgorithm } from '$lib/localSolver';
  import ProfileBar from '../ProfileBar.svelte';

  /** Shows live what the calculation is doing: its steps, the wait for MATWA and each variant's result. */
  let { progress }: { progress: CalcProgress } = $props();

  const time = (x: { startedAt: number | null; endedAt: number | null }) => {
    const n = progress.seconds(x);
    return n === 0 && x.endedAt !== null ? t('alloc.live.underOne') : t('alloc.live.seconds', { n });
  };
  const finished = $derived(progress.variants.filter((v) => v.status === 'done').length);
  const current = $derived(progress.steps.find((s) => s.status === 'running'));
  const count = (step: ProgressStep) => {
    const variants = progress.of(step.id);
    return t('alloc.live.count', { done: variants.filter((v) => v.status === 'done').length, total: variants.length });
  };
  const summary = $derived(
    progress.failed ? t('alloc.live.failedSummary') : t('alloc.live.summary', { n: finished, s: time(progress) }),
  );
  /** For screen readers: changes with the steps and variants, not with every second. */
  const announcement = $derived.by(() => {
    if (!progress.running) return summary;
    if (!current) return '';
    const title = t(`alloc.step.${current.id}`);
    return progress.of(current.id).length ? `${title}: ${count(current)}` : title;
  });

  const nameOf = (v: ProgressVariant) => {
    const kind = allocationKind({ source: 'matws', algorithm: v.algorithm });
    return kind === 'other' ? v.algorithm : t(`alloc.kind.${kind}`);
  };
  function detail(step: ProgressStep): string {
    if (step.id === 'prepare' && progress.size) return t('alloc.live.size', progress.size);
    if (step.unreachable) return t(step.id === 'contact' ? 'alloc.live.unavailable' : 'alloc.live.stopped');
    if (progress.of(step.id).length) return count(step);
    if (step.status === 'failed') return t('alloc.live.status.failed');
    return step.status === 'running' ? time(step) : '';
  }
  const icons: Record<ProgressStatus, { sign: string; cls: string }> = {
    waiting: { sign: '', cls: 'border border-neutral-300 dark:border-neutral-600' },
    running: { sign: '', cls: 'border-2 border-brand-200 border-t-brand-700 motion-safe:animate-spin dark:border-brand-800 dark:border-t-brand-300' },
    done: { sign: '✓', cls: 'bg-[#2e7d57] text-white' },
    failed: { sign: '!', cls: 'bg-amber-600 text-white' },
    skipped: { sign: '–', cls: 'bg-neutral-200 text-neutral-700 dark:bg-neutral-700 dark:text-neutral-200' },
  };
</script>

<section class="sheet" aria-label={t('alloc.live.title')} data-testid="calc-progress">
  <p class="sr-only" role="status">{announcement}</p>
  <div class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 py-3 sm:px-5">
    <h3 class="font-semibold text-neutral-900 dark:text-white">{progress.running ? t('alloc.live.title') : summary}</h3>
    {#if progress.running}
      <span class="text-sm text-neutral-600 tabular-nums dark:text-neutral-400">{time(progress)}</span>
    {:else}
      <button class="link" aria-expanded={progress.expanded} onclick={() => (progress.expanded = !progress.expanded)}>
        {progress.expanded ? t('alloc.live.hide') : t('alloc.live.show')}
      </button>
    {/if}
  </div>
  {#if progress.expanded}
    <ol class="space-y-4 border-t border-neutral-200 px-4 py-4 sm:px-5 dark:border-neutral-800">
      {#each progress.steps as step (step.id)}
        <li class="flex gap-3" data-step={step.id} data-status={step.status}>
          {@render icon(step.status)}
          <div class="min-w-0 flex-1">
            <div class="flex flex-wrap items-baseline justify-between gap-x-4">
              <span class="font-medium text-neutral-900 dark:text-white">{t(`alloc.step.${step.id}`)}</span>
              <span class="text-sm text-neutral-600 tabular-nums dark:text-neutral-400">{detail(step)}</span>
            </div>
            {#if step.wait}{@render waiting(step.wait, t('alloc.live.fallbackIn', { n: progress.secondsLeft(step.wait) }))}{/if}
            {#if progress.of(step.id).length}
              <ul class="mt-3 space-y-3">
                {#each progress.of(step.id) as v (v.algorithm)}
                  <li class="flex gap-3" data-testid="calc-variant" data-status={v.status}>
                    {@render icon(v.status)}
                    <div class="min-w-0 flex-1">
                      <div class="flex flex-wrap items-baseline justify-between gap-x-4">
                        <span class="break-anywhere {v.status === 'waiting' || v.status === 'skipped' ? 'text-neutral-600 dark:text-neutral-400' : ''}">{nameOf(v)}</span>
                        <span class="text-sm text-neutral-600 tabular-nums dark:text-neutral-400">
                          {v.status === 'running' || v.status === 'done' ? time(v) : t(`alloc.live.status.${v.status}`)}
                        </span>
                      </div>
                      {#if !isLocalAlgorithm(v.algorithm) && nameOf(v) !== v.algorithm}<p class="text-xs break-anywhere text-neutral-600 dark:text-neutral-400">{v.algorithm}</p>{/if}
                      {#if v.wait}{@render waiting(v.wait, t('alloc.live.atMost', { n: progress.secondsLeft(v.wait) }))}{/if}
                      {#if v.profile}
                        <div class="mt-1 max-w-xl">
                          <ProfileBar profile={v.profile.profile} unmatched={v.profile.unmatched} unranked={v.profile.unranked} random={v.profile.random} total={v.profile.matched + v.profile.unmatched} />
                        </div>
                      {/if}
                    </div>
                  </li>
                {/each}
              </ul>
            {/if}
          </div>
        </li>
      {/each}
    </ol>
  {/if}
</section>

{#snippet icon(status: ProgressStatus)}
  <span class="mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full text-xs font-bold {icons[status].cls}" aria-hidden="true">{icons[status].sign}</span>
  <span class="sr-only">{t(`alloc.live.status.${status}`)}</span>
{/snippet}

{#snippet waiting(wait: Wait, text: string)}
  <div class="mt-2 h-1.5 max-w-xl overflow-hidden rounded-sm bg-neutral-100 dark:bg-neutral-800" aria-hidden="true">
    <div class="h-full bg-brand-500 motion-safe:transition-[width] motion-safe:duration-300 motion-safe:ease-linear" style="width: {progress.used(wait) * 100}%"></div>
  </div>
  <p class="mt-1 text-sm text-neutral-600 tabular-nums dark:text-neutral-400">
    {#if wait.attempt > 1}{t('alloc.live.attempt', { n: wait.attempt, total: wait.attempts })} · {/if}{text}
  </p>
{/snippet}
