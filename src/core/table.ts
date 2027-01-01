import { compile } from './expr';
import { colLetter, fmt, parseCell, parseDate } from './numbers';
import type { Column, ErrorMode, Issue, Project, SeriesStyle } from './types';

const cache = new WeakMap<string[], (number | null)[]>();
/** Numeric view of typed cells; cached because columns are immutable. */
function numeric(cells: string[]): (number | null)[] {
  let v = cache.get(cells);
  if (!v) {
    v = cells.map((c) => { const p = parseCell(c); return typeof p === 'number' ? p : null; });
    cache.set(cells, v);
  }
  return v;
}

export const rowCount = (cols: Column[]) => cols.reduce((n, c) => Math.max(n, c.formula ? 0 : c.cells.length), 0);

export interface Calculated { values: (number | null)[]; error: string | null }

/** Evaluate every formula column, in dependency order. */
export function calculate(cols: Column[]): Map<string, Calculated> {
  const done = new Map<string, Calculated>();
  if (!cols.some((c) => c.formula)) return done;
  const rows = rowCount(cols);
  const visiting = new Set<string>();

  function values(i: number): (number | null)[] {
    const c = cols[i]!;
    if (!c.formula) return numeric(c.cells);
    const known = done.get(c.id);
    if (known) { if (known.error) throw new Error(`Column ${colLetter(i)} has an error`); return known.values; }
    if (visiting.has(c.id)) throw new Error('This formula refers back to itself');
    visiting.add(c.id);
    try {
      const e = compile(c.formula);
      const refs = e.names.filter((n) => n !== 'row').map((n) => {
        const at = cols.findIndex((_, k) => colLetter(k) === n || colLetter(k) === n.toUpperCase());
        if (at < 0) throw new Error(`There is no column "${n}"`);
        return { n, v: values(at) };
      });
      const out = Array.from({ length: rows }, (_, r) => {
        const env: Record<string, number> = { row: r + 1 };
        for (const { n, v } of refs) {
          const x = v[r] ?? null;
          if (x === null) return null;
          env[n] = x;
        }
        const y = e.eval(env);
        return Number.isFinite(y) ? y : null;
      });
      done.set(c.id, { values: out, error: null });
      return out;
    } catch (err) {
      const error = (err as Error).message;
      done.set(c.id, { values: [], error });
      throw err;
    } finally { visiting.delete(c.id); }
  }
  cols.forEach((c, i) => { if (c.formula) { try { values(i); } catch { /* recorded above */ } } });
  return done;
}

/** What a cell shows and copies as. */
export function cellText(col: Column, row: number, calc: Map<string, Calculated>): string {
  if (!col.formula) return col.cells[row] ?? '';
  const v = calc.get(col.id)?.values[row];
  return v === null || v === undefined ? '' : fmt(v, 10);
}

export type XKind = 'number' | 'date' | 'category' | 'row';

export interface Series {
  id: string;
  col: number;
  name: string;
  style: SeriesStyle;
  xCol: number | null;
  /** Parallel arrays of the usable points, in row order. */
  x: number[];
  y: number[];
  ex: number[] | null;
  ey: number[] | null;
  row: number[];
  /** Points the user left out, drawn faintly. */
  out: { x: number; y: number; row: number }[];
}

export interface Extracted { series: Series[]; xKind: XKind; categories: string[]; issues: Issue[]; calc: Map<string, Calculated> }

const cellName = (col: number, row: number) => `${colLetter(col)}${row + 1}`;
const someCells = (at: { row: number; col: number }[]) =>
  at.slice(0, 4).map((c) => cellName(c.col, c.row)).join(', ') + (at.length > 4 ? ` and ${at.length - 4} more` : '');

export function kindOf(col: Column): 'number' | 'date' | 'category' {
  if (col.formula) return 'number';
  let n = 0, d = 0, t = 0;
  for (const c of col.cells) {
    if (!c.trim()) continue;
    if (typeof parseCell(c) === 'number') n++;
    else if (parseDate(c) !== null) d++;
    else t++;
  }
  if (d > n && d >= t) return 'date';
  return t > n ? 'category' : 'number';
}

