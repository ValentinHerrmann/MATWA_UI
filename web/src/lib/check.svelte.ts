import { tick } from 'svelte';

/** The person is on their way to a button. A message appearing now would move that button away under the pointer. */
export const toButton = (e: FocusEvent) => e.relatedTarget instanceof HTMLElement && !!e.relatedTarget.closest('button, a, summary');

/**
 * Checks one field when the person leaves it, and not while they are still typing:
 *
 *   const title = new Check(() => (f.title.trim() ? null : t('create.titleMissing')));
 *   <input id="x" onblur={title.blur} oninput={title.clear} aria-invalid={!!title.error} />  <FieldError text={title.error} id="x" />
 *   if (!title.passes('x')) return;   // on submit: shows the message and goes to the field
 */
export class Check {
  error = $state<string | null>(null);
  constructor(private readonly test: () => string | null) {}

  blur = (e: FocusEvent) => {
    if (toButton(e)) return;
    const field = e.target;
    // Safari does not report buttons as the next target: let a click finish first.
    setTimeout(() => {
      if (document.activeElement !== field) this.error = this.test();
    }, 150);
  };
  clear = () => {
    this.error = null;
  };
  passes(id: string): boolean {
    this.error = this.test();
    if (this.error) void tick().then(() => document.getElementById(id)?.focus());
    return !this.error;
  }
}
