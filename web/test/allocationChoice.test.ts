import { describe, expect, it } from 'vitest';
import type { AllocationDto } from '@matwa/shared';
import { leadAllocation, recommendedAllocation } from '../src/lib/allocationChoice';

function alloc(id: number, first: number, over: Partial<AllocationDto> = {}): AllocationDto {
  return {
    id,
    parentId: null,
    algorithm: 'Greedy (1-sided preferences)',
    source: 'matws',
    label: null,
    seed: 's',
    instanceHash: 'h',
    stats: { matched: 5, unmatched: 0, unranked: 0, profile: [first, 5 - first], averageRank: 1 } as AllocationDto['stats'],
    assignments: [],
    createdAt: 0,
    stale: false,
    published: false,
    ...over,
  };
}
const best = alloc(1, 4);
const other = alloc(2, 3);
const own = alloc(3, 2, { source: 'manual' });

describe('recommendedAllocation', () => {
  it('goes by the numbers and prefers results that are not outdated', () => {
    expect(recommendedAllocation([other, own, best])?.id).toBe(1);
    expect(recommendedAllocation([{ ...best, stale: true }, other])?.id).toBe(2);
    expect(recommendedAllocation([])).toBeNull();
  });
});

describe('leadAllocation', () => {
  it('is the recommended result as long as nothing was adjusted or published', () => {
    expect(leadAllocation([other, best])?.id).toBe(1);
    expect(leadAllocation([])).toBeNull();
  });

  it('is the latest adjustment by hand, unless it is outdated or an example in the demo', () => {
    expect(leadAllocation([best, own, alloc(4, 1, { source: 'manual' })])?.id).toBe(4);
    expect(leadAllocation([best, { ...own, stale: true }])?.id).toBe(1);
    expect(leadAllocation([best, own], false)?.id).toBe(1);
  });

  it('is the published result while it is up to date', () => {
    expect(leadAllocation([best, { ...other, published: true }, own])?.id).toBe(2);
  });

  it('stays the published result when everything is outdated, and gives way to a new calculation', () => {
    const outdated = [best, other, { ...own, published: true }].map((a) => ({ ...a, stale: true }));
    expect(leadAllocation(outdated)?.id).toBe(3);
    expect(leadAllocation([...outdated, alloc(4, 3)])?.id).toBe(4);
  });
});
