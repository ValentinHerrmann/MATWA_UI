import { describe, expect, it } from 'vitest';
import { hasNote, rulesProblem } from '../src/lib/problems.svelte';
import { maxExpiryDate, newSurveyForm } from '../src/lib/surveyForm';

const fields = (change: object) => rulesProblem({ ...newSurveyForm(), ...change })?.fields ?? null;

describe('rules of a survey', () => {
  it('accepts a new form and the latest possible deletion date', () => {
    expect(fields({})).toBeNull();
    expect(fields({ expiryDate: maxExpiryDate(newSurveyForm().timezone) })).toBeNull();
  });
  it('finds a deletion date that would be shortened', () => {
    expect(fields({ expiryDate: `${new Date().getFullYear() + 3}-01-01` })).toEqual(['expiresAt']);
  });
  it('has the same limit for the number of choices as the server', () => {
    expect(fields({ maxRank: 200 })).toBeNull();
    expect(fields({ maxRank: 500 })).toEqual(['maxRank']);
    expect(fields({ minRank: 4 })).toEqual(['minRank', 'maxRank']);
  });
  it('knows which fields can show a message', () => {
    expect(['title', 'maxRank', 'projects.3.capacity'].every(hasNote)).toBe(true);
    expect(['descriptionMd', 'timezone', 'projects.3.title'].some(hasNote)).toBe(false);
  });
});
