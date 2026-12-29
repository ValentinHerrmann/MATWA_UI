import { blobUrls, removeImages } from './markdownImages';
import { newSurveyForm, type SurveyForm } from './surveyForm';

/**
 * Draft of the "New survey" page, kept in this browser until the survey is created or the draft is discarded. The privacy
 * page says what is in it (legal.ts, section 8). Not in it: the access codes and the creation key, because others may use
 * the same computer, and files and pasted images, because they are too large.
 */
const KEY = 'draft-new-survey';
const FIELDS = ['title', 'descriptionMd', 'minRank', 'maxRank', 'commentEnabled', 'randomEnabled', 'timezone', 'deadline', 'expiryDate', 'resultsMode'] as const;

export interface DraftOption {
  title: string;
  descriptionMd: string;
  capacity: number;
}
export interface SurveyDraft {
  form: SurveyForm;
  options: DraftOption[];
  /** There were files or pasted images, which have to be added again. */
  filesMissing: boolean;
}

const text = (md: string) => removeImages(md, blobUrls(md));

/** Keeps the draft; an empty form keeps none. */
export function saveSurveyDraft({ form, options, filesMissing }: SurveyDraft) {
  try {
    const filled = options.some((o) => o.title.trim() || o.descriptionMd.trim());
    if (!form.title.trim() && !form.descriptionMd.trim() && !filled) return clearSurveyDraft();
    const images = [form, ...options].some((x) => blobUrls(x.descriptionMd).length);
    localStorage.setItem(
      KEY,
      JSON.stringify({
        form: { ...Object.fromEntries(FIELDS.map((k) => [k, form[k]])), descriptionMd: text(form.descriptionMd) },
        options: options.map((o) => ({ title: o.title, descriptionMd: text(o.descriptionMd), capacity: o.capacity })),
        filesMissing: filesMissing || images,
      }),
    );
  } catch {
    /* storage full or blocked: go on without a draft */
  }
}

/** The kept draft with new access codes, or null. Values that no longer fit are left at their default. */
export function loadSurveyDraft(): SurveyDraft | null {
  try {
    const d = JSON.parse(localStorage.getItem(KEY) ?? 'null') as { form: Partial<SurveyForm>; options: Partial<DraftOption>[]; filesMissing?: boolean } | null;
    if (!d?.form || !Array.isArray(d.options)) return null;
    const fresh = newSurveyForm();
    const kept = Object.fromEntries(FIELDS.filter((k) => typeof d.form[k] === typeof fresh[k]).map((k) => [k, d.form[k]]));
    const form: SurveyForm = { ...fresh, ...kept };
    if (form.expiryDate <= new Date().toISOString().slice(0, 10)) form.expiryDate = fresh.expiryDate;
    return {
      form,
      options: d.options.map((o) => ({ title: String(o.title ?? ''), descriptionMd: String(o.descriptionMd ?? ''), capacity: Number(o.capacity ?? 1) })),
      filesMissing: d.filesMissing === true,
    };
  } catch {
    return null;
  }
}

export function clearSurveyDraft() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* blocked: there is none */
  }
}
