import { compile } from './expr';
import { fmt, fmtWithError } from './numbers';
import { extent } from './stats';
import type { FitModel, FitSpec } from './types';

type F = (x: number, p: number[]) => number;

interface Model {
  label: string;
  /** Uses {a} for parameter values and rich-text markup for the rest. */
  equation: string;
  params: string[];
  f: F;
  /** Functions whose weighted sum is the model (set when it is linear in its parameters). */
  basis?: (x: number) => number[];
  /** Candidate starting points, from a scan over the non-linear parameters. */
  starts?: (x: number[], y: number[], w: number[]) => number[][];
  /** Why this data can't be used with the model, if it can't. */
  reject?: (x: number[]) => string | null;
}

const poly = (n: number): Model => {
  const params = 'abcdefg'.slice(0, n + 1).split('');
  return {
    label: n === 2 ? 'Quadratic' : n === 3 ? 'Cubic' : `Polynomial, order ${n}`,
    equation: params.map((p, i) => `{${p}}${n - i === 0 ? '' : n - i === 1 ? ' x' : ` x^${n - i}`}`).join(' + '),
    params,
    f: (x, p) => p.reduce((s, c) => s * x + c, 0),
    basis: (x) => params.map((_, i) => x ** (n - i)),
  };
};

/** Scan non-linear parameters, solving exactly for the linear ones at each step. */
function scan(
  x: number[], y: number[], w: number[], grid: number[][],
  basis: (x: number, q: number[]) => number[], join: (lin: number[], q: number[]) => number[],
): number[][] {
  // A few hundred points are plenty for finding a starting value.
  const step = Math.max(1, Math.floor(x.length / 300));
  const pick = (a: number[]) => (step === 1 ? a : a.filter((_, i) => i % step === 0));
  const [xs, ys, ws] = [pick(x), pick(y), pick(w)];
  const scored: { p: number[]; s: number }[] = [];
  for (const q of grid) {
    const rows = xs.map((v) => basis(v, q));
    if (rows.some((r) => r.some((v) => !Number.isFinite(v)))) continue;
    const sol = leastSquares(rows, ys, ws);
    if (!sol) continue;
    let s = 0;
    rows.forEach((r, i) => { s += ws[i]! * (ys[i]! - r.reduce((t, v, j) => t + v * sol.p[j]!, 0)) ** 2; });
    const p = join(sol.p, q);
    if (Number.isFinite(s) && p.every(Number.isFinite)) scored.push({ p, s });
  }
  return scored.sort((a, b) => a.s - b.s).slice(0, 4).map((c) => c.p);
}

const logspace = (a: number, b: number, n: number) =>
  Array.from({ length: n }, (_, i) => a * (b / a) ** (i / (n - 1)));
const linspace = (a: number, b: number, n: number) =>
  Array.from({ length: n }, (_, i) => a + ((b - a) * i) / (n - 1));
const span = (x: number[]) => {
  const [lo, hi] = extent(x)!;
  return { lo, hi, r: hi - lo || 1 };
};
const rates = (x: number[]) => {
  const k = logspace(0.02 / span(x).r, 60 / span(x).r, 40);
  return [...k.map((v) => -v), ...k].map((v) => [v]);
};
const peaks = (x: number[]) => {
  const { lo, hi, r } = span(x);
  return linspace(lo, hi, 25).flatMap((c) => logspace(r / 100, r, 12).map((s) => [c, s]));
};

