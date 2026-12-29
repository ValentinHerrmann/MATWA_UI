import { pushState } from '$app/navigation';
import { page } from '$app/state';

/** For the button that goes on: the second click of a double click must not land on the next step, which may submit. */
export const ignoreDoubleClick = (e: MouseEvent) => {
  if (e.detail > 1) e.preventDefault();
};

/**
 * Steps of a guided form. The step lives in the browser history, so Back goes one step back and keeps the input. After a
 * reload the form starts at the first step again.
 */
export class Wizard {
  /** Furthest step reached so far: earlier ones can be opened directly. */
  reached = $state(0);
  /** The step was opened with "Change" on the last page: going on leads back there. */
  returning = $state(false);
  readonly step = $derived.by(() => Math.min(page.state.step ?? 0, this.reached));

  constructor(readonly count: number) {}

  get last() {
    return this.step === this.count - 1;
  }

  go(step: number, opts: { returning?: boolean } = {}) {
    this.returning = opts.returning ?? false;
    this.reached = Math.max(this.reached, step);
    // The whole address: an empty one would drop the key after the #.
    if (step !== this.step) pushState(window.location.href, { step });
  }

  /** Starts over at the first step, with the later ones closed again. */
  restart() {
    this.go(0);
    this.reached = 0;
  }

  next() {
    this.go(this.returning ? this.count - 1 : this.step + 1);
  }
}
