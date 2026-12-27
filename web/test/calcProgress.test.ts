// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CalcProgress } from '../src/lib/calcProgress.svelte';

const profile = { profile: [2, 1], matched: 3, unmatched: 0, unranked: 0, random: 0, averageRank: 4 / 3 };
const statuses = (xs: { status: string }[]) => xs.map((x) => x.status);
let p: CalcProgress;
beforeEach(() => {
  vi.useFakeTimers();
  p = new CalcProgress();
  p.start();
});
afterEach(() => {
  p.stopTicker();
  vi.useRealTimers();
});

it('follows a normal run and folds afterwards', () => {
  p.beginStep('browser', ['A', 'B']);
  expect(statuses(p.variants)).toEqual(['waiting', 'waiting']);
  p.beginVariant('A');
  vi.advanceTimersByTime(2500);
  expect(p.seconds(p.variants[0]!)).toBe(2);
  p.endVariant('A', profile);
  vi.advanceTimersByTime(2000);
  expect(p.seconds(p.variants[0]!)).toBe(2);
  expect(p.variants[0]!.profile).toEqual(profile);
  p.beginVariant('B');
  p.endVariant('B', profile);
  p.endStep('browser');
  expect(p.expanded).toBe(true);
  p.finish(true);
  expect([p.running, p.failed, p.expanded, p.seconds(p)]).toEqual([false, false, false, 4]);
});

it('keeps the results next to a failed variant, and skips what an error leaves undone', () => {
  p.beginStep('browser', ['A', 'B', 'C']);
  p.beginVariant('A');
  p.endVariant('A', profile);
  p.beginVariant('B');
  p.endVariant('B', null);
  p.finish(false);
  expect(statuses(p.of('browser'))).toEqual(['done', 'failed', 'skipped']);
  expect([p.steps[0]!.status, p.expanded]).toEqual(['failed', true]);
});

it('marks the interrupted step, stays open and stops ticking after an error', () => {
  p.beginStep('solver');
  expect(vi.getTimerCount()).toBe(1);
  p.finish(false);
  expect(vi.getTimerCount()).toBe(0);
  expect([p.steps[0]!.status, p.failed, p.expanded]).toEqual(['failed', true, true]);
  p.start();
  expect([p.steps.length, p.failed]).toEqual([0, false]);
});