export const MODELS: Record<Exclude<FitModel, 'none' | 'custom'>, Model> = {
  linear: { label: 'Linear', equation: '{a} x + {b}', params: ['a', 'b'], f: (x, p) => p[0]! * x + p[1]!, basis: (x) => [x, 1] },
  proportional: { label: 'Through origin', equation: '{a} x', params: ['a'], f: (x, p) => p[0]! * x, basis: (x) => [x] },
  poly2: poly(2), poly3: poly(3), poly4: poly(4), poly5: poly(5), poly6: poly(6),
  exp: {
    label: 'Exponential', equation: '{a} e^{{b} x}', params: ['a', 'b'],
    f: (x, p) => p[0]! * Math.exp(p[1]! * x),
    starts: (x, y, w) => scan(x, y, w, rates(x), (v, q) => [Math.exp(q[0]! * v)], (l, q) => [l[0]!, q[0]!]),
  },
  expoff: {
    label: 'Exponential + offset', equation: '{a} e^{{b} x} + {c}', params: ['a', 'b', 'c'],
    f: (x, p) => p[0]! * Math.exp(p[1]! * x) + p[2]!,
    starts: (x, y, w) => scan(x, y, w, rates(x), (v, q) => [Math.exp(q[0]! * v), 1], (l, q) => [l[0]!, q[0]!, l[1]!]),
  },
  power: {
    label: 'Power law', equation: '{a} x^{{b}}', params: ['a', 'b'],
    f: (x, p) => p[0]! * Math.pow(x, p[1]!),
    starts: (x, y, w) => scan(x, y, w, linspace(-6, 6, 49).map((b) => [b]), (v, q) => [Math.pow(v, q[0]!)], (l, q) => [l[0]!, q[0]!]),
    reject: (x) => (x.some((v) => v < 0) ? 'A power law needs x values that are not negative' : null),
  },
  log: {
    label: 'Logarithmic', equation: '{a} ln(x) + {b}', params: ['a', 'b'],
    f: (x, p) => p[0]! * Math.log(x) + p[1]!,
    basis: (x) => [Math.log(x), 1],
    reject: (x) => (x.some((v) => v <= 0) ? 'A logarithmic fit needs x values above zero' : null),
  },
  gaussian: {
    label: 'Gaussian peak', equation: '{A} exp(−(x − {mu})^2 / 2({sigma})^2) + {c}', params: ['A', 'mu', 'sigma', 'c'],
    f: (x, p) => p[0]! * Math.exp(-((x - p[1]!) ** 2) / (2 * p[2]! ** 2)) + p[3]!,
    starts: (x, y, w) => scan(x, y, w, peaks(x), (v, q) => [Math.exp(-((v - q[0]!) ** 2) / (2 * q[1]! ** 2)), 1], (l, q) => [l[0]!, q[0]!, q[1]!, l[1]!]),
  },
  lorentzian: {
    label: 'Lorentzian peak', equation: '{A} / (1 + ((x − {x0}) / {gamma})^2) + {c}', params: ['A', 'x0', 'gamma', 'c'],
    f: (x, p) => p[0]! / (1 + ((x - p[1]!) / p[2]!) ** 2) + p[3]!,
    starts: (x, y, w) => scan(x, y, w, peaks(x), (v, q) => [1 / (1 + ((v - q[0]!) / q[1]!) ** 2), 1], (l, q) => [l[0]!, q[0]!, q[1]!, l[1]!]),
  },
  sine: {
    label: 'Sine wave', equation: '{A} sin({omega} x + {phi}) + {c}', params: ['A', 'omega', 'phi', 'c'],
    f: (x, p) => p[0]! * Math.sin(p[1]! * x + p[2]!) + p[3]!,
    starts: (x, y, w) => {
      const { r } = span(x);
      const top = Math.min(400, Math.max(4, x.length)); // half-turns: up to the Nyquist limit
      const grid = linspace(1, top, Math.min(1600, top * 4)).map((n) => [(Math.PI * n) / r]);
      return scan(x, y, w, grid, (v, q) => [Math.sin(q[0]! * v), Math.cos(q[0]! * v), 1],
        (l, q) => [Math.hypot(l[0]!, l[1]!), q[0]!, Math.atan2(l[1]!, l[0]!), l[2]!]);
    },
  },
  logistic: {
    label: 'Sigmoid (logistic)', equation: '{c} + {L} / (1 + exp(−{k} (x − {x0})))', params: ['L', 'k', 'x0', 'c'],
    f: (x, p) => p[3]! + p[0]! / (1 + Math.exp(-p[1]! * (x - p[2]!))),
    starts: (x, y, w) => {
      const { lo, hi, r } = span(x);
      const grid = linspace(lo, hi, 21).flatMap((m) => logspace(1 / r, 100 / r, 14).map((k) => [k, m]));
      return scan(x, y, w, grid, (v, q) => [1 / (1 + Math.exp(-q[0]! * (v - q[1]!))), 1], (l, q) => [l[0]!, q[0]!, q[1]!, l[1]!]);
    },
  },
  michaelis: {
    label: 'Michaelis–Menten', equation: '{Vmax} x / ({Km} + x)', params: ['Vmax', 'Km'],
    f: (x, p) => (p[0]! * x) / (p[1]! + x),
    starts: (x, y, w) => {
      const top = Math.max(...extent(x)!.map(Math.abs)) || 1;
      return scan(x, y, w, logspace(top / 1e4, top * 100, 50).map((k) => [k]), (v, q) => [v / (q[0]! + v)], (l, q) => [l[0]!, q[0]!]);
    },
    reject: (x) => (x.some((v) => v < 0) ? 'Michaelis–Menten needs x values that are not negative' : null),
  },
};

