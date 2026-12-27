// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { AllocationDto, ProjectDto, SubmissionDto } from '@matwa/shared';
import {
  allocationByProjectTable,
  allocationLines,
  allocationTable,
  allocationText,
  answersTable,
  answersText,
  demandStats,
  demandTable,
  fileStem,
  optionsCsv,
  toDelimited,
} from '../src/lib/exporters';
import { buildRows, guessColumns, parseTable } from '../src/lib/answerImport';
import { de } from '../src/lib/i18n/de';

const t = (k: keyof typeof de, p: Record<string, string | number> = {}) => de[k].replace(/\{(\w+)\}/g, (_, x: string) => String(p[x]));
const proj = (id: number, title: string, capacity = 2, withdrawn = false): ProjectDto => ({ id, position: id, title, descriptionMd: '', capacity, withdrawn });
const projects = [proj(1, 'Alpha'), proj(2, 'Beta', 1), proj(3, 'Gamma', 1, true)];
const sub = (id: number, name: string, ranking: (number | null)[], comment: string | null = null): SubmissionDto => ({
  id, name, ranking, removed: [], comment, locked: true, source: 'student', createdAt: 0, updatedAt: 0,
});
const subs = [sub(1, 'Zoe', [2, 1]), sub(2, 'adam', [1], '=cmd'), sub(3, 'Ben', [1, 2, 3])];

