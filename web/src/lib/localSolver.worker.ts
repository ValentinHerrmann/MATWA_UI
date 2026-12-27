/** Runs the solver off the main thread: large surveys take several seconds, on phones much longer. See solverClient.ts. */
import loadHighs from 'highs';
import wasmUrl from 'highs/runtime?url';
import { solveInstance } from './localSolver';
import type { SolverReply, SolverRequest } from './solverClient';

const reply = (message: SolverReply) => postMessage(message);
const loading = loadHighs({ locateFile: () => wasmUrl });
loading.then(
  () => reply({ type: 'ready' }),
  (e: unknown) => reply({ type: 'loadError', message: String(e) }),
);

addEventListener('message', async (event: MessageEvent<SolverRequest>) => {
  try {
    reply({ type: 'result', text: solveInstance(await loading, event.data.text, event.data.goal) });
  } catch (e) {
    reply({ type: 'error', message: e instanceof Error ? e.message : String(e) });
  }
});