export const modelLabel = (m: FitModel) => (m === 'none' ? 'None' : m === 'custom' ? 'Custom formula' : MODELS[m].label);

/**
 * Weighted linear least squares by Householder QR with column scaling.
 * Returns the solution and (JᵀWJ)⁻¹, or null if the columns are not independent.
 */
export function leastSquares(rows: number[][], y: number[], w: number[]): { p: number[]; cov: number[][] } | null {
  const m = rows.length;
  const n = rows[0]?.length ?? 0;
  if (m < n || n === 0) return null;
  const s = w.map(Math.sqrt);
  const A = rows.map((r, i) => r.map((v) => v * s[i]!));
  const b = y.map((v, i) => v * s[i]!);
  const scale = Array.from({ length: n }, (_, j) => Math.sqrt(A.reduce((t, r) => t + r[j]! ** 2, 0)));
  if (scale.some((v) => !(v > 0) || !Number.isFinite(v))) return null;
  for (const r of A) for (let j = 0; j < n; j++) r[j]! /= scale[j]!;

  for (let k = 0; k < n; k++) {
    let norm = 0;
    for (let i = k; i < m; i++) norm += A[i]![k]! ** 2;
    norm = Math.sqrt(norm);
    if (norm < 1e-13) return null;
    const alpha = A[k]![k]! > 0 ? -norm : norm;
    const v = A.slice(k).map((r) => r[k]!);
    v[0]! -= alpha;
    const vv = v.reduce((t, c) => t + c * c, 0);
    for (let j = k; j < n; j++) {
      let d = 0;
      for (let i = k; i < m; i++) d += v[i - k]! * A[i]![j]!;
      d = (2 * d) / vv;
      for (let i = k; i < m; i++) A[i]![j]! -= d * v[i - k]!;
    }
    let d = 0;
    for (let i = k; i < m; i++) d += v[i - k]! * b[i]!;
    d = (2 * d) / vv;
    for (let i = k; i < m; i++) b[i]! -= d * v[i - k]!;
  }

  // Invert the triangular factor; the solution and covariance both follow from it.
  const R: number[][] = Array.from({ length: n }, () => Array<number>(n).fill(0));
  for (let j = 0; j < n; j++) {
    R[j]![j] = 1 / A[j]![j]!;
    for (let i = j - 1; i >= 0; i--) {
      let t = 0;
      for (let k = i + 1; k <= j; k++) t += A[i]![k]! * R[k]![j]!;
      R[i]![j] = -t / A[i]![i]!;
    }
  }
  const p = R.map((r, i) => r.reduce((t, v, j) => t + v * b[j]!, 0) / scale[i]!);
  const cov = R.map((ri, i) => R.map((rj, j) => ri.reduce((t, v, k) => t + v * rj[k]!, 0) / (scale[i]! * scale[j]!)));
  return p.every(Number.isFinite) ? { p, cov } : null;
}

