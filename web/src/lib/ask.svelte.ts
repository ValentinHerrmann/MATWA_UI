import { Action } from './action.svelte';

/**
 * Questions in the page instead of confirm(): browsers can suppress those, and a button that relies on them
 * then does nothing at all. AskDialog.svelte, mounted once in the root layout, shows the question.
 */
export interface Question {
  title: string;
  text?: string;
  /** Label of the button that goes ahead. */
  action: string;
  /** The action destroys something: red button. */
  danger?: boolean;
  /** The work itself. The dialog stays open meanwhile, and shows the error if it fails, so it can be retried. */
  run?: () => Promise<unknown>;
  /** Special error messages, see Action.run. */
  describe?: (e: unknown) => string | null | undefined;
}

class Asker {
  open = $state(false);
  question = $state.raw<Question | null>(null);
  readonly act = new Action();
  private resolve: ((ok: boolean) => void) | null = null;

  ask(q: Question): Promise<boolean> {
    this.finish(false);
    this.question = q;
    this.act.error = null;
    this.open = true;
    return new Promise((resolve) => (this.resolve = resolve));
  }

  async submit() {
    const q = this.question;
    if (!q || this.act.busy) return;
    if (!q.run || (await this.act.run(() => q.run!(), q.describe))) this.finish(true);
    else this.open = true; // closed while it was still working: the error must not get lost
  }

  /** The dialog was closed. Work that is already running decides the answer itself. */
  closed() {
    if (!this.act.busy) this.finish(false);
  }

  private finish(ok: boolean) {
    const resolve = this.resolve;
    this.resolve = null;
    this.open = false;
    this.question = null;
    resolve?.(ok);
  }
}

export const asker = new Asker();

/** Resolves to true once the person confirmed and `run`, if given, succeeded; to false if they cancelled. */
export const ask = (q: Question): Promise<boolean> => asker.ask(q);
