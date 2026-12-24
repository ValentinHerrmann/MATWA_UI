/**
 * Fallback for when the MATWA service does not answer: solves the same instance in this browser with HiGHS
 * (https://highs.dev, WebAssembly). Only the model is ours; it speaks MATWA's instance and "Matching" formats, so
 * parsing, saving and the server's checks are the same for both.
 *
 * MATWA's lottery-based "Stable" variants are not covered. Where several allocations are equally good, HiGHS may
 * pick a different one than MATWA; the number of people per choice is the same.
 */
import type { Highs } from 'highs';

export type LocalGoal = 'greedy' | 'generous' | 'cost';

const SUFFIX = '(HiGHS, browser)';
/** Stored algorithm names. They start like MATWA's, see `allocationKind`. The newest result wins ties, so Greedy is last. */
export const LOCAL_ALGORITHMS: readonly { goal: LocalGoal; name: string }[] = [
  { goal: 'generous', name: `Generous ${SUFFIX}` },
  { goal: 'cost', name: `Cost-Optimal ${SUFFIX}` },
  { goal: 'greedy', name: `Greedy ${SUFFIX}` },
];
export const isLocalAlgorithm = (algorithm: string) => algorithm.endsWith(SUFFIX);

/** Loaded on first use only: the WebAssembly file is about 4 MB. */
export async function loadSolver(): Promise<Highs> {
  const [{ default: load }, { default: wasmUrl }] = await Promise.all([import('highs'), import('highs/runtime?url')]);
  return load({ locateFile: () => wasmUrl });
}

interface Pair {
  student: number;
  project: number;
  /** 1 = first choice */
  rank: number;
}

/** Reads the instance text written by `buildInstance` (one lecturer whose capacity never binds). */
function parseInstance(text: string): { pairs: Pair[]; capacity: Map<number, number>; maxRank: number } {
  const lines = text.trim().split('\n');
  const [students, projects] = lines[0]!.split(' ').map(Number) as [number, number];
  const pairs = lines.slice(1, 1 + students).flatMap((line) => {
    const [id, prefs] = line.split(':') as [string, string];
    return prefs.trim().split(' ').map((p, i) => ({ student: Number(id), project: Number(p), rank: i + 1 }));
  });
  const capacity = new Map(
    lines.slice(2 + students, 2 + students + projects).map((line) => {
      const [id, cap] = line.split(':').map(Number) as [number, number];
      return [id, cap];
    }),
  );
  return { pairs, capacity, maxRank: Math.max(...pairs.map((p) => p.rank)) };
}

const variable = (p: Pair) => `x_${p.student}_${p.project}`;
/** One term per line: the LP format limits the line length. */
const sum = (pairs: Pair[], weight: (p: Pair) => number = () => 1) => pairs.map((p) => `+ ${weight(p)} ${variable(p)}`).join('\n ');

/** Returns the best allocation for `goal` in MATWA's "Matching" format. */
export function solveInstance(highs: Highs, text: string, goal: LocalGoal): string {
  const { pairs, capacity, maxRank } = parseInstance(text);
  const constraints: string[] = [];
  for (const s of new Set(pairs.map((p) => p.student))) constraints.push(`${sum(pairs.filter((p) => p.student === s))} <= 1`);
  for (const [id, cap] of capacity) {
    const wanted = pairs.filter((p) => p.project === id);
    if (wanted.length) constraints.push(`${sum(wanted)} <= ${cap}`);
  }

  let chosen: Pair[] = [];
  const optimize = (sense: 'Maximize' | 'Minimize', objective: string) => {
    const model = `${sense}\n ${objective}\nSubject To\n${constraints.map((c) => ` ${c}`).join('\n')}\nBinary\n ${pairs.map(variable).join('\n ')}\nEnd\n`;
    const result = highs.solve(model, { output_flag: false, mip_rel_gap: 0 });
    if (result.Status !== 'Optimal') throw new Error(`HiGHS: ${result.Status}`);
    chosen = pairs.filter((p) => (result.Columns[variable(p)] as { Primal: number }).Primal > 0.5);
  };

  // Every goal places as many people as possible first. Each stage then fixes what the previous one reached.
  optimize('Maximize', sum(pairs));
  constraints.push(`${sum(pairs)} = ${chosen.length}`);
  if (goal === 'cost') {
    optimize('Minimize', sum(pairs, (p) => p.rank));
  } else {
    const ranks = Array.from({ length: maxRank }, (_, i) => i + 1);
    if (goal === 'generous') ranks.reverse();
    // The last rank follows from the others, as the total is fixed.
    for (const rank of ranks.slice(0, -1)) {
      const atRank = pairs.filter((p) => p.rank === rank);
      optimize(goal === 'greedy' ? 'Maximize' : 'Minimize', sum(atRank));
      constraints.push(`${sum(atRank)} = ${chosen.filter((p) => p.rank === rank).length}`);
    }
  }
  return chosen.map((p) => `Student ${p.student} matched with project ${p.project}`).join('\n');
}
