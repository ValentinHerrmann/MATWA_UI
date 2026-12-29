import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DraftSlot, openDraft, type SurveyDraft } from '../src/lib/surveyDraft';
import { placeholder } from '../src/lib/markdownImages';
import { newSurveyForm } from '../src/lib/surveyForm';

const slot = new DraftSlot('a', () => {});
const saveSurveyDraft = (d: SurveyDraft) => slot.save(d);
const loadSurveyDraft = () => slot.load();
const option = (title = '', descriptionMd = '') => ({ title, descriptionMd, capacity: 3 });

describe('draft of a new survey', () => {
  beforeEach(() => localStorage.clear());

  it('comes back as it was, but with new codes', () => {
    const form = { ...newSurveyForm(), title: 'Class 9b', maxRank: 5, resultsMode: 'private' as const };
    saveSurveyDraft({ form, options: [option('Robotics', 'Bring *tools*')], filesMissing: false });
    const d = loadSurveyDraft()!;
    expect({ ...d.form, accessCode: '', resultsCode: '' }).toEqual({ ...form, accessCode: '', resultsCode: '' });
    expect(d.options).toEqual([option('Robotics', 'Bring *tools*')]);
    expect(d.filesMissing).toBe(false);
    expect(d.form.accessCode).not.toBe(form.accessCode);
  });

  it('never stores the codes', () => {
    const form = { ...newSurveyForm(), title: 'x', accessCode: 'SECRET-A', resultsCode: 'SECRET-B' };
    saveSurveyDraft({ form, options: [], filesMissing: false });
    expect(JSON.stringify({ ...localStorage })).toContain('"title');
    expect(JSON.stringify({ ...localStorage })).not.toContain('SECRET');
  });

  it('leaves out pasted images and says so', () => {
    saveSurveyDraft({ form: { ...newSurveyForm(), title: 'x' }, options: [option('A', 'See ![Plan](blob:http://x/1)')], filesMissing: false });
    const d = loadSurveyDraft()!;
    expect(d.options[0]!.descriptionMd).toBe('See ');
    expect(d.filesMissing).toBe(true);
  });

  it('leaves out an image that is still being prepared, and says so', () => {
    const md = `Before\n${placeholder('Photo')}\nAfter`;
    saveSurveyDraft({ form: { ...newSurveyForm(), title: 'x', descriptionMd: md }, options: [], filesMissing: false });
    const d = loadSurveyDraft()!;
    expect(d.form.descriptionMd).toBe('Before\nAfter');
    expect(d.filesMissing).toBe(true);
  });

  it('keeps nothing for an empty form, and replaces a deletion date that has passed', () => {
    saveSurveyDraft({ form: { ...newSurveyForm(), title: 'x', expiryDate: '2020-01-01' }, options: [], filesMissing: false });
    expect(loadSurveyDraft()!.form.expiryDate > '2020-01-01').toBe(true);
    saveSurveyDraft({ form: newSurveyForm(), options: [option()], filesMissing: false });
    expect(loadSurveyDraft()).toBeNull();
  });

  it('ignores a broken draft', () => {
    localStorage.setItem('draft-new-survey:a', '{"form":');
    expect(loadSurveyDraft()).toBeNull();
  });
});

/** Web Locks as far as they are used here; `held` is shared by all tabs. */
function fakeLocks(held: Set<string>) {
  return {
    async request(name: string, opts: { ifAvailable?: boolean; signal?: AbortSignal }, fn: (lock: object | null) => unknown) {
      while (held.has(name)) {
        if (opts.ifAvailable) return fn(null);
        if (opts.signal?.aborted) throw opts.signal.reason;
        await new Promise((r) => setTimeout(r, 5));
      }
      held.add(name);
      try {
        return await fn({});
      } finally {
        held.delete(name);
      }
    },
  };
}

describe('drafts in several tabs', () => {
  const draft = (title: string): SurveyDraft => ({ form: { ...newSurveyForm(), title }, options: [], filesMissing: false });
  /** Opens a draft as a tab with this sessionStorage content; returns it with the tab's id. */
  const inTab = async (id: string | null) => {
    sessionStorage.clear();
    if (id) sessionStorage.setItem('draft-new-survey', id);
    return openDraft();
  };
  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal('navigator', { locks: fakeLocks(new Set()) });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('a second tab starts empty and leaves the first draft alone', async () => {
    const a = await inTab(null);
    a.save(draft('A'));
    const b = await inTab(null);
    expect(b.load()).toBeNull();
    b.save(draft('B'));
    expect(a.load()!.form.title).toBe('A');
    b.clear();
    expect(a.load()!.form.title).toBe('A');
  });

  it('a reload brings back the tab\'s own draft, also while the page before is still closing', async () => {
    const a = await inTab(null);
    a.save(draft('A'));
    const b = await inTab(null);
    b.save(draft('B'));
    setTimeout(a.close, 30);
    const again = await inTab(a.id);
    expect(again.load()!.form.title).toBe('A');
  });

  it('a new tab continues the draft of a closed one, but a duplicated tab does not share it', async () => {
    const a = await inTab(null);
    a.save(draft('A'));
    const copy = await inTab(a.id);
    expect(copy.load()).toBeNull();
    a.close();
    await Promise.resolve();
    expect((await inTab(null)).load()!.form.title).toBe('A');
  });
});