export function extract(p: Project): Extracted {
  const cols = p.columns;
  const calc = calculate(cols);
  const issues: Issue[] = [];
  const view = (i: number): (number | null)[] => (cols[i]!.formula ? calc.get(cols[i]!.id)?.values ?? [] : numeric(cols[i]!.cells));

  cols.forEach((c, i) => {
    const e = calc.get(c.id)?.error;
    if (e) issues.push({ level: 'error', text: `Column ${colLetter(i)}: ${e}`, cell: { row: 0, col: i } });
  });

  // Each y uses the nearest x column to its left, and error columns belong to the nearest x or y.
  // Histograms and box plots look at each Y column on its own.
  const xy = p.figure.kind === 'xy';
  const links: { y: number; x: number | null; ex: number | null; ey: number | null }[] = [];
  const xErrOf = new Map<number, number>();
  let x: number | null = null;
  cols.forEach((c, i) => {
    if (c.role === 'x') x = i;
    else if (c.role === 'y') links.push({ y: i, x: xy ? x : null, ex: null, ey: null });
    else if (c.role === 'yerr') {
      const l = links.at(-1);
      if (l && l.ey === null) l.ey = i;
      else issues.push({ level: 'warn', text: `Column ${colLetter(i)} is a Y error but ${l ? 'its series already has one' : 'has no Y column to its left'}`, cell: { row: 0, col: i } });
    } else if (c.role === 'xerr') {
      if (x !== null && !xErrOf.has(x)) xErrOf.set(x, i);
      else issues.push({ level: 'warn', text: `Column ${colLetter(i)} is an X error but ${x === null ? 'has no X column to its left' : 'that X already has one'}`, cell: { row: 0, col: i } });
    }
  });
  for (const l of links) l.ex = l.x === null ? null : xErrOf.get(l.x) ?? null;

  const used = links.filter((l) => l.x !== null);
  const kinds = new Set(used.map((l) => kindOf(cols[l.x!]!)));
  const xKind: XKind = !used.length ? 'row' : kinds.has('category') ? 'category' : kinds.has('date') ? 'date' : 'number';
  if (kinds.size > 1) issues.push({ level: 'warn', text: 'The X columns hold different kinds of data (numbers, dates or text), so they don’t share one axis properly' });

  const categories: string[] = [];
  const index = new Map<string, number>();
  const xValues = (i: number): (number | null)[] => {
    if (xKind === 'category') {
      return cols[i]!.cells.map((c) => {
        const k = c.trim();
        if (!k) return null;
        if (!index.has(k)) { index.set(k, categories.length); categories.push(k); }
        return index.get(k)!;
      });
    }
    if (xKind === 'date') return cols[i]!.cells.map(parseDate);
    return view(i);
  };

  // Flag every cell that should be a number but isn't. Nothing is dropped in silence.
  const bad: { row: number; col: number }[] = [];
  cols.forEach((c, i) => {
    if (c.formula || c.role === 'none' || (!xy && c.role !== 'y')) return;
    if (c.role === 'x' && xKind === 'category') return;
    c.cells.forEach((v, r) => {
      if (v.trim() && (c.role === 'x' && xKind === 'date' ? parseDate(v) === null : typeof parseCell(v) !== 'number')) bad.push({ row: r, col: i });
    });
  });
  if (bad.length) issues.push({ level: 'error', text: `${bad.length === 1 ? 'This cell isn’t a number, so its point is' : `${bad.length} cells aren’t numbers, so their points are`} not plotted: ${someCells(bad)}`, cell: bad[0] });

  const series = links.map((l): Series => {
    const c = cols[l.y]!;
    const s = c.style;
    const ys = view(l.y);
    const xs = l.x === null ? null : xValues(l.x);
    const exs = l.ex === null ? null : view(l.ex);
    const eys = l.ey === null ? null : view(l.ey);
    const out: Series = { id: c.id, col: l.y, name: c.name || `Series ${colLetter(l.y)}`, style: s, xCol: l.x, x: [], y: [], ex: [], ey: [], row: [], out: [] };
    const excluded = new Set(c.excluded);
    const loneX: { row: number; col: number }[] = [];
    const loneY: { row: number; col: number }[] = [];
    const noErr: { row: number; col: number }[] = [];
    const negErr: { row: number; col: number }[] = [];
    const err = (mode: ErrorMode, value: number, col: (number | null)[] | null, colAt: number | null, at: number, r: number): number => {
      if (mode === 'constant') return Math.abs(value);
      if (mode === 'percent') return Math.abs((at * value) / 100);
      if (mode === 'none' || !col) return 0;
      const e = col[r] ?? null;
      if (e === null) { noErr.push({ row: r, col: colAt! }); return 0; }
      if (e < 0) { negErr.push({ row: r, col: colAt! }); return 0; }
      return e;
    };
    const n = Math.max(ys.length, xs?.length ?? 0);
    const typed = (i: number, r: number) => (cols[i]!.formula ? '' : (cols[i]!.cells[r] ?? '').trim());
    for (let r = 0; r < n; r++) {
      const yv = ys[r] ?? null;
      const xv = xs ? xs[r] ?? null : r + 1;
      if (yv === null || xv === null) {
        if (xs && yv !== null && !typed(l.x!, r)) loneY.push({ row: r, col: l.x! });
        if (xs && xv !== null && !typed(l.y, r) && !c.formula) loneX.push({ row: r, col: l.y });
        continue;
      }
      if (excluded.has(r)) { out.out.push({ x: xv, y: yv, row: r }); continue; }
      out.x.push(xv); out.y.push(yv); out.row.push(r);
      out.ex!.push(err(xKind === 'number' || xKind === 'row' ? s.xErr : 'none', s.xErrValue, exs, l.ex, xv, r));
      out.ey!.push(err(s.yErr, s.yErrValue, eys, l.ey, yv, r));
    }
    if (out.x.length) {
      if (loneY.length) issues.push({ level: 'error', text: `${out.name}: ${loneY.length} Y value${loneY.length > 1 ? 's have' : ' has'} no X (${someCells(loneY)})`, cell: loneY[0] });
      if (loneX.length) issues.push({ level: 'warn', text: `${out.name}: ${loneX.length} X value${loneX.length > 1 ? 's have' : ' has'} no Y (${someCells(loneX)})`, cell: loneX[0] });
      if (noErr.length) issues.push({ level: 'warn', text: `${out.name}: ${noErr.length} point${noErr.length > 1 ? 's have' : ' has'} no error value (${someCells(noErr)})`, cell: noErr[0] });
      if (negErr.length) issues.push({ level: 'error', text: `${out.name}: errors can’t be negative (${someCells(negErr)})`, cell: negErr[0] });
    }
    if (!out.ex!.some((v) => v > 0)) out.ex = null;
    if (!out.ey!.some((v) => v > 0)) out.ey = null;
    return out;
  });
  return { series, xKind, categories, issues, calc };
}
