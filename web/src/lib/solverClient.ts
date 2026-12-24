import type { LocalGoal } from './localSolver';

export type SolverRequest = { text: string; goal: LocalGoal };
export type SolverReply = { type: 'ready' } | { type: 'result'; text: string } | { type: 'loadError' | 'error'; message: string };

/**
 * The solver's files could not be loaded. Besides a lost connection this happens in a tab that is older than the
 * last deployment, as its hashed files are gone from the server; only reloading the page helps then.
 */
export class SolverLoadError extends Error {}

export interface Solver {
  /** One call at a time. Returns the allocation in MATWA's "Matching" format. */
  solve(text: string, goal: LocalGoal): Promise<string>;
  /** Ends the worker and frees its memory. */
  stop(): void;
}

/** Starts the fallback solver (localSolver.ts) in a worker. Its files, about 4 MB, are only loaded here. */
export async function startSolver(): Promise<Solver> {
  const worker = new Worker(new URL('./localSolver.worker.ts', import.meta.url), { type: 'module' });
  const next = (request?: SolverRequest) =>
    new Promise<SolverReply>((resolve, reject) => {
      worker.onmessage = (event: MessageEvent<SolverReply>) => resolve(event.data);
      worker.onerror = (event) => reject(new Error(event.message || 'The solver stopped unexpectedly'));
      if (request) worker.postMessage(request);
    });

  const started = await next().catch((e: Error): SolverReply => ({ type: 'loadError', message: e.message }));
  if (started.type !== 'ready') {
    worker.terminate();
    throw new SolverLoadError(started.type === 'loadError' ? started.message : 'Unexpected reply');
  }
  return {
    async solve(text, goal) {
      const result = await next({ text, goal });
      if (result.type === 'result') return result.text;
      throw new Error(result.type === 'error' ? result.message : 'Unexpected reply');
    },
    stop: () => worker.terminate(),
  };
}
