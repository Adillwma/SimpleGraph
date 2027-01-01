import { defaultFigure, newColumn } from './project';
import { parseCell, parseDate } from './numbers';
import type { Column, Project, Role } from './types';

const isValue = (s: string | undefined) => typeof parseCell(s) === 'number' || parseDate(s) !== null;

/** Split text into rows, honouring quotes. */
function split(text: string, delim: string | null): string[][] {
  if (delim === null) return text.split('\n').map((l) => l.trim().split(/\s+/));
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && cell.trim() === '') { quoted = true; cell = ''; }
    else if (c === delim) { row.push(cell.trim()); cell = ''; }
    else if (c === '\n') { row.push(cell.trim()); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  row.push(cell.trim());
  rows.push(row);
  return rows;
}

/** Parse pasted or loaded text into rows of cells. */
export function parseTable(input: string): string[][] {
  let text = input.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').replace(/\n+$/, '');
  const lines = text.split('\n');
  // Instruments often write '#' or '%' comment lines. A commented line right above the
  // data is usually the header, so keep that one.
  const firstData = lines.findIndex((l) => l.trim() && !/^\s*[#%]/.test(l));
  if (firstData > 0) {
    const header = lines[firstData - 1]!.replace(/^\s*[#%]+\s*/, '');
    const cells = (l: string) => l.split(/[\t;,]|\s+/).filter(Boolean).length;
    const useHeader = header.trim() && /^\s*[#%]/.test(lines[firstData - 1]!) && cells(header) === cells(lines[firstData]!)
      && lines[firstData]!.split(/[\t;,\s]+/).filter(Boolean).every(isValue);
    text = [...(useHeader ? [header] : []), ...lines.slice(firstData)].join('\n');
  }
  text = text.split('\n').filter((l) => !/^\s*[#%]/.test(l)).join('\n');

  // "1,500" or "1,5" alone is one number of unclear meaning, not a list.
  if (/^\s*[+-]?(\d+,\d+|\d{1,3}(,\d{3})+)\s*$/.test(text)) return [[text.trim()]];

  const body = text.split('\n').filter((l) => l.trim());
  if (!body.length) return [];
  const sample = body.slice(0, 50);
  const has = (d: string) => sample.filter((l) => l.includes(d)).length / sample.length;
  let delim: string | null = null;
  if (has('\t') > 0.5) delim = '\t';
  else if (has(';') > 0.5) delim = ';';
  else if (has(',') > 0.5) delim = ',';
  // "1,5 2,5": decimal commas separated by spaces, not comma-separated values
  if (delim === ',' && sample.slice(1).concat(sample[0]!).every((l) => /^\s*-?\d+,\d+(\s+-?\d+,\d+)+\s*$/.test(l))) delim = null;
  if (delim === null && !sample.slice(-10).every((l) => l.trim().split(/\s+/).every(isValueLoose))) {
    return text.split('\n').map((l) => [l.trim()]); // plain text, one cell per line
  }
  let rows = split(text, delim).map((r) => r.map((c) => c.trim()));
  while (rows.length && rows[rows.length - 1]!.every((c) => !c)) rows.pop();

  if (delim !== ',') rows = fixDecimalCommas(rows);
  // One line of numbers is a list, so lay it out as a column.
  if (delim !== '\t' && rows.length === 1 && rows[0]!.length > 1 && rows[0]!.every((c) => c === '' || isValue(c)))
    rows = rows[0]!.filter(Boolean).map((c) => [c]);
  const width = Math.max(0, ...rows.slice(0, 1000).map((r) => r.length), ...rows.slice(1000).map((r) => r.length).slice(-1));
  return rows.map((r) => (r.length < width ? [...r, ...Array<string>(width - r.length).fill('')] : r));
}

const isValueLoose = (s: string) => isValue(s) || /^[+-]?\d+,\d+(e[+-]?\d+)?$/i.test(s);

/**
 * "1,5" means 1.5 in much of Europe, while "1,500" may be 1500. Convert only when the
 * whole table makes it clear; otherwise the cells stay as typed and get flagged.
 */
function fixDecimalCommas(rows: string[][]): string[][] {
  const withComma = rows.flat().filter((c) => /^[+-]?[\d.,]+(e[+-]?\d+)?$/i.test(c) && c.includes(','));
  if (!withComma.length) return rows;
  const thousands = withComma.every((c) => /^[+-]?\d{1,3}(,\d{3})+(\.\d+)?$/.test(c));
  const certainThousands = thousands && withComma.some((c) => c.includes('.') || c.split(',').length > 2);
  const decimal = withComma.every((c) => /^[+-]?\d*,\d+(e[+-]?\d+)?$/i.test(c)) && !thousands
    && !rows.flat().some((c) => /^[+-]?\d*\.\d+$/.test(c));
  if (certainThousands) return rows.map((r) => r.map((c) => (/^[+-]?\d{1,3}(,\d{3})+(\.\d+)?$/.test(c) ? c.replace(/,/g, '') : c)));
  if (decimal) return rows.map((r) => r.map((c) => (/^[+-]?\d*,\d+(e[+-]?\d+)?$/i.test(c) ? c.replace(',', '.') : c)));
  return rows;
}

/** A first row is a header if it is text sitting above numbers. */
export function hasHeader(rows: string[][]): boolean {
  if (rows.length < 2) return false;
  const first = rows[0]!;
  return first.some(Boolean) && !first.some(isValue)
    && first.some((_, c) => rows.slice(1, 20).some((r) => isValue(r[c])));
}

const ERROR_NAME = /(^|[\s_(\-.])(±|\+\/-|errors?|err|uncertainty|unc|std|stdev|sd|sem|se|sigma|σ)([\s_).\-\d]|$)|^±|^(Δ|δ)|(error|err)$/i;

export function guessRoles(names: string[]): Role[] {
  if (names.length === 1) return ['y'];
  let last: 'x' | 'y' = 'x';
  return names.map((n, i): Role => {
    if (i === 0) return 'x';
    if (ERROR_NAME.test(n)) return /\bx\b/i.test(n) || last === 'x' ? 'xerr' : 'yerr';
    last = 'y';
    return 'y';
  });
}

export function columnsFromRows(rows: string[][]): Column[] {
  const header = hasHeader(rows);
  const body = header ? rows.slice(1) : rows;
  const names = header ? rows[0]! : (rows[0] ?? []).map(() => '');
  const roles = guessRoles(names);
  return names.map((n, c) => {
    const col = newColumn(roles[c]!, n, body.map((r) => r[c] ?? ''));
    if (body.length > 300) col.style.draw = 'line'; // markers would merge into a solid band
    return col;
  });
}

/** The raw-data .txt files written by SimpleGraph 1.x. */
export function parseLegacy(text: string): Project | null {
  if (!/^Data: /m.test(text) || !/\[[^\]]*\]/.test(text)) return null;
  const figure = defaultFigure();
  const field = (k: string) => new RegExp(`^${k}: (.*)$`, 'm').exec(text)?.[1]?.trim() ?? '';
  figure.title = field('Plot Title');
  figure.x.label = field('X Label');
  figure.y.label = field('Y Label');
  figure.palette = 'classic';
  const columns: Column[] = [];
  for (const block of text.split(/^Data: /m).slice(1)) {
    const name = block.split('\n')[0]!.trim();
    const lists = [...block.matchAll(/\[([^\]]*)\]/g)].map((m) => m[1]!.split(',').map((s) => s.trim()).filter(Boolean));
    const [x = [], y = [], ex = [], ey = []] = lists;
    if (!x.length && !y.length) continue;
    const prev = columns.filter((c) => c.role === 'x').at(-1);
    if (!prev || prev.cells.join() !== x.join() || ex.length) {
      columns.push(newColumn('x', figure.x.label || 'X', x));
      if (ex.length) columns.push(newColumn('xerr', 'X error', ex));
    }
    columns.push(newColumn('y', name, y));
    if (ey.length) columns.push(newColumn('yerr', `${name} error`, ey));
  }
  return columns.length ? { version: 2, columns, figure } : null;
}

const csvCell = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

export const toDelimited = (rows: string[][], delim: string) =>
  rows.map((r) => r.map((c) => (delim === ',' ? csvCell(c) : c.replace(/[\t\n]/g, ' '))).join(delim)).join('\n');
