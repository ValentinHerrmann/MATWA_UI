/**
 * Calculates the allocations of the demo survey (src/demo/content.ts) with the app's own solver and stores them in
 * src/demo/results.json, from which the demo survey is seeded: the server itself never calculates allocations.
 * Run after changing the demo's options, capacities or rankings: `pnpm --filter ./server run demo:results`.
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import loadHighs from 'highs';
import { buildInstance, parseMatching, rankProfile } from '@matwa/shared';
import { LOCAL_ALGORITHMS, solveInstance } from '../../web/src/lib/localSolver';
import { DEMO_MANUAL_BASE, DEMO_OPTIONS, DEMO_STUDENTS, demoInstanceInput } from '../src/demo/content';
import type { DemoResults } from '../src/demo/seed';

const input = demoInstanceInput();
const built = buildInstance(input);
const rankings = new Map(input.students.map((s) => [s.submissionId, s.ranking]));
const highs = await loadHighs();

const results: DemoResults['results'] = [];
const assignmentsOf = new Map<string, Map<number, number>>();
for (const { name: algorithm, goal } of LOCAL_ALGORITHMS) {
  const text = solveInstance(highs, built.text, goal);
  const parsed = parseMatching(text, built.studentMap, built.projectMap);
  assignmentsOf.set(algorithm, parsed.assigned);
  const profile = rankProfile(
    Object.values(built.studentMap).map((sid) => ({ submissionId: sid, projectId: parsed.assigned.get(sid) ?? null })),
    rankings,
  );
  console.log(algorithm.padEnd(36), JSON.stringify(profile.profile), 'unmatched', profile.unmatched, 'avg', profile.averageRank?.toFixed(3));
  results.push({ algorithm, text });
}

// The teacher's adjustment: get the worst-off student of the base result a better place, moving at most one other
// student to a free place they also ranked.
const base = new Map(assignmentsOf.get(DEMO_MANUAL_BASE)!);
const caps = new Map(input.projects.map((p) => [p.projectId, p.capacity]));
// Finite penalties keep the scores comparable when someone is unmatched or placed on an option they did not rank.
const UNRANKED = 50;
const UNMATCHED = 100;
const rankOf = (sid: number, pid: number | undefined) => {
  if (pid === undefined) return UNMATCHED;
  const i = rankings.get(sid)!.indexOf(pid);
  return i < 0 ? UNRANKED : i + 1;
};
const load = (a: Map<number, number>) => {
  const m = new Map<number, number>();
  for (const p of a.values()) m.set(p, (m.get(p) ?? 0) + 1);
  return m;
};
const worst = [...base.keys()].sort((a, b) => rankOf(b, base.get(b)) - rankOf(a, base.get(a)))[0]!;
let best: { moves: [number, number][]; score: number } | null = null;
for (const target of rankings.get(worst)!) {
  if (rankOf(worst, target) >= rankOf(worst, base.get(worst))) continue;
  const tryMoves = (moves: [number, number][]) => {
    const next = new Map(base);
    for (const [s, p] of moves) next.set(s, p);
    const l = load(next);
    if ([...l].some(([p, n]) => n > caps.get(p)!)) return;
    const ranks = [...next].map(([s, p]) => rankOf(s, p));
    const score = Math.max(...ranks) * 1000 + ranks.reduce((a, b) => a + b, 0);
    if (!best || score < best.score) best = { moves, score };
  };
  tryMoves([[worst, target]]);
  for (const [other, p] of base) {
    if (p !== target || other === worst) continue;
    for (const alt of rankings.get(other)!) if (alt !== target) tryMoves([[worst, target], [other, alt]]);
  }
}
if (!best) throw new Error('No adjustment found');
const active = DEMO_OPTIONS.filter((o) => !o.withdrawn);
const manual = (best as { moves: [number, number][] }).moves.map(([sid, pid]) => ({ name: DEMO_STUDENTS[sid - 1]!.name, option: active[pid - 1]!.key }));
console.log('manual adjustment', manual);

const fixture: DemoResults = { instanceText: built.text, results, manual };
writeFileSync(resolve(import.meta.dirname, '../src/demo/results.json'), JSON.stringify(fixture, null, 2) + '\n');
