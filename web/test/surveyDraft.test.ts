import { beforeEach, describe, expect, it } from 'vitest';
import { clearSurveyDraft, loadSurveyDraft, saveSurveyDraft } from '../src/lib/surveyDraft';
import { newSurveyForm } from '../src/lib/surveyForm';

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

  it('keeps nothing for an empty form, and replaces a deletion date that has passed', () => {
    saveSurveyDraft({ form: { ...newSurveyForm(), title: 'x', expiryDate: '2020-01-01' }, options: [], filesMissing: false });
    expect(loadSurveyDraft()!.form.expiryDate > '2020-01-01').toBe(true);
    saveSurveyDraft({ form: newSurveyForm(), options: [option()], filesMissing: false });
    expect(loadSurveyDraft()).toBeNull();
  });

  it('ignores a broken draft', () => {
    localStorage.setItem('draft-new-survey', '{"form":');
    expect(loadSurveyDraft()).toBeNull();
    clearSurveyDraft();
  });
});
