/**
 * Calculates the allocations in this browser with HiGHS (https://highs.dev, WebAssembly). Only the model is ours. It
 * speaks MATWA's instance and "Matching" formats, so results pasted from the MATWA website are parsed, saved and
 * checked in the same way. The app runs this in a worker, see solverClient.ts.
 *
 * Several allocations can be equally good for a goal; which of them HiGHS picks depends on the drawn order of the people.
 */
import type { Highs } from 'highs';

export type LocalGoal = 'greedy' | 'generous' | 'cost';

const SUFFIX = '(HiGHS, browser)';
export interface LocalAlgorithm {
  goal: LocalGoal;
  name: string;
}
/** Stored algorithm names. They start like MATWA's, see `allocationKind`. The newest result wins ties, so Greedy is last. */
export const LOCAL_ALGORITHMS: readonly LocalAlgorithm[] = [
  { goal: 'generous', name: `Generous ${SUFFIX}` },
  { goal: 'cost', name: `Cost-Optimal ${SUFFIX}` },
  { goal: 'greedy', name: `Greedy ${SUFFIX}` },
];
export const isLocalAlgorithm = (algorithm: string) => algorithm.endsWith(SUFFIX);

interface Pair {
  student: number;
  project: number;
  /** 1 = first choice */
  rank: number;
}

/** Reads the instance text written by `buildInstance` (one lecturer whose capacity never binds). `capacities` is in project order. */
export function parseInstance(text: string): { students: number; pairs: Pair[]; capacities: number[]; maxRank: number } {
  const lines = text.trim().split('\n');
  const [students, projects] = lines[0]!.split(' ').map(Number) as [number, number];
  const pairs = lines.slice(1, 1 + students).flatMap((line) => {
    const [id, prefs] = line.split(':') as [string, string];
    return prefs.trim().split(' ').map((p, i) => ({ student: Number(id), project: Number(p), rank: i + 1 }));
  });
  const capacities = lines.slice(2 + students, 2 + students + projects).map((line) => Number(line.split(':')[1]));
  return { students, pairs, capacities, maxRank: pairs.reduce((max, p) => Math.max(max, p.rank), 0) };
}

/** What to minimise, most important first, as the cost of giving somebody their nth choice. */
function costsFor(goal: LocalGoal, maxRank: number): ((rank: number) => number)[] {
  const placeEveryone = () => -1;
  if (goal === 'cost') return [placeEveryone, (rank) => rank];
  const ranks = Array.from({ length: maxRank }, (_, i) => i + 1);
  if (goal === 'generous') ranks.reverse();
  // The last rank follows from the others, as the number of people with a place is fixed by then.
  return [placeEveryone, ...ranks.slice(0, -1).map((only) => (rank: number) => (rank !== only ? 0 : goal === 'greedy' ? -1 : 1))];
}

/** Returns the best allocation for `goal` in MATWA's "Matching" format. */
export function solveInstance(highs: Highs, text: string, goal: LocalGoal): string {
  const { students, pairs, capacities, maxRank } = parseInstance(text);
  // One column per person and choice (1 = gets it), one row per person (at most one place) and per project (its places).
  const limits = [...Array<number>(students).fill(1), ...capacities];
  const data = {
    numCols: pairs.length,
    numRows: limits.length,
    colCost: pairs.map(() => 0),
    colLower: pairs.map(() => 0),
    colUpper: pairs.map(() => highs.infinity),
    rowLower: limits.map(() => -highs.infinity),
    rowUpper: limits,
    matrix: {
      format: 'csc' as const,
      numCols: pairs.length,
      numRows: limits.length,
      starts: Array.from({ length: pairs.length + 1 }, (_, i) => 2 * i),
      indices: pairs.flatMap((p) => [p.student - 1, students + p.project - 1]),
      values: pairs.flatMap(() => [1, 1]),
    },
  };
  return highs.withModel(data, (model) => {
    // Each goal continues from the solution of the previous one. That solution stays feasible, which suits the primal
    // simplex method (4): with 2000 people this is more than ten times as fast as starting over for every goal.
    model.options.set({ output_flag: false, simplex_strategy: 4 });
    let chosen: Pair[] = [];
    for (const cost of costsFor(goal, maxRank)) {
      model.changeColsCost({ kind: 'range', from: 0, to: pairs.length - 1 }, pairs.map((p) => cost(p.rank)));
      model.run();
      if (model.getModelStatus() !== highs.constants.modelStatus.optimal) throw new Error(`HiGHS: model status ${model.getModelStatus()}`);
      const { colValue, colDual, rowDual } = model.getSolution();
      // An assignment problem has whole-number solutions and, with whole-number costs, whole-number duals: no rounding.
      chosen = pairs.filter((_, i) => colValue[i]! > 0.5);
      // A dual says what this goal would lose if the choice were used or the row were not filled up. Ruling exactly
      // that out keeps what was reached and leaves every equally good allocation to the goals that follow.
      const unused = pairs.flatMap((_, i) => (Math.abs(colDual[i]!) > 0.5 ? [i] : []));
      const full = limits.flatMap((_, i) => (Math.abs(rowDual[i]!) > 0.5 ? [i] : []));
      const zeros = unused.map(() => 0);
      if (unused.length) model.changeColsBounds({ kind: 'set', indices: unused }, zeros, zeros);
      const filled = full.map((i) => limits[i]!);
      if (full.length) model.changeRowsBounds({ kind: 'set', indices: full }, filled, filled);
    }
    return chosen.map((p) => `Student ${p.student} matched with project ${p.project}`).join('\n');
  });
}
