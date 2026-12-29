import { blobUrls, pendingUrls, removeImages } from './markdownImages';
import { newSurveyForm, type SurveyForm } from './surveyForm';

/**
 * Draft of the "New survey" page, kept in this browser until the survey is created or the draft is discarded. The privacy
 * page says what is in it (legal.ts, section 8). Not in it: the access codes and the creation key, because others may use
 * the same computer, and files and pasted images, because they are too large.
 *
 * Every tab has a draft of its own. A new tab continues one that no other tab has open, for example after the browser was closed.
 */
const PREFIX = 'draft-new-survey:';
/** The draft of this tab (sessionStorage), to find it again after a reload. */
const TAB = 'draft-new-survey';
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

/** Images that exist only on this page: held back until the survey exists, or still being prepared. */
const localImages = (md: string) => [...blobUrls(md), ...pendingUrls(md)];
const text = (md: string) => removeImages(md, localImages(md));

type Stored = { savedAt?: number; form: Partial<SurveyForm>; options: Partial<DraftOption>[]; filesMissing?: boolean };

/** The draft of this tab. `close` leaves it to other tabs. */
export class DraftSlot {
  constructor(
    readonly id: string,
    readonly close: () => void,
  ) {}

  /** Keeps the draft; an empty form keeps none. */
  save({ form, options, filesMissing }: SurveyDraft) {
    try {
      const filled = options.some((o) => o.title.trim() || o.descriptionMd.trim());
      if (!form.title.trim() && !form.descriptionMd.trim() && !filled) return this.clear();
      const images = [form, ...options].some((x) => localImages(x.descriptionMd).length);
      localStorage.setItem(
        PREFIX + this.id,
        JSON.stringify({
          savedAt: Date.now(),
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
  load(): SurveyDraft | null {
    const d = read(this.id);
    if (!d) return null;
    const fresh = newSurveyForm();
    const kept = Object.fromEntries(FIELDS.filter((k) => typeof d.form[k] === typeof fresh[k]).map((k) => [k, d.form[k]]));
    const form: SurveyForm = { ...fresh, ...kept };
    if (form.expiryDate <= new Date().toISOString().slice(0, 10)) form.expiryDate = fresh.expiryDate;
    return {
      form,
      options: d.options.map((o) => ({ title: String(o?.title ?? ''), descriptionMd: String(o?.descriptionMd ?? ''), capacity: Number(o?.capacity ?? 1) })),
      filesMissing: d.filesMissing === true,
    };
  }

  clear() {
    try {
      localStorage.removeItem(PREFIX + this.id);
    } catch {
      /* blocked: there is none */
    }
  }
}

function read(id: string): Stored | null {
  try {
    const d = JSON.parse(localStorage.getItem(PREFIX + id) ?? 'null') as Stored | null;
    return d?.form && Array.isArray(d.options) ? d : null;
  } catch {
    return null;
  }
}

/** This tab's draft first, then the others, newest first. */
function storedIds(own: string | null): string[] {
  try {
    const ids = Object.keys(localStorage).filter((k) => k.startsWith(PREFIX)).map((k) => k.slice(PREFIX.length));
    const age = new Map(ids.map((id) => [id, id === own ? Infinity : (read(id)?.savedAt ?? 0)]));
    return ids.filter((id) => read(id)).sort((a, b) => age.get(b)! - age.get(a)!);
  } catch {
    return [];
  }
}

/** Marks a draft as open in this tab; the browser ends that by itself when the tab is closed. Null: another tab has it open. */
function hold(id: string, wait: boolean): Promise<(() => void) | null> {
  // Without a secure connection there are no locks: then tabs can share a draft.
  if (!navigator.locks) return Promise.resolve(() => {});
  return new Promise((resolve) => {
    navigator.locks
      .request(PREFIX + id, wait ? { signal: AbortSignal.timeout(500) } : { ifAvailable: true }, (lock) => {
        if (lock) return new Promise<void>((free) => resolve(free));
        resolve(null);
      })
      .catch(() => resolve(null));
  });
}

/** The draft to continue in this tab, or a new empty one. */
export async function openDraft(): Promise<DraftSlot> {
  let own: string | null = null;
  try {
    own = sessionStorage.getItem(TAB);
  } catch {
    /* blocked */
  }
  // After a reload the page before may still be closing: wait a moment for this tab's own draft.
  for (const id of storedIds(own)) {
    const free = await hold(id, id === own);
    if (free) return slot(id, free);
  }
  const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return slot(id, (await hold(id, false)) ?? (() => {}));
}

function slot(id: string, free: () => void) {
  try {
    sessionStorage.setItem(TAB, id);
  } catch {
    /* blocked: after a reload the newest draft comes back */
  }
  return new DraftSlot(id, free);
}
