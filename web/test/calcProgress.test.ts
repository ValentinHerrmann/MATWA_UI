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
  p.beginStep('matwa', ['A', 'B']);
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
  p.endStep('matwa');
  expect(p.expanded).toBe(true);
  p.finish(true);
  expect([p.running, p.failed, p.expanded, p.seconds(p)]).toEqual([false, false, false, 4]);
});

it('counts down one limit over all attempts while MATWA is down', () => {
  p.beginStep('contact');
  vi.advanceTimersByTime(100); // between two ticks
  const deadline = Date.now() + 10_000;
  p.attempt(null, { attempt: 1, attempts: 3, deadline });
  expect(p.secondsLeft(p.steps[0]!.wait!)).toBe(10);
  vi.advanceTimersByTime(4000);
  p.attempt(null, { attempt: 2, attempts: 3, deadline });
  const wait = p.steps[0]!.wait!;
  expect([wait.attempt, p.secondsLeft(wait), p.used(wait)]).toEqual([2, 6, 0.4]);
  vi.advanceTimersByTime(20_000);
  expect([p.secondsLeft(wait), p.used(wait)]).toEqual([0, 1]);
  p.endStep('contact', 'failed', true);
  expect(p.steps[0]).toMatchObject({ status: 'failed', unreachable: true, wait: null });
});

it('keeps failed and skipped variants when MATWA fails halfway', () => {
  p.beginStep('matwa', ['A', 'B', 'C']);
  p.beginVariant('A');
  p.endVariant('A', profile);
  p.beginVariant('B');
  p.endVariant('B', null);
  p.endStep('matwa', 'failed', true);
  p.beginStep('browser', ['B2']);
  p.beginVariant('B2');
  p.endVariant('B2', profile);
  p.endStep('browser');
  p.finish(true);
  expect(statuses(p.of('matwa'))).toEqual(['done', 'failed', 'skipped']);
  expect(statuses(p.steps)).toEqual(['failed', 'done']);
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
