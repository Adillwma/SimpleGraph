export type Role = 'x' | 'y' | 'xerr' | 'yerr' | 'none';
export type Draw = 'points' | 'line' | 'both' | 'step' | 'area' | 'bar';
export type Marker = 'circle' | 'square' | 'triangle' | 'diamond' | 'cross' | 'plus';
export type Dash = 'solid' | 'dash' | 'dot' | 'dashdot';
export type ErrorMode = 'column' | 'none' | 'constant' | 'percent';

export type FitModel =
  | 'none' | 'linear' | 'proportional'
  | 'poly2' | 'poly3' | 'poly4' | 'poly5' | 'poly6'
  | 'exp' | 'expoff' | 'power' | 'log'
  | 'gaussian' | 'lorentzian' | 'sine' | 'logistic' | 'michaelis' | 'custom';

export interface FitSpec {
  model: FitModel;
  /** Right-hand side in terms of x; only used by `custom`. */
  formula: string;
  /** Starting values for the parameters of `custom`. */
  guesses: Record<string, number>;
  weighted: boolean;
  band: boolean;
  /** Draw the curve across the whole x axis, not only the data range. */
  extend: boolean;
  /** Restrict the fit to part of the data. */
  from: number | null;
  to: number | null;
  legend: 'none' | 'name' | 'equation';
}

export interface SeriesStyle {
  /** null = next palette colour */
  color: string | null;
  draw: Draw;
  marker: Marker;
  hollow: boolean;
  size: number;
  width: number;
  dash: Dash;
  opacity: number;
  axis: 'left' | 'right';
  visible: boolean;
  inLegend: boolean;
  yErr: ErrorMode;
  yErrValue: number;
  xErr: ErrorMode;
  xErrValue: number;
  fit: FitSpec;
}

export interface Column {
  id: string;
  name: string;
  role: Role;
  /** Exactly what the user typed; never silently altered. */
  cells: string[];
  /** When set, the column is calculated and `cells` is ignored. */
  formula: string;
  /** Row indices left out of plots and fits. */
  excluded: number[];
  style: SeriesStyle;
}

export interface Axis {
  label: string;
  min: number | null;
  max: number | null;
  scale: 'linear' | 'log';
  reversed: boolean;
}

export interface RefLine { id: string; axis: 'x' | 'y'; value: number; label: string }
export interface Note { id: string; text: string; /** fractions of the plot area */ x: number; y: number }

export type LegendPos = 'auto' | 'tl' | 'tr' | 'bl' | 'br' | 'outside' | 'custom' | 'off';

export interface Figure {
  kind: 'xy' | 'histogram' | 'box';
  title: string;
  x: Axis;
  y: Axis;
  y2: Axis;
  widthMm: number;
  heightMm: number;
  font: 'sans' | 'serif';
  fontSize: number;
  frame: 'box' | 'open';
  ticks: 'in' | 'out';
  minorTicks: boolean;
  grid: number;
  palette: string;
  legend: LegendPos;
  legendXY: [number, number];
  residuals: boolean;
  bins: number | null;
  refs: RefLine[];
  notes: Note[];
}

export interface Project { version: 2; columns: Column[]; figure: Figure }

export interface Issue {
  level: 'error' | 'warn' | 'info';
  text: string;
  /** Cell to jump to. */
  cell?: { row: number; col: number };
}
