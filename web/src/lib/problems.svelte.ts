import { MAX_CAPACITY, MAX_PROJECTS } from '@matwa/shared';
import { toButton } from './check.svelte';
import { t } from './i18n/index.svelte';
import { maxExpiryDate, surveyPayload, type SurveyForm } from './surveyForm';

/** What is wrong, and the fields it is about. The message stands below the first one. */
export interface Problem {
  text: string;
  fields: string[];
}

export const titleProblem = (f: SurveyForm): Problem | null => (f.title.trim() ? null : { text: t('create.titleMissing'), fields: ['title'] });

export function rulesProblem(f: SurveyForm): Problem | null {
  const [min, max] = [Number(f.minRank), Number(f.maxRank)];
  if (!Number.isInteger(min) || !Number.isInteger(max) || min < 1 || min > max) return { text: t('create.badRanks'), fields: ['minRank', 'maxRank'] };
  if (max > MAX_PROJECTS) return { text: t('create.tooManyRanks', { max: MAX_PROJECTS }), fields: ['maxRank'] };
  const short = [...(f.accessCode.trim().length < 6 ? ['accessCode'] : []), ...(f.resultsMode === 'code' && f.resultsCode.trim().length < 6 ? ['resultsCode'] : [])];
  if (short.length) return { text: t('create.badCode'), fields: short };
  try {
    surveyPayload(f);
  } catch {
    return { text: t('create.badDate'), fields: f.expiryDate ? ['closesAt', 'expiresAt'] : ['expiresAt'] };
  }
  // surveyPayload would shorten it without a word.
  if (f.expiryDate > maxExpiryDate(f.timezone)) return { text: t('create.expiryTooLate'), fields: ['expiresAt'] };
  return null;
}

/** The fields with a place for a message below them; any other problem needs a general one. */
export const hasNote = (field: string) => /^(title|minRank|maxRank|closesAt|expiresAt|accessCode|resultsCode|projects\.\d+\.capacity)$/.test(field);

export const validPlaces = (n: unknown) => Number.isInteger(n) && Number(n) >= 1 && Number(n) <= MAX_CAPACITY;

/**
 * Checks a form with rules that span several fields: when one of them is left, and before saving. Goes on the form as
 * `onfocusout={problems.blur} oninput={problems.clear}`; its fields are named by `data-field`.
 */
export class Problems {
  current = $state.raw<Problem | null>(null);
  constructor(private readonly test: () => Problem | null) {}

  has = (field: string) => !!this.current?.fields.some((p) => p === field || p.startsWith(field + '.'));
  note = (field: string) => (this.current?.fields[0] === field ? this.current.text : null);

  blur = (e: FocusEvent) => {
    const el = e.target as HTMLElement;
    const field = el.dataset.field;
    const to = (e.relatedTarget as HTMLElement | null)?.dataset?.field;
    if (!field || toButton(e)) return;
    // See Check.blur. Someone going from the minimum to the maximum is about to put both right.
    setTimeout(() => {
      const p = document.activeElement === el ? null : this.test();
      if (p?.fields.includes(field) && !(to && p.fields.includes(to))) this.current = p;
    }, 150);
  };
  clear = () => {
    this.current = null;
  };
}

/** After a button changed a field, so that its message goes away as if it had been typed. */
export const changed = (e: Event) => e.currentTarget?.dispatchEvent(new Event('input', { bubbles: true }));
