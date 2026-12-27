/**
 * Finds the students who have not answered, for the "Add missing students" dialog: reads a list of names and compares
 * it with the submissions. Pure functions; the list itself never leaves the browser.
 */
import { cleanDisplayName, isValidName, normalizeName } from '@matwa/shared';
import { guessColumns, parseTable } from './answerImport';

export interface NameList {
  /** Distinct valid names in input order. */
  names: string[];
  /** Names that appear more than once (listed once each). */
  duplicates: string[];
  /** Entries that cannot be used as a name (e.g. too long). */
  invalid: string[];
  /** The input has separate columns for the name parts without a header, so their order had to be guessed. */
  guessedOrder: boolean;
}

const FIRST_HEAD = /^(vornamen?|rufname|first ?name|given ?name|forename)$/;
const LAST_HEAD = /^(nachname|familienname|zuname|last ?name|surname|family ?name)$/;
const FULL_HEAD =
  /^(namen?|names|full ?name|vollst(ä|ae)ndiger name|person(en)?|(sch(ü|ue)ler|student|teilnehmer)([:*_/]?-?(in|innen))?|studenten|studierende[rn]?|teilnehmende[rn]?|students?|pupils?|participants?|(sch(ü|ue)ler|student(en)?|student ?|teilnehmer)name|name (der|des) .+)$/;
/** A single column such as "Nachname, Vorname": only words that describe a name. */
const COMBINED_HEAD = /^(name|vorname|rufname|nachname|familienname|zuname|first|last|given|family|surname|und|and)([\s,/&+]+(name|vorname|rufname|nachname|familienname|zuname|first|last|given|family|surname|und|and))+$/;

/** Values of other columns that are never a name. */
const ATTRIBUTE = /^(m(ä|ae)nnlich|weiblich|divers|male|female|non-?binary|ja|nein|yes|no)$/i;
/** "von Braun" is one last name, not a first and a last name. */
const PARTICLE = /^(von|vom|van|zu|zum|zur|der|den|dem|de|del|della|di|da|do|dos|du|la|le|el|al|bin|ibn|ben|ter|ten|und|y|e)$/i;

/** Without a list number in front ("1. Ada") or an addition such as a class behind ("Ada (9b)"). */
function cleanCell(cell: string): string {
  return cell
    .trim()
    .replace(/^\(?\d+[.):]?\s+(?=\p{L}{2})/u, '')
    .replace(/\s*\([^()]*\d[^()]*\)$/, '');
}
/** A cell that can be part of a name: has a letter, and is no number, e-mail address, student id or attribute. */
const isNamePart = (c: string) => /\p{L}/u.test(c) && !/[\d@]/.test(c) && !ATTRIBUTE.test(c);
/** Has both a first and a last name. */
const isFullName = (c: string) => c.split(/\s+/).filter((w) => !PARTICLE.test(w)).length > 1;

/** "Mustermann, Max" -> "Max Mustermann". */
function unflip(name: string): string {
  const m = /^([^,]+),([^,]+)$/.exec(name);
  return m ? `${m[2]} ${m[1]}` : name;
}

/** Whether a list without header most likely has the last name first ("Mustermann, Max"). */
export const guessLastNameFirst = (text: string) => parseTable(text).sep === ',';

/** Reads the name of a row with the columns the header names, or null if the first row is no header. */
function headerReader(rows: string[][]): ((r: string[]) => string) | null {
  const head = (rows[0] ?? []).map((h) => h.toLowerCase().replace(/\s+/g, ' '));
  const find = (re: RegExp) => head.findIndex((h) => re.test(h));
  const [first, last, full, combined] = [find(FIRST_HEAD), find(LAST_HEAD), find(FULL_HEAD), find(COMBINED_HEAD)];
  const at = (r: string[], i: number) => cleanCell(r[i] ?? '');
  if (first >= 0 && last >= 0) return (r) => `${at(r, first)} ${at(r, last)}`;
  if (first >= 0 && full >= 0)
    // "Name; Vorname": the name column holds the last name, unless the first name is in it as well.
    return (r) => {
      const name = unflip(at(r, full));
      const parts = nameParts(name);
      return nameParts(at(r, first)).every((p) => parts.includes(p)) ? name : `${at(r, first)} ${name}`;
    };
  const only = [full, combined, last, first].find((i) => i >= 0);
  if (only !== undefined) return (r) => unflip(at(r, only));
  const map = guessColumns(rows);
  return map.hasHeader ? (r) => unflip(at(r, Math.max(0, map.name))) : null;
}

/** Reads the names of each row of a table without a header; a row can hold several people. */
function rowReader(rows: string[][], sep: string, lastNameFirst: boolean, onJoin: () => void): (r: string[]) => string[] {
  const partsOf = (r: string[]) => r.map(cleanCell).filter(isNamePart);
  const tables = rows.map(partsOf).filter((p) => p.length > 1);
  const seconds = tables.map((p) => p[1]!.toLowerCase());
  const repeated = seconds.length > 2 && new Set(seconds).size * 2 <= seconds.length;
  // Names listed next to each other, e.g. the recipients of an e-mail: "Ada Lovelace, Alan Turing, Grace Hopper".
  const manyFull = (p: string[]) => (rows.length === 1 ? p.filter(isFullName).length * 2 > p.length : p.every(isFullName));
  const people = sep !== '\t' && !repeated && tables.length > 0 && tables.every(manyFull);
  // The first column has whole names, so the next one is something else (a course, for example). With commas this could
  // also be a double last name ("García López, Ana"), so there the next column has to repeat itself.
  const whole = tables.filter((p) => isFullName(p[0]!));
  const fullColumn = whole.length * 2 > tables.length && (sep !== ',' || repeated);
  const others = new Set(whole.map((p) => p[1]!.toLowerCase()));
  return (r) => {
    const parts = partsOf(r);
    if (!parts.length) return [unflip(r.find((c) => c !== '') ?? '')];
    if (parts.length === 1) return [unflip(parts[0]!)];
    if (people) return parts;
    const [a, b] = parts as [string, string];
    if (fullColumn && (isFullName(a) || others.has(b.toLowerCase()))) return [unflip(a)];
    onJoin();
    return [lastNameFirst ? `${b} ${a}` : `${a} ${b}`];
  };
}

