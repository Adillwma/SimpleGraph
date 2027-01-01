import { columnsFromRows, parseLegacy, parseTable, toDelimited } from './core/importer';
import { colLetter } from './core/numbers';
import { buildFigure } from './core/plot';
import { deserialize, newProject, serialize } from './core/project';
import { toPDF, toPNG, toSVG, toTIFF } from './core/render';
import { calculate, cellText, rowCount } from './core/table';
import type { Project } from './core/types';
import { loadFont } from './fonts';
import { fileStamp, openFile, pickSave, readAgain, setTitle, write, writeDataBeside, type Opened } from './platform';
import { freshFigure, get, replaceDoc, set, toast } from './store';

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
  if (/\.sgraph$/i.test(o.file.name)) return replaceDoc(deserialize(decode(o.bytes)), o.file, base, true);
  const legacy = /\.txt$/i.test(o.file.name) ? parseLegacy(decode(o.bytes)) : null;
  let project: Project;
  if (legacy) project = legacy;
  else {
    const rows = await rowsFrom(o);
    if (!rows.length) throw new Error(`${o.file.name} has no data in it.`);
    project = { version: 2, columns: columnsFromRows(rows), figure: freshFigure(get().project.figure) };
  }
  replaceDoc(project, null, base, true, o.file);
}
export const loadFile = attempt(load);

export const open = attempt(async () => { const o = await openFile(); if (o) await load(o); });

export function newFigure() {
  const p = newProject();
  replaceDoc({ ...p, figure: freshFigure(get().project.figure) }, null, '', true);
  set({ focusGrid: get().focusGrid + 1 });
  toast('Started a new figure', 'ok', true);
}

export const save = attempt(async (as: boolean) => {
  const { project, file, name } = get();
  const target = (!as && file) || (await pickSave(`${name || 'figure'}.sgraph`, 'SimpleGraph project', 'sgraph'));
  if (!target) return;
  await write(target, encode(serialize(project)));
  set({ file: target.id === null ? null : target, name: target.name.replace(/\.sgraph$/i, ''), saved: project });
  toast(`Saved ${target.name}`);
});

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
        const p = get().project;
        // Keep every name, role, style and excluded point; only the numbers change.
        const columns = [...p.columns];
        fresh.forEach((c, i) => { columns[i] = columns[i] ? (columns[i]!.formula ? columns[i]! : { ...columns[i]!, cells: c.cells }) : c; });
        set({ project: { ...p, columns } });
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
