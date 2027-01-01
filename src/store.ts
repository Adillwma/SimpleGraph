import { useSyncExternalStore } from 'react';
import { columnsFromRows } from './core/importer';
import { defaultFigure, isEmpty, newColumn, newId, newProject } from './core/project';
import type { Column, Figure, FitSpec, Project, SeriesStyle } from './core/types';
import type { FileRef } from './platform';

/** Everything undo restores. The file travels along, so undoing "Open" can't make Save hit the wrong file. */
interface Doc {
  project: Project;
  file: FileRef | null;
  name: string;
  /** The data file this was imported from, which can be followed for changes. */
  source: FileRef | null;
  /** The cells as last read from `source`, to tell whether the user has edited them since. */
  fileCells: string[][] | null;
}

export interface Question {
  title: string;
  text: string;
  /** First is the default. Escape and Cancel both answer null. */
  choices: { id: string; label: string; danger?: boolean }[];
  answer: (id: string | null) => void;
}
export interface Cursor { row: number; col: number; row2: number; col2: number }
export type Tab = 'series' | 'axes' | 'figure';
export interface Toast { id: string; text: string; kind: 'ok' | 'error'; undo?: boolean }

export interface State extends Doc {
  /** The project as last written to disk; the same object means no unsaved changes. */
  saved: Project | null;
  past: Doc[];
  future: Doc[];
  cursor: Cursor;
  series: string | null;
  tab: Tab;
  toasts: Toast[];
  following: FileRef | null;
  /** Increments to ask the table to take focus. */
  focusGrid: number;
  question: Question | null;
}

const blank = newProject();
let state: State = {
  project: blank, file: null, name: '', source: null, fileCells: null, saved: blank, past: [], future: [],
  cursor: { row: 0, col: 0, row2: 0, col2: 0 }, series: null, tab: 'series', toasts: [], following: null, focusGrid: 0, question: null,
};
const listeners = new Set<() => void>();
const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
export const get = () => state;
export function set(patch: Partial<State>) { state = { ...state, ...patch }; listeners.forEach((f) => f()); }
export const useStore = <T,>(pick: (s: State) => T): T => useSyncExternalStore(subscribe, () => pick(state));

const doc = (): Doc => ({ project: state.project, file: state.file, name: state.name, source: state.source, fileCells: state.fileCells });
let lastKey = '', lastTime = 0;

/** Change the project. Edits with the same `key` in quick succession (sliders, typing) undo as one step. */
export function update(f: (p: Project) => Project, key = '') {
  const project = f(state.project);
  if (project === state.project) return;
  const now = Date.now();
  const merge = key !== '' && key === lastKey && now - lastTime < 1000 && state.past.length > 0;
  lastKey = key; lastTime = now;
  set({ project, future: [], past: merge ? state.past : [...state.past.slice(-199), doc()] });
}

/** Replace the whole document; undoable, so there is never an "are you sure?". */
export function replaceDoc(project: Project, file: FileRef | null, name: string, saved: boolean, source: FileRef | null = null) {
  lastKey = '';
  const home = { row: 0, col: 0, row2: 0, col2: 0 };
  set({ past: [...state.past.slice(-199), doc()], future: [], project, file, name, source, fileCells: source ? project.columns.map((c) => c.cells) : null, saved: saved ? project : null, cursor: home, series: null, following: null, tab: 'series' });
}

/** Ask before doing something that could lose work. Null means cancel. */
export function ask(title: string, text: string, choices: Question['choices']): Promise<string | null> {
  if (state.question) return Promise.resolve(null); // one question at a time
  return new Promise((done) => set({ question: { title, text, choices, answer: (id) => { set({ question: null }); done(id); } } }));
}
export const isDirty = (s: State = state) => s.project !== s.saved && !isEmpty(s.project);

export function undo() {
  const d = state.past.at(-1);
  if (d) { lastKey = ''; set({ ...d, past: state.past.slice(0, -1), future: [...state.future, doc()], following: null }); }
}
export function redo() {
  const d = state.future.at(-1);
  if (d) { lastKey = ''; set({ ...d, future: state.future.slice(0, -1), past: [...state.past, doc()], following: null }); }
}

export function toast(text: string, kind: Toast['kind'] = 'ok', withUndo = false) {
  const id = newId();
  set({ toasts: [...state.toasts.slice(-2), { id, text, kind, undo: withUndo }] });
  setTimeout(() => dismiss(id), kind === 'error' ? 9000 : 4500);
}
export const dismiss = (id: string) => set({ toasts: state.toasts.filter((t) => t.id !== id) });

// --- project edits --------------------------------------------------------------------------
export const setFigure = (patch: Partial<Figure>, key = '') => update((p) => ({ ...p, figure: { ...p.figure, ...patch } }), key);
export const setColumn = (id: string, f: (c: Column) => Column, key = '') => update((p) => ({ ...p, columns: p.columns.map((c) => (c.id === id ? f(c) : c)) }), key);
export const setStyle = (id: string, patch: Partial<SeriesStyle>, key = '') => setColumn(id, (c) => ({ ...c, style: { ...c.style, ...patch } }), key);
export const setFit = (id: string, patch: Partial<FitSpec>, key = '') => setColumn(id, (c) => ({ ...c, style: { ...c.style, fit: { ...c.style.fit, ...patch } } }), key);

