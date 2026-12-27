<script lang="ts">
  import { t } from '$lib/i18n/index.svelte';
  /** `random`: how many of the `unranked` asked for a random option, so they did not miss a choice. */
  let {
    profile,
    unmatched,
    unranked,
    random = 0,
    total,
    large = false,
  }: { profile: number[]; unmatched: number; unranked: number; random?: number; total: number; large?: boolean } = $props();
  // Traffic-light scale in muted tones: green = good, red = no place.
  const colors = [
    'bg-[#2e7d57] dark:bg-[#3f9a6c]', // 1st choice
    'bg-[#93c79f]', // 2nd
    'bg-[#e6c75c]', // 3rd
    'bg-[#e39a4f]', // 4th and later
  ];
  // The counts of an outdated allocation are from when it was made; since then people may have switched to a random option.
  const drawn = $derived(Math.min(random, unranked));
  const segments = $derived([
    ...profile.map((n, i) => ({ n, cls: colors[Math.min(i, colors.length - 1)]!, label: t('matching.choiceN', { n: i + 1 }) })),
    { n: drawn, cls: 'bg-[#8fa3ad]', label: t('subs.random') },
    { n: unranked - drawn, cls: 'bg-[#c96a3d]', label: t('matching.unranked') },
    { n: unmatched, cls: 'bg-[#b8423a] dark:bg-[#c9544a]', label: t('matching.unmatched') },
  ].filter((s) => s.n > 0));
</script>

<div class="w-full">
  <div class="flex {large ? 'h-8' : 'h-3'} w-full overflow-hidden rounded-sm bg-neutral-100 dark:bg-neutral-800" role="img" aria-label={segments.map((s) => `${s.label}: ${s.n}`).join(', ')}>
    {#each segments as s, i (i)}
      <div class={s.cls} style="width: {total ? (s.n / total) * 100 : 0}%" title="{s.label}: {s.n}"></div>
    {/each}
  </div>
  <div class="flex flex-wrap {large ? 'mt-2 gap-x-5 gap-y-1 text-sm' : 'mt-1 gap-x-3 gap-y-0.5 text-xs text-neutral-600 dark:text-neutral-400'}">
    {#each segments as s, i (i)}
      <span class="inline-flex items-center gap-1"><span class="inline-block h-2 w-2 rounded-sm {s.cls}"></span>{s.label}: {s.n}</span>
    {/each}
  </div>
</div>
