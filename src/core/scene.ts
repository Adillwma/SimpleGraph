/** Drawing primitives in points (1/72 inch). Every output format renders the same scene. */
export type Seg = number[]; // flat list: 0,x,y = move | 1,x,y = line | 2,x1,y1,x2,y2,x,y = curve | 3 = close
export interface Rect { x: number; y: number; w: number; h: number }

export interface PathNode {
  t: 'path'; d: Seg; fill?: string; stroke?: string; width?: number; dash?: number[];
  opacity?: number; clip?: Rect; tag?: string;
}
export interface Run { s: string; dx: number; dy: number; size: number }
export interface TextNode {
  t: 'text'; x: number; y: number; rotate: 0 | -90 | 90; runs: Run[]; color: string;
  font: 'sans' | 'serif'; bold: boolean; w: number; size: number; tag?: string;
}
export type Node = PathNode | TextNode;
export interface Scene { w: number; h: number; nodes: Node[] }

export const MM = 72 / 25.4;
export const FAMILY = {
  sans: '"Liberation Sans", Arial, Helvetica, sans-serif',
  serif: '"Liberation Serif", "Times New Roman", Times, serif',
};

type Measure = (s: string, font: 'sans' | 'serif', bold: boolean) => number;
/** Width of a string at size 1. Replaced by real font metrics in the browser. */
let measure: Measure = (s) => s.length * 0.52;
const widths = new Map<string, number>();
export function setMeasure(m: Measure) { measure = m; widths.clear(); }
export function textWidth(s: string, size: number, font: 'sans' | 'serif', bold = false): number {
  const key = `${font}${bold ? 1 : 0}${s}`;
  let w = widths.get(key);
  if (w === undefined) {
    if (widths.size > 5000) widths.clear();
    w = measure(s, font, bold);
    widths.set(key, w);
  }
  return w * size;
}

const SYMBOLS: Record<string, string> = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', zeta: 'ζ', eta: 'η', theta: 'θ', iota: 'ι', kappa: 'κ',
  lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ', phi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω',
  Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π', Sigma: 'Σ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
  degree: '°', deg: '°', times: '×', cdot: '·', pm: '±', infty: '∞', approx: '≈', leq: '≤', geq: '≥', angstrom: 'Å',
};

/**
 * Lay out text with simple markup: x^2, 10^{-3}, H_2O, V_{max}, \alpha.
 * Underscores inside ordinary names such as sample_1 or mass_kg are left alone.
 */
export function layoutText(source: string, size: number, font: 'sans' | 'serif', bold = false): { runs: Run[]; w: number } {
  const text = source.replace(/\\([A-Za-z]+) ?/g, (m, n: string) => (Object.hasOwn(SYMBOLS, n) ? SYMBOLS[n]! : m));
  const runs: Run[] = [];
  let x = 0;
  const emit = (s: string, sz: number, dy: number) => {
    if (!s) return;
    runs.push({ s, dx: x, dy, size: sz });
    x += textWidth(s, sz, font, bold);
  };
  const walk = (s: string, sz: number, dy: number) => {
    let plain = '';
    let i = 0;
    while (i < s.length) {
      const c = s[i]!;
      if (c === '^' || c === '_') {
        const rest = s.slice(i + 1);
        let inner: string | null = null;
        let used = 0;
        if (rest[0] === '{') {
          let depth = 0;
          for (let k = 0; k < rest.length; k++) {
            if (rest[k] === '{') depth++;
            else if (rest[k] === '}' && --depth === 0) { inner = rest.slice(1, k); used = k + 1; break; }
          }
        } else if (c === '^') {
          const m = /^([-+−]?\d+|[^\s^_])/.exec(rest);
          if (m) { inner = m[0]; used = inner.length; }
        } else if (/(^|[^A-Za-z0-9])[A-Za-zα-ωΑ-Ω]$|[A-Z)\]]$/.test(s.slice(0, i))) {
          const m = /^(\d+|[A-Za-zα-ω](?![A-Za-z0-9_]))/.exec(rest);
          if (m) { inner = m[0]; used = inner.length; }
        }
        if (inner !== null) {
          emit(plain, sz, dy); plain = '';
          walk(inner.replace(/^-/, '−'), sz * 0.7, dy + (c === '^' ? -0.38 : 0.16) * sz);
          i += 1 + used;
          continue;
        }
      }
      plain += c;
      i++;
    }
    emit(plain, sz, dy);
  };
  walk(text, size, 0);
  return { runs, w: x };
}

export interface TextOptions {
  size: number; font: 'sans' | 'serif'; color?: string; bold?: boolean;
  align?: 'start' | 'middle' | 'end'; rotate?: 0 | -90 | 90; tag?: string;
}
/** (x, y) is on the baseline at the aligned edge. */
export function text(s: string, x: number, y: number, o: TextOptions): TextNode {
  const { runs, w } = layoutText(s, o.size, o.font, o.bold);
  const shift = o.align === 'middle' ? -w / 2 : o.align === 'end' ? -w : 0;
  const rot = o.rotate ?? 0;
  return {
    t: 'text', x: x + (rot === 0 ? shift : 0), y: y + (rot === 0 ? 0 : rot === -90 ? -shift : shift), rotate: rot,
    runs, color: o.color ?? '#000000', font: o.font, bold: o.bold ?? false, w, size: o.size, tag: o.tag,
  };
}

/** Absolute position of a run, after rotation. */
export function runAt(n: TextNode, r: Run): [number, number] {
  if (n.rotate === -90) return [n.x + r.dy, n.y - r.dx];
  if (n.rotate === 90) return [n.x - r.dy, n.y + r.dx];
  return [n.x + r.dx, n.y + r.dy];
}

export const rect = (x: number, y: number, w: number, h: number): Seg => [0, x, y, 1, x + w, y, 1, x + w, y + h, 1, x, y + h, 3];
export const line = (x1: number, y1: number, x2: number, y2: number): Seg => [0, x1, y1, 1, x2, y2];
const K = 0.5522847498;
export function pushCircle(d: Seg, x: number, y: number, r: number) {
  const k = K * r;
  d.push(0, x + r, y, 2, x + r, y + k, x + k, y + r, x, y + r, 2, x - k, y + r, x - r, y + k, x - r, y,
    2, x - r, y - k, x - k, y - r, x, y - r, 2, x + k, y - r, x + r, y - k, x + r, y, 3);
}

/** Walk a path, calling back once per segment. */
export function eachSeg(d: Seg, f: (op: number, a: number, b: number, c: number, e: number, g: number, h: number) => void) {
  for (let i = 0; i < d.length;) {
    const op = d[i]!;
    if (op === 3) { f(3, 0, 0, 0, 0, 0, 0); i++; }
    else if (op === 2) { f(2, d[i + 1]!, d[i + 2]!, d[i + 3]!, d[i + 4]!, d[i + 5]!, d[i + 6]!); i += 7; }
    else { f(op, d[i + 1]!, d[i + 2]!, 0, 0, 0, 0); i += 3; }
  }
}
