<script lang="ts" module>
  export interface StepItem {
    label: string;
    done: boolean;
    /** One short line on how the step stands. */
    status?: string;
    warn?: boolean;
    /** Makes the step a link (its page has an address of its own). */
    href?: string;
    /** Not reachable yet. */
    disabled?: boolean;
  }
</script>

<script lang="ts">
  import { t } from '$lib/i18n/index.svelte';
  import Icon from './Icon.svelte';

  /** Where am I, what is done, what comes next: numbered circles joined by a line. Phones: only the current step is named. */
  let { steps, current, label, onselect }: { steps: StepItem[]; current: number; label: string; onselect: (i: number) => void } = $props();
</script>

<nav aria-label={label} class="no-print">
  <ol class="flex">
    {#each steps as s, i (i)}
      {@const active = i === current}
      <li class="relative min-w-0 flex-1">
        {#if i > 0}
          <span class="absolute top-[1.375rem] right-[calc(50%+1.25rem)] left-[calc(-50%+1.25rem)] h-0.5 -translate-y-1/2 {steps[i - 1]!.done ? 'bg-brand-600 dark:bg-brand-400' : 'bg-brand-200 dark:bg-neutral-700'}" aria-hidden="true"></span>
        {/if}
        <svelte:element
          this={s.href ? 'a' : 'button'}
          href={s.href}
          type={s.href ? undefined : 'button'}
          role={s.href ? undefined : 'button'}
          disabled={s.disabled || undefined}
          aria-current={active ? 'step' : undefined}
          class="group relative flex w-full flex-col items-center gap-1 rounded-lg px-1 py-1.5 text-center {s.disabled ? 'cursor-default' : 'cursor-pointer'}"
          onclick={(e: MouseEvent) => {
            e.preventDefault();
            if (!s.disabled) onselect(i);
          }}
        >
          <span
            class="flex h-8 w-8 items-center justify-center rounded-full border-2 text-sm font-semibold tabular-nums {active
              ? 'border-brand-700 bg-brand-700 text-white dark:border-brand-500 dark:bg-brand-500'
              : s.done
                ? 'border-brand-600 bg-brand-100 text-brand-800 dark:border-brand-400 dark:bg-brand-900 dark:text-brand-100'
                : 'border-brand-200 bg-white text-neutral-600 dark:border-neutral-600 dark:bg-neutral-900 dark:text-neutral-300'} {s.disabled || active ? '' : 'group-hover:border-brand-700 dark:group-hover:border-brand-300'}"
            aria-hidden="true">{#if s.done && !active}<Icon name="check" class="h-4 w-4" />{:else}{i + 1}{/if}</span
          >
          <span class="max-sm:sr-only">
            <span class="sr-only">{t('steps.stepN', { n: i + 1 })}:</span>
            <span class="block text-sm {active ? 'font-semibold text-neutral-900 dark:text-white' : 'text-neutral-700 dark:text-neutral-300'}">{s.label}</span>
            {#if s.status}<span class="block text-xs {s.warn ? 'text-amber-800 dark:text-amber-400' : 'text-neutral-600 dark:text-neutral-400'}">{s.status}</span>{/if}
            {#if s.done}<span class="sr-only"> ({t('nav.done')})</span>{/if}
          </span>
        </svelte:element>
      </li>
    {/each}
  </ol>
  {#if steps[current]}
    <p class="mt-1 text-center text-sm sm:hidden" aria-hidden="true">
      <span class="font-semibold text-neutral-900 dark:text-white">{steps[current].label}</span>{#if steps[current].status}<span class="text-neutral-600 dark:text-neutral-400">{` · ${steps[current].status}`}</span>{/if}
    </p>
  {/if}
</nav>
