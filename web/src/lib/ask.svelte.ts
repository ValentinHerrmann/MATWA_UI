import { Action } from './action.svelte';

/**
 * Questions in the page instead of confirm() and prompt(): browsers can suppress those, and a button that relies on them
 * then does nothing at all. AskDialog.svelte, mounted once in the root layout, shows the question.
 */
export interface Question {
  title: string;
  text?: string;
  /** Label of the button that goes ahead. */
  action: string;
  /** The action destroys something: red button. */
  danger?: boolean;
  /** Asks for a text as well; `run` receives it trimmed. */
  input?: { label: string; value: string };
  /** The work itself. The dialog stays open meanwhile, and shows the error if it fails, so it can be retried. */
  run?: (value: string) => Promise<unknown>;
  /** Special error messages, see Action.run. */
  describe?: (e: unknown) => string | null | undefined;
}

class Asker {
  open = $state(false);
  value = $state('');
  question = $state.raw<Question | null>(null);
  readonly act = new Action();
  private resolve: ((ok: boolean) => void) | null = null;

  ask(q: Question): Promise<boolean> {
    this.finish(false);
    this.question = q;
    this.value = q.input?.value ?? '';
    this.act.error = null;
    this.open = true;
    return new Promise((resolve) => (this.resolve = resolve));
  }

  async submit() {
    const q = this.question;
    if (!q || this.act.busy) return;
    const value = this.value.trim();
    if (q.input && !value) return;
    if (!q.run || (await this.act.run(() => q.run!(value), q.describe))) this.finish(true);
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