function jacobian(f: F, x: number[], p: number[]): number[][] {
  const h = p.map((v) => Math.max(Math.abs(v) * 1e-6, 1e-9));
  return x.map((v) => p.map((_, j) => {
    const up = p.slice(); up[j]! += h[j]!;
    const dn = p.slice(); dn[j]! -= h[j]!;
    return (f(v, up) - f(v, dn)) / (up[j]! - dn[j]!);
  }));
}

const chi2 = (f: F, x: number[], y: number[], w: number[], p: number[]) => {
  let s = 0;
  for (let i = 0; i < x.length; i++) s += w[i]! * (y[i]! - f(x[i]!, p)) ** 2;
  return s;
};

/** Levenberg–Marquardt with Marquardt's scaling. */
function minimise(f: F, x: number[], y: number[], w: number[], start: number[]) {
  let p = start.slice();
  let s = chi2(f, x, y, w, p);
  let lambda = 1e-3;
  let converged = false;
  if (!Number.isFinite(s)) return { p, s: Infinity, converged };
  for (let it = 0; it < 200 && !converged; it++) {
    const J = jacobian(f, x, p);
    if (J.some((r) => r.some((v) => !Number.isFinite(v)))) break;
    const r = y.map((v, i) => v - f(x[i]!, p));
    const n = p.length;
    const diag = p.map((_, j) => J.reduce((t, row, i) => t + w[i]! * row[j]! ** 2, 0));
    let improved = false;
    for (let tries = 0; tries < 30; tries++) {
      // Damping is added as extra rows, which keeps the QR solve well conditioned.
      const extra = diag.map((d, j) => Array.from({ length: n }, (_, k) => (k === j ? Math.sqrt(lambda * (d || 1)) : 0)));
      const sol = leastSquares([...J, ...extra], [...r, ...Array<number>(n).fill(0)], [...w, ...Array<number>(n).fill(1)]);
      if (sol) {
        const next = p.map((v, j) => v + sol.p[j]!);
        const s2 = chi2(f, x, y, w, next);
        if (s2 <= s) {
          const small = sol.p.every((d, j) => Math.abs(d) <= 1e-9 * (Math.abs(p[j]!) + 1e-9));
          converged = small || s - s2 <= 1e-14 * s || s2 === 0;
          p = next; s = s2; lambda = Math.max(lambda / 10, 1e-12); improved = true;
          break;
        }
      }
      lambda *= 10;
    }
    // No downhill step at any damping means we are at the minimum to machine precision.
    if (!improved) { converged = true; break; }
  }
  return { p, s, converged };
}

export interface FitResult {
  ok: true;
  model: FitModel;
  label: string;
  params: { name: string; value: number; se: number }[];
  n: number;
  dof: number;
  r2: number;
  /** Reduced χ²; only meaningful when the fit is weighted by real uncertainties. */
  chi2red: number | null;
  rmse: number;
  weighted: boolean;
  warnings: string[];
  f: (x: number) => number;
  /** Standard error of the fitted curve at x. */
  seAt: (x: number) => number;
  /** Rich-text equation with the fitted values filled in. */
  equation: string;
  /** Rich-text equation with parameter names. */
  form: string;
}
export type FitOutcome = FitResult | { ok: false; error: string };

const PRETTY: Record<string, string> = { mu: 'μ', sigma: 'σ', gamma: 'γ', omega: 'ω', phi: 'φ', x0: 'x_0', Vmax: 'V_{max}', Km: 'K_m' };
export const prettyParam = (n: string) => PRETTY[n] ?? n;

const sci = (s: string) => s.replace(/e(-?\d+)$/, '×10^{$1}').replace(/-/g, '−');

