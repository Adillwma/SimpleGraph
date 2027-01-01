import type { Axis, Column, Figure, FitSpec, Project, SeriesStyle } from './types';
import { MODELS } from './fit';

let counter = 0;
export const newId = () => `${Date.now().toString(36)}${(counter++).toString(36)}`;

export const PALETTES: Record<string, { label: string; colors: string[] }> = {
  okabe: { label: 'Colour-blind safe', colors: ['#0072B2', '#D55E00', '#009E73', '#CC79A7', '#E69F00', '#56B4E9', '#000000'] },
  tol: { label: 'Bright', colors: ['#4477AA', '#EE6677', '#228833', '#AA3377', '#CCBB44', '#66CCEE', '#777777'] },
  muted: { label: 'Muted', colors: ['#332288', '#CC6677', '#117733', '#882255', '#44AA99', '#999933', '#AA4499', '#88CCEE'] },
  classic: { label: 'Classic', colors: ['#1f4fd8', '#800080', '#008000', '#e00000', '#ff8c00', '#8b4513'] },
  grey: { label: 'Greyscale', colors: ['#000000', '#6b6b6b', '#a3a3a3', '#3d3d3d', '#8a8a8a', '#c0c0c0'] },
};

export const defaultFit = (): FitSpec => ({
  model: 'none', formula: 'a*x + b', guesses: {}, weighted: true, band: false, extend: false,
  from: null, to: null, legend: 'none',
});

export const defaultStyle = (): SeriesStyle => ({
  color: null, draw: 'both', marker: 'circle', hollow: false, size: 4, width: 1.2, dash: 'solid', opacity: 1,
  axis: 'left', visible: true, inLegend: true,
  yErr: 'column', yErrValue: 5, xErr: 'column', xErrValue: 5, fit: defaultFit(),
});

export const newColumn = (role: Column['role'], name = '', cells: string[] = []): Column => ({
  id: newId(), name, role, cells, formula: '', excluded: [], style: defaultStyle(),
});

const axis = (): Axis => ({ label: '', min: null, max: null, scale: 'linear', reversed: false });

export const defaultFigure = (): Figure => ({
  kind: 'xy', title: '', x: axis(), y: axis(), y2: axis(),
  widthMm: 120, heightMm: 90, font: 'sans', fontSize: 9, frame: 'box', ticks: 'out', minorTicks: false, grid: 0,
  palette: 'okabe', legend: 'auto', legendXY: [0.7, 0.05], residuals: false, bins: null, refs: [], notes: [],
});

export const newProject = (): Project => ({ version: 2, columns: [newColumn('x'), newColumn('y')], figure: defaultFigure() });

export const isEmpty = (p: Project) => p.columns.every((c) => !c.formula && c.cells.every((v) => !v.trim()));

export const serialize = (p: Project) => JSON.stringify({ app: 'SimpleGraph', ...p }, null, 1);

/**
 * Merge untrusted JSON over known-good defaults, keeping a value only if its type matches.
 * Files from older or newer versions, or edited by hand, then can't break the app.
 */
function merge<T>(base: T, input: unknown): T {
  if (base === null || typeof base !== 'object' || Array.isArray(base)) return base;
  const out = { ...base } as Record<string, unknown>;
  if (input === null || typeof input !== 'object') return base;
  const src = input as Record<string, unknown>;
  for (const [k, d] of Object.entries(base)) {
    if (!Object.hasOwn(src, k)) continue;
    const v = src[k];
    if (d !== null && typeof d === 'object' && !Array.isArray(d)) out[k] = merge(d, v);
    else if (typeof d === 'number') { if (typeof v === 'number' && Number.isFinite(v)) out[k] = v; }
    else if (d !== null && typeof v === typeof d && Array.isArray(v) === Array.isArray(d)) out[k] = v;
  }
  return out as T;
}

const oneOf = <T extends string>(v: unknown, options: readonly T[], d: T): T => (options.includes(v as T) ? (v as T) : d);
const numOrNull = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const str = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');
type Json = Record<string, any>;

