import { encodeInstance, MATWS_PROBLEM_CLASS } from '@matwa/shared';

export class MatwsError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
  }
}

/** HTTP errors that concern the data sent. MATWA usually reports those as HTTP 200 with status "failure" instead. */
const DATA_ERRORS = [400, 413, 422];
/** MATWA cannot be used right now (no answer, down, moved, blocked, rate limited), as opposed to rejecting the data. */
export const isUnreachable = (e: unknown): e is MatwsError =>
  e instanceof MatwsError && (e.status === 0 || (e.status >= 400 && !DATA_ERRORS.includes(e.status)));

/** Time limits for all attempts of a request together. */
export const CHECK_BUDGET_MS = 15_000;
export const RUN_BUDGET_MS = 30_000;

export interface Attempt {
  /** 1 = first attempt */
  attempt: number;
  attempts: number;
  /** When the request is given up, shared by all attempts (ms since the epoch). */
  deadline: number;
}
/** Called before each attempt, to show what is being waited for. */
export type OnAttempt = (attempt: Attempt) => void;
const ATTEMPTS = 3;

/** `budgetMs` covers all attempts together, so a service that hangs cannot keep the user waiting several times over. */
async function post(base: string, path: string, body: unknown, budgetMs: number, onAttempt?: OnAttempt): Promise<unknown> {
  const deadline = Date.now() + budgetMs;
  let lastErr: MatwsError | null = null;
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const pause = 1500 * attempt;
    if (Date.now() + pause >= deadline) break;
    if (pause) await new Promise((r) => setTimeout(r, pause));
    onAttempt?.({ attempt: attempt + 1, attempts: ATTEMPTS, deadline });
    try {
      const res = await fetch(new URL(path, base), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        signal: AbortSignal.timeout(Math.max(1, deadline - Date.now())),
      });
      if (res.ok) return await res.json();
      lastErr = new MatwsError(`MATWA responded with HTTP ${res.status}`, res.status);
      if (res.status < 500) break;
    } catch (e) {
      lastErr = new MatwsError((e as Error).name === 'TimeoutError' ? 'MATWA did not respond in time' : 'MATWA is not reachable', 0);
    }
  }
  throw lastErr ?? new MatwsError('MATWA request failed', 0);
}

export async function checkInstance(base: string, text: string, onAttempt?: OnAttempt, budgetMs = CHECK_BUDGET_MS): Promise<Record<string, string>> {
  const res = (await post(base, 'check-file', { problemClass: MATWS_PROBLEM_CLASS, fileContents: encodeInstance(text) }, budgetMs, onAttempt)) as {
    status: string;
    statusText: string | null;
    availableAlgs: Record<string, string>;
  };
  if (res.status !== 'success') throw new MatwsError(res.statusText ?? 'MATWA rejected the instance', 200);
  return res.availableAlgs;
}

export async function runAlgorithm(base: string, algorithm: string, text: string, onAttempt?: OnAttempt, budgetMs = RUN_BUDGET_MS): Promise<unknown> {
  return post(base, 'run-algorithms', { problemClass: MATWS_PROBLEM_CLASS, algorithms: algorithm, fileContents: [encodeInstance(text)] }, budgetMs, onAttempt);
}