/**
 * Reads names from text: one per line, "Last, First", several full names on a line, or a table pasted from a
 * spreadsheet or CSV file. A header row (Name / First name / Last name) picks the columns; without one the first two
 * cells that look like name parts count.
 */
export function readNames(text: string, lastNameFirst = guessLastNameFirst(text)): NameList {
  const out: NameList = { names: [], duplicates: [], invalid: [], guessedOrder: false };
  if (!text.trim()) return out;
  const { rows, sep } = parseTable(text);
  const seen = new Set<string>();
  const doubled = new Set<string>();
  const add = (raw: string) => {
    const name = cleanDisplayName(raw);
    if (!name) return;
    const key = normalizeName(name);
    if (!isValidName(name)) out.invalid.push(name);
    else if (!seen.has(key)) {
      seen.add(key);
      out.names.push(name);
    } else if (!doubled.has(key)) {
      doubled.add(key);
      out.duplicates.push(name);
    }
  };
  const fromHeader = headerReader(rows);
  if (fromHeader) for (const r of rows.slice(1)) add(fromHeader(r));
  else {
    const read = rowReader(rows, sep, lastNameFirst, () => (out.guessedOrder = true));
    for (const r of rows) read(r).forEach(add);
  }
  return out;
}

const UMLAUTS: Record<string, string> = { ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss' };

/** Lower-case name parts without accents, sorted: the same for "Max Müller" and "Mueller, Max". */
function nameParts(name: string): string[] {
  return normalizeName(name)
    .replace(/[äöüß]/g, (c) => UMLAUTS[c]!)
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .sort();
}

interface Named {
  id: number;
  name: string;
}

export interface Comparison<S extends Named> {
  /** Submissions that belong to a name on the list. */
  matched: { sub: S; name: string }[];
  /** Submissions without a counterpart on the list; the teacher can match them by hand. */
  unmatched: S[];
  /** Names on the list without a submission. */
  missing: string[];
}

/** Matches by the same name first, then by the same name parts in any order, if that is unambiguous on both sides. */
export function compareWithList<S extends Named>(names: string[], subs: S[]): Comparison<S> {
  const matched: Comparison<S>['matched'] = [];
  const byName = new Map(names.map((n) => [normalizeName(n), n]));
  const missing = new Set(names);
  let rest: S[] = [];
  for (const sub of subs) {
    const name = byName.get(normalizeName(sub.name));
    if (name === undefined) rest.push(sub);
    else {
      matched.push({ sub, name });
      missing.delete(name);
    }
  }
  const group = <T>(items: Iterable<T>, name: (x: T) => string) => {
    const m = new Map<string, T[]>();
    for (const x of items) {
      const k = nameParts(name(x)).join(' ');
      m.set(k, [...(m.get(k) ?? []), x]);
    }
    return m;
  };
  const missingByParts = group([...missing], (n) => n);
  const subsByParts = group(rest, (s) => s.name);
  rest = rest.filter((sub) => {
    const key = nameParts(sub.name).join(' ');
    const candidates = missingByParts.get(key) ?? [];
    if (!key || candidates.length !== 1 || subsByParts.get(key)!.length !== 1) return true;
    matched.push({ sub, name: candidates[0]! });
    missing.delete(candidates[0]!);
    return false;
  });
  return { matched, unmatched: rest, missing: [...missing] };
}

function editDistance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length]!;
}

/** 0 (nothing in common) to 1 (same name parts). */
export function nameSimilarity(a: string, b: string): number {
  const [x, y] = [nameParts(a), nameParts(b)];
  if (!x.length || !y.length) return 0;
  const [sa, sb] = [x.join(' '), y.join(' ')];
  if (sa === sb) return 1;
  // Shortened or incomplete names: every part of the shorter one is a part of the longer one, or its beginning ("Max M.").
  const shorter = x.length - y.length || sa.length - sb.length;
  const [short, long] = shorter <= 0 ? [x, y.slice()] : [y, x.slice()];
  let full = 0;
  const covered = short
    .slice()
    .sort((p, q) => q.length - p.length)
    .every((p) => {
      const exact = long.indexOf(p);
      const i = exact >= 0 ? exact : long.findIndex((q) => q.startsWith(p));
      if (i < 0) return false;
      if (exact >= 0 && p.length > 1) full++;
      long.splice(i, 1);
      return true;
    });
  if (covered && full > 0) return 0.9;
  return 1 - editDistance(sa, sb) / Math.max(sa.length, sb.length);
}

const SUGGEST_FROM = 0.75;

/** The missing name a submission most likely belongs to, or null if there is none or two are equally close. */
export function suggestName(name: string, missing: string[]): string | null {
  let best: string | null = null;
  let score = 0;
  let tie = false;
  for (const m of missing) {
    const s = nameSimilarity(name, m);
    if (s > score) [best, score, tie] = [m, s, false];
    else if (s === score) tie = true;
  }
  return score >= SUGGEST_FROM && !tie ? best : null;
}