export function deserialize(text: string): Project {
  let raw: Json;
  try { raw = JSON.parse(text) as Json; } catch { throw new Error('This is not a SimpleGraph project, or the file is damaged.'); }
  if (raw?.app !== 'SimpleGraph' || !Array.isArray(raw.columns)) throw new Error('This is not a SimpleGraph project.');
  if (raw.version > 2) throw new Error('This project was made with a newer version of SimpleGraph. Please update.');

  const columns = (raw.columns as Json[]).map((c): Column => {
    const s = merge(defaultStyle(), c?.style);
    const rs: Json = c?.style ?? {};
    const rf: Json = rs.fit ?? {};
    return {
      id: newId(), name: str(c?.name), role: oneOf(c?.role, ['x', 'y', 'xerr', 'yerr', 'none'], 'none'),
      cells: Array.isArray(c?.cells) ? c.cells.map(str) : [], formula: str(c?.formula),
      excluded: Array.isArray(c?.excluded) ? c.excluded.filter((n: unknown) => Number.isInteger(n)) : [],
      style: {
        ...s,
        color: /^#[0-9a-f]{6}$/i.test(str(rs.color)) ? rs.color : null,
        draw: oneOf(s.draw, ['points', 'line', 'both', 'step', 'area', 'bar'], 'both'),
        marker: oneOf(s.marker, ['circle', 'square', 'triangle', 'diamond', 'cross', 'plus'], 'circle'),
        dash: oneOf(s.dash, ['solid', 'dash', 'dot', 'dashdot'], 'solid'),
        axis: oneOf(s.axis, ['left', 'right'], 'left'),
        yErr: oneOf(s.yErr, ['column', 'none', 'constant', 'percent'], 'column'),
        xErr: oneOf(s.xErr, ['column', 'none', 'constant', 'percent'], 'column'),
        size: clamp(s.size, 0.5, 40), width: clamp(s.width, 0.1, 20), opacity: clamp(s.opacity, 0, 1),
        fit: {
          ...s.fit,
          model: s.fit.model === 'none' && (rf.model === 'custom' || Object.hasOwn(MODELS, str(rf.model))) ? rf.model
            : s.fit.model === 'custom' || Object.hasOwn(MODELS, s.fit.model) ? s.fit.model : 'none',
          guesses: Object.fromEntries(Object.entries((rf.guesses ?? {}) as Json).filter(([, v]) => numOrNull(v) !== null)),
          from: numOrNull(rf.from), to: numOrNull(rf.to),
          legend: oneOf(s.fit.legend, ['none', 'name', 'equation'], 'none'),
        },
      },
    };
  });

  const rf: Json = raw.figure ?? {};
  const f = merge(defaultFigure(), rf);
  const ax = (a: Axis, r: Json | undefined): Axis => ({ ...a, scale: oneOf(a.scale, ['linear', 'log'], 'linear'), min: numOrNull(r?.min), max: numOrNull(r?.max) });
  const list = (v: unknown): Json[] => (Array.isArray(v) ? v.filter((e) => e && typeof e === 'object') : []);
  return {
    version: 2, columns,
    figure: {
      ...f, x: ax(f.x, rf.x), y: ax(f.y, rf.y), y2: ax(f.y2, rf.y2),
      kind: oneOf(f.kind, ['xy', 'histogram', 'box'], 'xy'),
      font: oneOf(f.font, ['sans', 'serif'], 'sans'), frame: oneOf(f.frame, ['box', 'open'], 'box'), ticks: oneOf(f.ticks, ['in', 'out'], 'out'),
      palette: Object.hasOwn(PALETTES, f.palette) ? f.palette : 'okabe',
      legend: oneOf(f.legend, ['auto', 'tl', 'tr', 'bl', 'br', 'outside', 'custom', 'off'], 'auto'),
      legendXY: [numOrNull(rf.legendXY?.[0]) ?? 0.7, numOrNull(rf.legendXY?.[1]) ?? 0.05],
      widthMm: clamp(f.widthMm, 20, 1000), heightMm: clamp(f.heightMm, 20, 1000), fontSize: clamp(f.fontSize, 3, 72), grid: clamp(f.grid, 0, 1),
      bins: numOrNull(rf.bins) === null ? null : clamp(Math.round(rf.bins), 1, 500),
      refs: list(rf.refs).filter((r) => numOrNull(r.value) !== null).map((r) => ({ id: newId(), axis: oneOf(r.axis, ['x', 'y'], 'y'), value: r.value, label: str(r.label) })),
      notes: list(rf.notes).map((n) => ({ id: newId(), text: str(n.text), x: numOrNull(n.x) ?? 0.5, y: numOrNull(n.y) ?? 0.5 })),
    },
  };
}
