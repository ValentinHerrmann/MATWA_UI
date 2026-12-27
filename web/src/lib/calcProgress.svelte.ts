import type { RankProfile } from '@matwa/shared';

/** `prepare` collects the answers, `solver` loads the solver, `browser` runs it. */
export type StepId = 'prepare' | 'solver' | 'browser';
export type ProgressStatus = 'waiting' | 'running' | 'done' | 'failed' | 'skipped';

/** How many people got which choice; `random`: how many of the unranked asked for a random option. */
export interface VariantResult extends RankProfile {
  random: number;
}
interface Timed {
  status: ProgressStatus;
  startedAt: number | null;
  endedAt: number | null;
}
export interface ProgressStep extends Timed {
  id: StepId;
}
export interface ProgressVariant extends Timed {
  step: StepId;
  algorithm: string;
  profile: VariantResult | null;
}

const timed = (status: ProgressStatus): Timed => ({ status, startedAt: status === 'running' ? Date.now() : null, endedAt: null });

/** What a calculation is doing, for display only. Times come from timestamps; the ticker just refreshes `now`. */
export class CalcProgress {
  steps = $state<ProgressStep[]>([]);
  variants = $state<ProgressVariant[]>([]);
  size = $state<{ people: number; options: number } | null>(null);
  startedAt = $state<number | null>(null);
  endedAt = $state<number | null>(null);
  failed = $state(false);
  /** Open while calculating and after a failure, folded after a success; the teacher can toggle it. */
  expanded = $state(false);
  now = $state(0);
  #timer: ReturnType<typeof setInterval> | undefined;

  get running() {
    return this.startedAt !== null && this.endedAt === null;
  }

  start() {
    this.stopTicker();
    this.steps = [];
    this.variants = [];
    this.size = null;
    this.failed = false;
    this.endedAt = null;
    this.startedAt = this.now = Date.now();
    this.expanded = true;
    this.#timer = setInterval(() => (this.now = Date.now()), 250);
  }

  /** Ends the calculation. Whatever was still going on when it failed is marked as failed. */
  finish(ok: boolean) {
    this.stopTicker();
    this.endedAt = this.now = Date.now();
    for (const x of [...this.steps, ...this.variants]) {
      if (x.status === 'running') this.#end(x, ok ? 'done' : 'failed');
      else if (x.status === 'waiting') x.status = 'skipped';
    }
    this.failed = !ok;
    this.expanded = !ok;
  }

  stopTicker() {
    clearInterval(this.#timer);
    this.#timer = undefined;
  }

  beginStep(id: StepId, algorithms: readonly string[] = []) {
    this.steps.push({ id, ...timed('running') });
    this.variants.push(...algorithms.map((algorithm) => ({ step: id, algorithm, profile: null, ...timed('waiting') })));
  }

  endStep(id: StepId, status: 'done' | 'failed' = 'done') {
    const step = this.steps.find((s) => s.id === id);
    if (!step) return;
    this.#end(step, status);
  }

  beginVariant(algorithm: string) {
    const v = this.#variant(algorithm);
    if (v) Object.assign(v, timed('running'));
  }

  endVariant(algorithm: string, profile: VariantResult | null) {
    const v = this.#variant(algorithm);
    if (!v) return;
    v.profile = profile;
    this.#end(v, profile ? 'done' : 'failed');
  }

  of(step: StepId) {
    return this.variants.filter((v) => v.step === step);
  }

  /** Whole seconds a step, a variant or everything has taken so far. */
  seconds(x: { startedAt: number | null; endedAt: number | null }): number {
    return x.startedAt === null ? 0 : Math.max(0, Math.floor(((x.endedAt ?? this.now) - x.startedAt) / 1000));
  }

  #variant(algorithm: string) {
    return this.variants.find((v) => v.algorithm === algorithm);
  }
  #end(x: Timed, status: ProgressStatus) {
    x.status = status;
    x.endedAt = Date.now();
  }
}
