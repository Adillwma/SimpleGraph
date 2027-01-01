import { columnsFromRows, hasHeader, parseLegacy, parseTable, toDelimited } from './core/importer';
import { colLetter } from './core/numbers';
import { buildFigure } from './core/plot';
import { deserialize, isEmpty, newProject, serialize } from './core/project';
import { toPDF, toPNG, toSVG, toTIFF } from './core/render';
import { calculate, cellText, rowCount } from './core/table';
import type { Project } from './core/types';
import { loadFont } from './fonts';
import { fileStamp, openFile, pickSave, readAgain, setTitle, write, writeDataBeside, type Opened } from './platform';
import { ask, deleteColumns, deleteRows, freshFigure, get, isDirty, moveTo, pasteRows, putCells, range, replaceDoc, set, toast, update } from './store';

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const attempt = <A extends unknown[]>(f: (...a: A) => Promise<void>) => (...a: A) => f(...a).catch((e: unknown) => toast(message(e), 'error'));
const encode = (s: string) => new TextEncoder().encode(s);

function decode(b: Uint8Array): string {
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b);
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b); }
  catch { return new TextDecoder('windows-1252').decode(b); } // "°" and "µ" from older instruments
}

async function excelRows(bytes: Uint8Array): Promise<string[][]> {
  const { default: readSheets } = await import('read-excel-file/universal-single-thread');
  const sheets = await readSheets(new Blob([bytes as Uint8Array<ArrayBuffer>]));
  const full = sheets.filter((s) => s.data.length);
  if (!full.length) throw new Error('This workbook is empty.');
  if (full.length > 1) toast(`Opened sheet “${full[0]!.sheet}”. To use another, copy and paste it here.`);
  const show = (v: unknown) => (v === null || v === undefined ? '' : v instanceof Date ? v.toISOString().replace('T', ' ').replace(/(\s00:00:00)?\.000Z$/, '') : String(v).trim());
  return full[0]!.data.map((r) => r.map(show));
}

async function rowsFrom(o: Opened): Promise<string[][]> {
  return /\.xlsx$/i.test(o.file.name) ? excelRows(o.bytes) : parseTable(decode(o.bytes));
}

export async function load(o: Opened) {
  const base = o.file.name.replace(/\.[^.]*$/, '');
  if (/\.xls$/i.test(o.file.name)) throw new Error('Old .xls files can’t be read. Save it as .xlsx or CSV, or copy and paste the cells.');
  if (/\.sgraph$/i.test(o.file.name)) {
    const project = deserialize(decode(o.bytes));
    if (await keepWork(`opening ${o.file.name}`)) replaceDoc(project, o.file, base, true);
    return;
  }
  const legacy = /\.txt$/i.test(o.file.name) ? parseLegacy(decode(o.bytes)) : null;
  let project: Project;
  if (legacy) project = legacy;
  else {
    const rows = await rowsFrom(o);
    if (!rows.length) throw new Error(`${o.file.name} has no data in it.`);
    project = { version: 2, columns: columnsFromRows(rows), figure: freshFigure(get().project.figure) };
  }
  if (await keepWork(`opening ${o.file.name}`)) replaceDoc(project, null, base, true, o.file);
}
export const loadFile = attempt(load);

export const open = attempt(async () => { const o = await openFile(); if (o) await load(o); });

export async function newFigure() {
  if (!(await keepWork('starting a new figure'))) return;
  const p = newProject();
  replaceDoc({ ...p, figure: freshFigure(get().project.figure) }, null, '', true);
  set({ focusGrid: get().focusGrid + 1 });
  toast('Started a new figure', 'ok', true);
}

/** True once the project is on disk; false if the user cancelled or it failed. */
async function saveProject(as: boolean): Promise<boolean> {
  const { project, file, name } = get();
  const target = (!as && file) || (await pickSave(`${name || 'figure'}.sgraph`, 'SimpleGraph project', 'sgraph'));
  if (!target) return false;
  await write(target, encode(serialize(project)));
  set({ file: target.id === null ? null : target, name: target.name.replace(/\.sgraph$/i, ''), saved: project });
  toast(`Saved ${target.name}`);
  return true;
}
export const save = attempt(async (as: boolean) => { await saveProject(as); });

