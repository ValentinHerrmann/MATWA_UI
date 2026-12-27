import { describe, expect, it } from 'vitest';
import { compareWithList, nameSimilarity, readNames, suggestName } from '../src/lib/missingStudents';

const subs = (...names: string[]) => names.map((name, i) => ({ id: i + 1, name }));

describe('readNames', () => {
  it('reads one name per line, skips blank lines and reports duplicates', () => {
    const r = readNames('Ada Lovelace\r\n\r\n  Alan   Turing \nada lovelace\nADA LOVELACE\n');
    expect(r).toEqual({ names: ['Ada Lovelace', 'Alan Turing'], duplicates: ['ada lovelace'], invalid: [], guessedOrder: false });
  });
  it('turns "Last, First" around, also with a name column header', () => {
    expect(readNames('Lovelace, Ada\nTuring, Alan').names).toEqual(['Ada Lovelace', 'Alan Turing']);
    expect(readNames('Name;Gruppe\nLovelace, Ada;1').names).toEqual(['Ada Lovelace']);
    expect(readNames('Ada Lovelace\nTuring, Alan').names).toEqual(['Ada Lovelace', 'Alan Turing']);
  });
  it('uses first and last name columns from a header', () => {
    expect(readNames('Nachname\tVorname\tE-Mail\nLovelace\tAda\tada@example.org').names).toEqual(['Ada Lovelace']);
  });
  it('guesses the name columns without a header and lets the caller change the order', () => {
    const text = '12345\tLovelace\tAda\tada@example.org\n12346\tTuring\tAlan\talan@example.org';
    expect(readNames(text)).toMatchObject({ names: ['Lovelace Ada', 'Turing Alan'], guessedOrder: true });
    expect(readNames(text, true).names).toEqual(['Ada Lovelace', 'Alan Turing']);
  });
  it('reports names that are too long and ignores empty input', () => {
    expect(readNames(`${'x'.repeat(101)}\nOk`)).toMatchObject({ names: ['Ok'], invalid: ['x'.repeat(101)] });
    expect(readNames('  \n').names).toEqual([]);
  });
});

describe('compareWithList', () => {
  it('matches equal names, reordered parts and umlaut spellings', () => {
    const c = compareWithList(['Max Müller', 'Ada Lovelace', 'Zoë Kravitz', 'Alan Turing'], subs('ada  LOVELACE', 'Mueller Max', 'Zoe Kravitz', 'Grace Hopper'));
    expect(c.matched.map((m) => [m.sub.name, m.name])).toEqual([
      ['ada  LOVELACE', 'Ada Lovelace'],
      ['Mueller Max', 'Max Müller'],
      ['Zoe Kravitz', 'Zoë Kravitz'],
    ]);
    expect(c.unmatched.map((s) => s.name)).toEqual(['Grace Hopper']);
    expect(c.missing).toEqual(['Alan Turing']);
  });
  it('leaves ambiguous names to the teacher', () => {
    const one = compareWithList(['Paul Simon', 'Simon Paul'], subs('Simon, Paul'));
    expect(one.unmatched).toHaveLength(1);
    expect(one.missing).toEqual(['Paul Simon', 'Simon Paul']);
    const two = compareWithList(['Paul Simon'], subs('Simon, Paul', 'Simon  -Paul'));
    expect(two.unmatched).toHaveLength(2);
    expect(two.missing).toEqual(['Paul Simon']);
  });
  it('an exact match wins over the same parts in another order', () => {
    const c = compareWithList(['Paul Simon', 'Simon Paul'], subs('Paul Simon'));
    expect(c.matched).toEqual([{ sub: { id: 1, name: 'Paul Simon' }, name: 'Paul Simon' }]);
    expect(c.missing).toEqual(['Simon Paul']);
  });
});

describe('suggestName', () => {
  const missing = ['Max Mustermann', 'Erika Musterfrau', 'Jean-Luc Picard'];
  it('suggests shortened and misspelled names', () => {
    expect(suggestName('Max M.', missing)).toBe('Max Mustermann');
    expect(suggestName('Erika', missing)).toBe('Erika Musterfrau');
    expect(suggestName('Max Musterman', missing)).toBe('Max Mustermann');
    expect(suggestName('Jean Picard', missing)).toBe('Jean-Luc Picard');
  });
  it('suggests nothing for strangers or when two are equally close', () => {
    expect(suggestName('Grace Hopper', missing)).toBeNull();
    expect(suggestName('Max M.', [...missing, 'Max Meier'])).toBeNull();
    expect(suggestName('M', missing)).toBeNull();
    expect(suggestName('???', missing)).toBeNull();
  });
  it('is symmetric', () => {
    expect(nameSimilarity('Max M.', 'Max Mustermann')).toBe(nameSimilarity('Max Mustermann', 'Max M.'));
  });
});