export function runFit(spec: FitSpec, xs: number[], ys: number[], sigma: number[] | null): FitOutcome {
  const fail = (error: string): FitOutcome => ({ ok: false, error });
  const keep = xs.map((v) => (spec.from === null || v >= spec.from) && (spec.to === null || v <= spec.to));
  const x = xs.filter((_, i) => keep[i]);
  const y = ys.filter((_, i) => keep[i]);
  const sig = sigma?.filter((_, i) => keep[i]) ?? null;

  let m: Model;
  let userStart: number[] = [];
  if (spec.model === 'none') return fail('No fit selected');
  if (spec.model === 'custom') {
    try {
      const e = compile(spec.formula);
      const params = e.names.filter((n) => n !== 'x');
      if (!params.length) return fail('The formula needs at least one parameter to fit, for example a*x + b');
      if (!e.names.includes('x')) return fail('The formula must contain x');
      userStart = params.map((n) => spec.guesses[n] ?? 1);
      m = {
        label: 'Custom', equation: spec.formula.replace(/^\s*(y\s*)?=/, '').trim(), params,
        f: (v, p) => {
          const env: Record<string, number> = { x: v };
          params.forEach((n, i) => { env[n] = p[i]!; });
          return e.eval(env);
        },
      };
    } catch (err) { return fail((err as Error).message); }
  } else m = MODELS[spec.model];

  const k = m.params.length;
  if (x.length < k) return fail(`${m.label} has ${k} parameters, so it needs at least ${k} points. There ${x.length === 1 ? 'is' : 'are'} ${x.length}.`);
  const why = m.reject?.(x);
  if (why) return fail(why);

  const warnings: string[] = [];
  let weighted = spec.weighted && sig !== null;
  if (weighted && sig!.some((s) => !(s > 0))) {
    weighted = false;
    warnings.push('Error bars were not used as weights because some are zero or missing.');
  }
  const w = weighted ? sig!.map((s) => 1 / s ** 2) : x.map(() => 1);

  let p: number[];
  let converged = true;
  if (m.basis) {
    const sol = leastSquares(x.map(m.basis), y, w);
    if (!sol) return fail('These points don’t determine the fit. Are the x values too few or all the same?');
    p = sol.p;
  } else {
    let starts = m.starts?.(x, y, w) ?? [];
    if (spec.model === 'custom') {
      // The user's guess first, then a fixed spread of scales and signs around it.
      const mult = [1, 0.1, 10, -1, 0.01, 100, -0.1, -10];
      starts = [userStart];
      let seed = 7;
      for (let i = 0; i < 40; i++)
        starts.push(userStart.map((v) => (v || 1) * mult[(seed = (seed * 1103515245 + 12345) % 2147483648) % mult.length]!));
    }
    let best: ReturnType<typeof minimise> | null = null;
    const tss = chi2(() => 0, x, y, w, []);
    // With a lot of data, compare starting points on a subset and polish the winner on all of it.
    const step = Math.max(1, Math.floor(x.length / 1500));
    const thin = (a: number[]) => (step === 1 ? a : a.filter((_, i) => i % step === 0));
    const [tx, ty, tw] = [thin(x), thin(y), thin(w)];
    for (const s of starts) {
      const r = minimise(m.f, tx, ty, tw, s);
      if (Number.isFinite(r.s) && (!best || r.s < best.s * (1 - 1e-9))) best = r;
      if (best && best.s <= 1e-20 * tss) break;
    }
    if (best && step > 1) best = minimise(m.f, x, y, w, best.p);
    if (!best || !best.p.every(Number.isFinite))
      return fail(spec.model === 'custom' ? 'No fit was found. Try different starting values.' : 'No fit was found for this data.');
    p = best.p;
    converged = best.converged;
  }

  if (spec.model === 'gaussian' || spec.model === 'lorentzian') p[2] = Math.abs(p[2]!);
  if (spec.model === 'sine') {
    if (p[0]! < 0) { p[0] = -p[0]!; p[2]! += Math.PI; }
    p[2] = p[2]! - 2 * Math.PI * Math.round(p[2]! / (2 * Math.PI));
  }

  const s = chi2(m.f, x, y, w, p);
  const dof = x.length - k;
  const J = m.basis ? x.map(m.basis) : jacobian(m.f, x, p);
  const sol = leastSquares(J, y, w);
  // Real uncertainties set the scale themselves; otherwise it comes from the scatter.
  const factor = weighted ? 1 : dof > 0 ? s / dof : NaN;
  const cov = sol?.cov.map((r) => r.map((v) => v * factor)) ?? null;
  const se = p.map((_, i) => (cov ? Math.sqrt(cov[i]![i]!) : NaN));

  const wsum = w.reduce((a, b) => a + b, 0);
  const ybar = y.reduce((a, v, i) => a + w[i]! * v, 0) / wsum;
  const tss = y.reduce((a, v, i) => a + w[i]! * (v - ybar) ** 2, 0);
  const r2 = tss > 0 ? 1 - s / tss : NaN;
  const rmse = Math.sqrt(y.reduce((a, v, i) => a + (v - m.f(x[i]!, p)) ** 2, 0) / x.length);

  if (!converged) warnings.push('The fit did not settle. Treat these values with caution.');
  if (dof === 0) warnings.push('There are as many parameters as points, so the curve passes through every point and uncertainties can’t be estimated.');
  else if (!sol) warnings.push('The data does not determine all parameters, so uncertainties are not available.');
  else {
    const loose = m.params.filter((_, i) => se[i]! > Math.abs(p[i]!) && !['c', 'phi', 'b'].includes(m.params[i]!));
    if (loose.length && r2 < 0.999) warnings.push(`Poorly determined: ${loose.map(prettyParam).join(', ')}. The uncertainty is larger than the value.`);
  }
  if (r2 < 0.5) warnings.push('This model describes the data poorly.');
  if (weighted && dof > 0 && s / dof > 5) warnings.push('The scatter is much larger than the error bars. Either the model is wrong or the errors are too small.');

  const val = (i: number) => sci(fmt(p[i]!, 4));
  const fill = (named: boolean) => {
    if (spec.model === 'custom') return `y = ${m.equation}`;
    let t = m.equation;
    m.params.forEach((n, i) => { t = t.replaceAll(`{${n}}`, named ? prettyParam(n) : val(i)); });
    return `y = ${t}`.replace(/\+ −/g, '− ').replace(/− −/g, '+ ');
  };
  return {
    ok: true, model: spec.model, label: m.label,
    params: m.params.map((name, i) => ({ name, value: p[i]!, se: se[i]! })),
    n: x.length, dof, r2, chi2red: weighted && dof > 0 ? s / dof : null, rmse, weighted, warnings,
    f: (v) => m.f(v, p),
    seAt: (v) => {
      if (!cov) return NaN;
      const g = m.basis ? m.basis(v) : jacobian(m.f, [v], p)[0]!;
      let t = 0;
      for (let i = 0; i < k; i++) for (let j = 0; j < k; j++) t += g[i]! * cov[i]![j]! * g[j]!;
      return Math.sqrt(Math.max(0, t));
    },
    equation: fill(false), form: fill(true),
  };
}

/** Plain-text summary for a lab book or paper. */
export function fitReport(name: string, r: FitResult): string {
  const lines = [`${name}: ${r.label} fit`, r.form.replace(/[{}]/g, '')];
  for (const q of r.params) {
    const t = fmtWithError(q.value, q.se);
    lines.push(`${q.name} = ${t.value}${t.error ? ` ± ${t.error}` : ''}`);
  }
  lines.push(`R² = ${fmt(r.r2, 5)}`, `n = ${r.n}`);
  if (r.chi2red !== null) lines.push(`reduced χ² = ${fmt(r.chi2red, 4)}`);
  lines.push(r.weighted ? 'Weighted by error bars. ± is one standard error.' : 'Unweighted. ± is one standard error.');
  return lines.join('\n');
}