/** Offer to save unsaved changes. False means stop: the user cancelled, or saving didn't happen. */
export async function keepWork(before: string): Promise<boolean> {
  if (!isDirty()) return true;
  const a = await ask('Save your changes?', `“${get().name || 'Untitled'}” has changes that aren’t saved. Save them before ${before}?`, [
    { id: 'save', label: 'Save' }, { id: 'discard', label: 'Don’t save', danger: true }]);
  if (a !== 'save') return a === 'discard';
  try { return await saveProject(false); } catch (e) { toast(message(e), 'error'); return false; }
}

const count = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`;

/** How many filled cells a block would replace with something else. */
function replaced(row: number, col: number, block: string[][]): number {
  const { columns } = get().project;
  let n = 0;
  block.forEach((r, i) => r.forEach((v, k) => {
    const c = columns[col + k];
    if (!c) return;
    if (c.formula) n += i === 0 ? 1 : 0; // the formula itself
    else { const old = (c.cells[row + i] ?? '').trim(); if (old && old !== v.trim()) n++; }
  }));
  return n;
}
async function mayReplace(n: number): Promise<boolean> {
  return n === 0 || (await ask('Replace existing data?', `This will replace ${count(n, 'filled cell')} in the table.`, [{ id: 'yes', label: 'Replace', danger: true }])) === 'yes';
}

export async function paste(rows: string[][]) {
  if (!rows.length) return;
  const { r0, c0 } = range(get().cursor);
  const body = r0 === 0 && hasHeader(rows) ? rows.slice(1) : rows;
  if (isEmpty(get().project) || (await mayReplace(replaced(r0, c0, body)))) pasteRows(rows);
}

/** A list typed into one cell. The cell being edited was changed on purpose, so only those below count. */
export async function fillDown(row: number, col: number, list: string[], then: () => void) {
  const block = list.map((v) => [v]);
  if (!(await mayReplace(replaced(row + 1, col, block.slice(1))))) return;
  putCells(row, col, block);
  then();
}

export async function removeColumn(col: number) {
  const c = get().project.columns[col]!;
  const filled = c.cells.filter((v) => v.trim()).length;
  if ((filled || c.formula) && (await ask(`Delete column ${colLetter(col)}?`, `“${c.name || `Column ${colLetter(col)}`}” contains ${c.formula ? 'a calculation' : count(filled, 'value')}.`, [{ id: 'yes', label: 'Delete', danger: true }])) !== 'yes') return;
  deleteColumns(col, col);
}
export async function removeRows(r0: number, r1: number) {
  const filled = get().project.columns.reduce((n, c) => n + (c.formula ? 0 : c.cells.slice(r0, r1 + 1).filter((v) => v.trim()).length), 0);
  const what = r0 === r1 ? `row ${r0 + 1}` : `rows ${r0 + 1} to ${r1 + 1}`;
  if (filled && (await ask(`Delete ${what}?`, `${count(filled, 'value')} will be removed from the table.`, [{ id: 'yes', label: 'Delete', danger: true }])) !== 'yes') return;
  deleteRows(r0, r1);
  moveTo(r0, get().cursor.col);
}

/** The table as it appears, including calculated columns. */
export function tableRows(p: Project): string[][] {
  const calc = calculate(p.columns);
  const n = rowCount(p.columns);
  return [p.columns.map((c, i) => c.name || colLetter(i)), ...Array.from({ length: n }, (_, r) => p.columns.map((c) => cellText(c, r, calc)))];
}

export type Format = 'pdf' | 'svg' | 'png' | 'tiff';
export interface ExportOptions { format: Format; dpi: number; transparent: boolean; withData: boolean }
export const FORMATS: Record<Format, { label: string; hint: string; ext: string }> = {
  pdf: { label: 'PDF', hint: 'Vector. Best for papers and LaTeX.', ext: 'pdf' },
  svg: { label: 'SVG', hint: 'Vector. Best for editing in Illustrator or Inkscape.', ext: 'svg' },
  png: { label: 'PNG', hint: 'Image. Best for slides, Word and the web.', ext: 'png' },
  tiff: { label: 'TIFF', hint: 'Image. For journals that ask for it.', ext: 'tif' },
};

export const exportFigure = attempt(async (o: ExportOptions) => {
  const { project, name } = get(); // one snapshot, so the figure and data always match
  const { scene } = buildFigure(project);
  const bytes = o.format === 'pdf' ? await toPDF(scene, loadFont, project.figure.title)
    : o.format === 'svg' ? encode(toSVG(scene, { transparent: o.transparent }))
    : o.format === 'png' ? await toPNG(scene, o.dpi, o.transparent) : toTIFF(scene, o.dpi);
  const f = FORMATS[o.format];
  const target = await pickSave(`${name || 'figure'}.${f.ext}`, f.label, f.ext);
  if (!target) return;
  await write(target, bytes);
  const data = o.withData ? await writeDataBeside(target, encode('\uFEFF' + toDelimited(tableRows(project), ',') + '\n')) : '';
  toast(`Saved ${target.name}${data ? ` and ${data}` : ''}`);
});

export const copyFigure = attempt(async () => {
  const { scene } = buildFigure(get().project);
  const png = toPNG(scene, 300, false).then((b) => new Blob([b], { type: 'image/png' }));
  try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]); }
  catch { throw new Error('The figure couldn’t be copied. Use Export instead.'); }
  toast('Figure copied. Paste it into your document or slides.');
});

export const copyText = attempt(async (text: string, what: string) => { await navigator.clipboard.writeText(text); toast(`${what} copied`); });

// --- following a file that an instrument is still writing -----------------------------------------
let timer: ReturnType<typeof setTimeout> | undefined;
export function follow(on: boolean) {
  clearTimeout(timer);
  const file = on ? get().source : null;
  set({ following: file });
  if (!file || file.id === null) return;
  let last = '';
  const tick = async () => {
    if (get().following !== file) return;
    try {
      const stamp = await fileStamp(file.id!);
      if (stamp !== last) {
        const rows = await rowsFrom({ file, bytes: await readAgain(file) });
        if (get().following !== file) return;
        last = stamp;
        const fresh = columnsFromRows(rows);
        const { fileCells } = get();
        const edited = fileCells?.some((cells, i) => { const c = get().project.columns[i]; return !c || (!c.formula && c.cells !== cells); });
        if (edited) {
          const a = await ask('Replace your edits?', `You have edited the table since it was read from ${file.name}. Following the file replaces those edits with what it contains.`, [
            // This can appear while the user is typing, so Enter must do the safe thing.
            { id: 'keep', label: 'Keep my edits' }, { id: 'yes', label: 'Use the file', danger: true }]);
          if (get().following !== file) return;
          if (a !== 'yes') { follow(false); toast(`Stopped following ${file.name}. Your edits are kept.`); return; }
          update((p) => ({ ...p })); // a step to undo back to
        }
        // Keep every name, role, style and excluded point; only the numbers change.
        const p = get().project;
        // New readings in an otherwise untouched import are already safe in their own file.
        const clean = p === get().saved && get().file === null;
        const columns = [...p.columns];
        fresh.forEach((c, i) => { columns[i] = columns[i] ? (columns[i]!.formula ? columns[i]! : { ...columns[i]!, cells: c.cells }) : c; });
        const project = { ...p, columns };
        set({ project, fileCells: fresh.map((_, i) => columns[i]!.cells), ...(clean ? { saved: project } : {}) });
      }
    } catch { /* briefly locked or mid-write: try again on the next tick */ }
    timer = setTimeout(tick, 1000);
  };
  void tick();
}

export function syncTitle() {
  const { name, project, saved } = get();
  setTitle(`${name || 'Untitled'}${project === saved ? '' : ' •'} – SimpleGraph`);
}
