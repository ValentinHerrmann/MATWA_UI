import type { AllocationDto } from '@matwa/shared';

/** Fewest people without a place, then fewest placed on something they did not choose, then most first choices, then most second choices, …, then lowest average. */
function better(a: AllocationDto, b: AllocationDto): number {
  if (a.stats.unmatched !== b.stats.unmatched) return a.stats.unmatched - b.stats.unmatched;
  if (a.stats.unranked !== b.stats.unranked) return a.stats.unranked - b.stats.unranked;
  const n = Math.max(a.stats.profile.length, b.stats.profile.length);
  for (let i = 0; i < n; i++) {
    const d = (b.stats.profile[i] ?? 0) - (a.stats.profile[i] ?? 0);
    if (d) return d;
  }
  return (a.stats.averageRank ?? Infinity) - (b.stats.averageRank ?? Infinity) || b.id - a.id;
}

/** The best result by the numbers; outdated ones only count while there is no other. */
export function recommendedAllocation(all: AllocationDto[]): AllocationDto | null {
  const current = all.filter((a) => !a.stale);
  return (current.length ? current : all).slice().sort(better)[0] ?? null;
}

/**
 * The one result the Allocate page is about, whose button is the main one:
 * 1. what the class sees now,
 * 2. or else what to publish next: the teacher's latest adjustment, or the recommended result,
 * 3. or, when everything is outdated, still what the class sees.
 * `ownFirst` is off in the demo, where the stored adjustment is an example and not the visitor's own.
 */
export function leadAllocation(all: AllocationDto[], ownFirst = true): AllocationDto | null {
  const published = all.find((a) => a.published);
  if (published && !published.stale) return published;
  const current = all.filter((a) => !a.stale);
  if (!current.length) return published ?? recommendedAllocation(all);
  const own = ownFirst ? current.filter((a) => a.source === 'manual').sort((a, b) => b.id - a.id)[0] : undefined;
  return own ?? recommendedAllocation(current);
}