describe('exporters', () => {
  it('writes Excel-friendly CSV and TSV and neutralises formulas', () => {
    expect(toDelimited([['a;b', '=1+1'], ['x"y', 'z']], 'csv')).toBe('﻿"a;b";\'=1+1\r\n"x""y";z\r\n');
    expect(toDelimited([['a\tb', 'c\nd']], 'tsv')).toBe('﻿a b\tc d\r\n');
  });

  it('exports answers sorted by name and re-imports them', () => {
    const table = answersTable(subs, projects, t, () => 'D');
    expect(table[0]).toEqual(['Name', 'Kommentar', '1. Wahl', '2. Wahl', '3. Wahl', 'Abgegeben']);
    expect(table.slice(1).map((r) => r[0])).toEqual(['adam', 'Ben', 'Zoe']);
    const { rows } = parseTable(toDelimited(table, 'csv'));
    const back = buildRows(rows, guessColumns(rows), { projects, existing: new Set(), overwrite: false, minRank: 1, maxRank: 3 });
    expect(back.map((r) => [r.name, r.ranking, r.comment])).toEqual([
      ['adam', [1], '=cmd'], // the export's formula guard is removed again on import
      ['Ben', [1, 2, 3], null],
      ['Zoe', [2, 1], null],
    ]);
    expect(answersText('S', subs, projects, t)).toContain('Ben\r\n  1. Alpha\r\n  2. Beta\r\n  3. Gamma');
  });

  it('keeps empty ranks in the export, the re-import and the demand', () => {
    const gap = [sub(1, 'Ada', [null, 2, null, 1])];
    const table = answersTable(gap, projects, t, () => 'D');
    expect(table[1]).toEqual(['Ada', '', '', 'Beta', '', 'Alpha', 'D']);
    const { rows } = parseTable(toDelimited(table, 'csv'));
    const [back] = buildRows(rows, guessColumns(rows), { projects, existing: new Set(), overwrite: false, minRank: 2, maxRank: 2 });
    expect(back).toMatchObject({ ranking: [null, 2, null, 1], status: 'warn', issues: [{ code: 'gap' }] });
    expect(answersText('S', gap, projects, t)).toContain('Ada\r\n  1. –\r\n  2. Beta\r\n  3. –\r\n  4. Alpha');
    expect(demandStats(gap, projects).map((r) => [r.byRank, r.any])).toEqual([[[0, 0, 0, 1], 1], [[0, 1, 0, 0], 1], [[0, 0, 0, 0], 0]]);
  });

  it('ignores blank spare columns in an import', () => {
    const opts = { projects, existing: new Set<string>(), overwrite: false, minRank: 1, maxRank: 3 };
    const read = (text: string) => {
      const { rows } = parseTable(text);
      return buildRows(rows, guessColumns(rows), opts).map((r) => [r.ranking, r.status]);
    };
    expect(read('Name;Group;First;Second\nAda;;Alpha;Beta\nBen;;Beta;')).toEqual([[[1, 2], 'ok'], [[2], 'ok']]);
    expect(read('Ada;;Alpha;Beta\nBen;;Beta;Alpha')).toEqual([[[1, 2], 'ok'], [[2, 1], 'ok']]);
    // One row with a blank cell only: a gap, and the teacher is told.
    expect(read('Name;First;Second\nAda;;Alpha\nBen;Beta;')).toEqual([[[null, 1], 'warn'], [[2], 'ok']]);
  });

  it('computes demand per rank', () => {
    const d = demandStats(subs, projects);
    expect(d.map((r) => [r.title, r.byRank, r.any])).toEqual([
      ['Alpha', [2, 1, 0], 3],
      ['Beta', [1, 1, 0], 2],
      ['Gamma', [0, 0, 1], 1],
    ]);
    expect(demandTable(d, t, 2)[0]).toEqual(['Wahlmöglichkeit', 'Plätze', '1. Wahl', '2. Wahl', t('demand.any')]);
  });

  it('exports allocations per person, per project and as text', () => {
    const a = { id: 1, assignments: [{ submissionId: 1, projectId: 2 }, { submissionId: 2, projectId: 1 }, { submissionId: 3, projectId: null }] } as AllocationDto;
    const lines = allocationLines(a, subs, projects);
    expect(allocationTable(lines, t).slice(1)).toEqual([
      ['adam', 'Alpha', '1'],
      ['Ben', t('matching.unmatched'), ''],
      ['Zoe', 'Beta', '1'],
    ]);
    expect(allocationByProjectTable(lines, projects, t).slice(1)).toEqual([
      ['Alpha', '2', '1', 'adam'],
      ['Beta', '1', '1', 'Zoe'],
      [t('matching.unmatched'), '', '1', 'Ben'],
    ]);
    expect(allocationText('S', lines, projects, t)).toContain('Alpha (1/2)\r\n  - adam');
  });

  it('marks random entries and reads them back', () => {
    const list = [sub(1, 'Zoe', []), sub(2, 'Ben', [2, 1])];
    const table = answersTable(list, projects, t, () => 'D');
    expect(table[2]).toEqual(['Zoe', '', 'Zufallsplatz', '', 'D']);
    expect(answersTable([list[0]!], projects, t, () => 'D')[1]).toEqual(['Zoe', '', 'Zufallsplatz', 'D']);
    expect(answersText('S', list, projects, t)).toContain('Zoe\r\n  Zufallsplatz');
    const { rows } = parseTable(toDelimited(table, 'csv'));
    const back = buildRows(rows, guessColumns(rows), { projects, existing: new Set(), overwrite: false, minRank: 1, maxRank: 3 });
    expect(back.map((r) => [r.name, r.ranking, r.random, r.status])).toEqual([
      ['Ben', [2, 1], false, 'ok'],
      ['Zoe', [], true, 'ok'],
    ]);
    const lines = allocationLines({ id: 1, assignments: [{ submissionId: 1, projectId: 1 }] } as AllocationDto, list, projects);
    expect(allocationTable(lines, t)[1]).toEqual(['Zoe', 'Alpha', 'Zufallsplatz']);
  });

  it('exports projects as options.csv and makes file names', () => {
    expect(optionsCsv(projects)).toBe('﻿title;description;capacity\r\nAlpha;;2\r\nBeta;;1\r\n');
    const img = { ...proj(4, 'Delta'), descriptionMd: 'Hi ![x](/api/files/123e4567-e89b-42d3-a456-426614174000)' };
    expect(optionsCsv([img])).toContain('Delta;Hi ;2');
    expect(fileStem('Seminar WS 26/27 – Ünïcode!')).toBe('seminar-ws-26-27-unicode');
  });
});
