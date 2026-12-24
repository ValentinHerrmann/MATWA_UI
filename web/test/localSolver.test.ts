// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import loadHighs, { type Highs } from 'highs';
import { beforeAll, describe, expect, it } from 'vitest';
import { buildInstance, parseMatching, rankProfile, seededShuffle } from '@matwa/shared';
import { allocationKind } from '../src/lib/allocationNames';
import { isLocalAlgorithm, LOCAL_ALGORITHMS, parseInstance, solveInstance, type LocalGoal } from '../src/lib/localSolver';

let highs: Highs;
beforeAll(async () => {
  highs = await loadHighs();
});

/** Solves through the same build/parse functions as the app and checks that the result is a valid allocation. */
function solve(rankings: number[][], capacities: number[], goal: LocalGoal) {
  const students = rankings.map((ranking, i) => ({ submissionId: 100 + i, ranking }));
  const projects = capacities.map((capacity, i) => ({ projectId: i + 1, capacity }));
  const built = buildInstance({ students, projects, seed: 'test' });
  const { assigned, unmatched, ignoredLines } = parseMatching(solveInstance(highs, built.text, goal), built.studentMap, built.projectMap);
  expect(ignoredLines).toBe(0);
  projects.forEach((p) => expect([...assigned.values()].filter((id) => id === p.projectId).length).toBeLessThanOrEqual(p.capacity));
  const all = [...assigned].map(([submissionId, projectId]) => ({ submissionId, projectId: projectId as number | null }));
  all.push(...unmatched.map((submissionId) => ({ submissionId, projectId: null })));
  const profile = rankProfile(all, new Map(students.map((s) => [s.submissionId, s.ranking])));
  expect(profile.unranked).toBe(0);
  return profile;
}

it('reads instances with more choices than a function call takes arguments', () => {
  const ranking = Array.from({ length: 70 }, (_, i) => i + 1);
  const built = buildInstance({
    students: Array.from({ length: 2000 }, (_, i) => ({ submissionId: i + 1, ranking })),
    projects: ranking.map((projectId) => ({ projectId, capacity: 30 })),
    seed: 'large',
  });
  const { pairs, capacity, maxRank } = parseInstance(built.text);
  expect([pairs.length, capacity.size, maxRank]).toEqual([140_000, 70, 70]);
});

describe('solveInstance', () => {
  it('reaches the same number of people per choice as MATWA on the demo survey', () => {
    const demo = JSON.parse(readFileSync(resolve(import.meta.dirname, '../../server/src/demo/matwa.json'), 'utf8')) as {
      instanceText: string;
      results: { algorithm: string; stats: Record<string, string> }[];
    };
    const lines = demo.instanceText.trim().split('\n');
    const [n] = lines[0]!.split(' ').map(Number) as [number];
    const rankings = lines.slice(1, 1 + n).map((l) => l.split(':')[1]!.trim().split(' ').map(Number));
    const capacities = lines.slice(2 + n).map((l) => Number(l.split(':')[1]));
    const matwa = (prefix: string) => demo.results.find((r) => r.algorithm.startsWith(prefix))!.stats;
    const show = (profile: number[]) => `(${profile.join(', ')})`;

    expect(show(solve(rankings, capacities, 'greedy').profile)).toBe(matwa('Greedy')['Profile (Student)']);
    expect(show(solve(rankings, capacities, 'generous').profile)).toBe(matwa('Generous')['Profile (Student)']);
    const cost = solve(rankings, capacities, 'cost');
    expect(String(cost.matched)).toBe(matwa('Cost')['Size']);
    expect(String(cost.profile.reduce((acc, k, i) => acc + k * (i + 1), 0))).toBe(matwa('Cost')['Cost (Student)']);
  });

  it('solves 8 groups with 3 choices each among 11 single places', () => {
    const rankings = [[10, 6, 9], [1, 7, 10], [9, 1, 7], [4, 1, 11], [9, 1, 3], [1, 7, 2], [5, 6, 7], [7, 10, 6]];
    const capacities = Array<number>(11).fill(1);
    expect(solve(rankings, capacities, 'greedy').profile).toEqual([6, 0, 2]);
    expect(solve(rankings, capacities, 'cost').profile).toEqual([6, 0, 2]);
    expect(solve(rankings, capacities, 'generous').profile).toEqual([4, 3, 1]);
  });

  it.each(LOCAL_ALGORITHMS)('$name handles edge cases', ({ goal }) => {
    expect(solve([[1]], [1], goal)).toMatchObject({ matched: 1, unmatched: 0 });
    // More people than places, and an option nobody wants.
    expect(solve([[1, 2], [1], [2, 1], [1, 2]], [1, 1, 5], goal)).toMatchObject({ matched: 2, unmatched: 2 });
  });

  it.each(LOCAL_ALGORITHMS)('$name solves a large survey (200 people, 10 choices)', { timeout: 30_000 }, ({ goal }) => {
    const options = Array.from({ length: 25 }, (_, i) => i + 1);
    const rankings = Array.from({ length: 200 }, (_, i) => seededShuffle(options, `s${i}`).slice(0, 10));
    const started = performance.now();
    expect(solve(rankings, Array<number>(25).fill(8), goal).matched).toBe(200);
    expect(performance.now() - started).toBeLessThan(20_000);
  });
});

it('names local results so that they are described like the MATWA ones but told apart', () => {
  expect(LOCAL_ALGORITHMS.map((a) => allocationKind({ source: 'matws', algorithm: a.name }))).toEqual(['generous', 'average', 'mostFirst']);
  expect(LOCAL_ALGORITHMS.every((a) => isLocalAlgorithm(a.name))).toBe(true);
  expect(isLocalAlgorithm('Greedy (1-sided preferences)')).toBe(false);
});