export const moveTo = (row: number, col: number) => set({ cursor: { row, col, row2: row, col2: col } });
export const range = (c: Cursor) => ({ r0: Math.min(c.row, c.row2), r1: Math.max(c.row, c.row2), c0: Math.min(c.col, c.col2), c1: Math.max(c.col, c.col2) });

/** Write a block of cells, adding columns as needed. */
export function putCells(row: number, col: number, block: string[][], names?: string[]) {
  update((p) => {
    const columns = p.columns.slice();
    const width = Math.max(0, ...block.slice(0, 1).map((r) => r.length));
    while (columns.length < col + width) columns.push(newColumn(columns.length ? 'y' : 'x'));
    for (let k = 0; k < width; k++) {
      const c = columns[col + k]!;
      const cells = c.cells.slice();
      while (cells.length < row) cells.push('');
      block.forEach((r, i) => { cells[row + i] = r[k] ?? ''; });
      while (cells.length && !cells.at(-1)) cells.pop();
      columns[col + k] = { ...c, formula: '', cells, name: names?.[k] || c.name };
    }
    return { ...p, columns };
  });
}

/** Keep how the last figure looked, but nothing that described its data. */
export function freshFigure(f: Figure): Figure {
  const d = defaultFigure();
  return { ...d, widthMm: f.widthMm, heightMm: f.heightMm, font: f.font, fontSize: f.fontSize, frame: f.frame, ticks: f.ticks, minorTicks: f.minorTicks, grid: f.grid, palette: f.palette, legend: f.legend === 'custom' ? 'auto' : f.legend };
}

export function pasteRows(rows: string[][]) {
  if (!rows.length) return;
  const { r0, c0 } = range(state.cursor);
  if (isEmpty(state.project) && (rows[0]!.length > 1 || rows.length > 1) && r0 === 0 && c0 === 0) {
    const columns = columnsFromRows(rows);
    // A single pasted column is X, ready for Y to follow.
    if (columns.length === 1) columns[0]!.role = 'x';
    if (columns.length === 1) columns.push(newColumn('y'));
    update((p) => ({ ...p, columns }));
    set({ cursor: columns[1]!.cells.length ? { row: 0, col: 0, row2: 0, col2: 0 } : { row: 0, col: 1, row2: 0, col2: 1 } });
    return;
  }
  const before = state.project.columns.length;
  const fresh = columnsFromRows(rows);
  const named = fresh.some((c) => c.name) && r0 === 0;
  const body = named ? rows.slice(1) : rows;
  putCells(r0, c0, body, named ? fresh.map((c) => c.name) : undefined);
  // New columns with names like "±" or "SD" become error columns.
  if (named) update((p) => ({ ...p, columns: p.columns.map((c, i) => (i >= before && i > c0 && fresh[i - c0]?.role === 'yerr' ? { ...c, role: 'yerr' } : c)) }), 'paste');
  set({ cursor: { row: r0, col: c0, row2: r0 + body.length - 1, col2: c0 + rows[0]!.length - 1 } });
}

export function clearCells() {
  const { r0, r1, c0, c1 } = range(state.cursor);
  update((p) => ({ ...p, columns: p.columns.map((c, i) => {
    if (i < c0 || i > c1 || c.formula) return c;
    const cells = c.cells.map((v, r) => (r >= r0 && r <= r1 ? '' : v));
    while (cells.length && !cells.at(-1)) cells.pop();
    return { ...c, cells };
  }) }));
}

export function insertRow(at: number) {
  update((p) => ({ ...p, columns: p.columns.map((c) => ({
    ...c, cells: at < c.cells.length ? [...c.cells.slice(0, at), '', ...c.cells.slice(at)] : c.cells,
    excluded: c.excluded.map((r) => (r >= at ? r + 1 : r)),
  })) }));
}
export function deleteRows(r0: number, r1: number) {
  const n = r1 - r0 + 1;
  update((p) => ({ ...p, columns: p.columns.map((c) => ({
    ...c, cells: [...c.cells.slice(0, r0), ...c.cells.slice(r1 + 1)],
    excluded: c.excluded.filter((r) => r < r0 || r > r1).map((r) => (r > r1 ? r - n : r)),
  })) }));
}
export function setExcluded(cols: string[], r0: number, r1: number, out: boolean) {
  update((p) => ({ ...p, columns: p.columns.map((c) => {
    if (!cols.includes(c.id)) return c;
    const s = new Set(c.excluded);
    for (let r = r0; r <= r1; r++) if (out) s.add(r); else s.delete(r);
    return { ...c, excluded: [...s].sort((a, b) => a - b) };
  }) }));
}
export const insertColumn = (at: number, role: Column['role'] = 'y') => { update((p) => ({ ...p, columns: [...p.columns.slice(0, at), newColumn(role), ...p.columns.slice(at)] })); moveTo(0, at); };
export function deleteColumns(c0: number, c1: number) {
  update((p) => { const columns = p.columns.filter((_, i) => i < c0 || i > c1); return { ...p, columns: columns.length ? columns : newProject().columns }; });
  moveTo(0, Math.max(0, Math.min(c0, state.project.columns.length - 1)));
}
