function lnGamma(z: number): number {
  const c = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
  let y = z;
  const t = z + 5.5 - (z + 0.5) * Math.log(z + 5.5);
  let s = 1.000000000190015;
  for (const k of c) s += k / ++y;
  return -t + Math.log((2.5066282746310005 * s) / z);
}

function betaFraction(a: number, b: number, x: number): number {
  const tiny = 1e-300;
  let c = 1;
  let d = 1 - ((a + b) * x) / (a + 1);
  d = 1 / (Math.abs(d) < tiny ? tiny : d);
  let h = d;
  for (let m = 1; m < 300; m++) {
    const m2 = 2 * m;
    for (const aa of [
      (m * (b - m) * x) / ((a - 1 + m2) * (a + m2)),
      (-(a + m) * (a + b + m) * x) / ((a + m2) * (a + 1 + m2)),
    ]) {
      d = 1 + aa * d;
      d = 1 / (Math.abs(d) < tiny ? tiny : d);
      c = 1 + aa / c;
      if (Math.abs(c) < tiny) c = tiny;
      h *= d * c;
    }
    if (Math.abs(d * c - 1) < 1e-14) break;
  }
  return h;
}

function incompleteBeta(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const k = Math.exp(lnGamma(a + b) - lnGamma(a) - lnGamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  return x < (a + 1) / (a + b + 2) ? (k * betaFraction(a, b, x)) / a : 1 - (k * betaFraction(b, a, 1 - x)) / b;
}

/** Two-sided 95 % critical value of Student's t. */
export function t95(df: number): number {
  let lo = 0, hi = 1000;
  for (let i = 0; i < 100; i++) {
    const t = (lo + hi) / 2;
    if (incompleteBeta(df / (df + t * t), df / 2, 0.5) > 0.05) lo = t; else hi = t;
  }
  return (lo + hi) / 2;
}

/** Linear-interpolation quantile (the numpy/Excel default). `sorted` must be ascending. */
export function quantile(sorted: number[], q: number): number {
  const i = (sorted.length - 1) * q;
  const f = Math.floor(i);
  return sorted[f]! + (i - f) * ((sorted[f + 1] ?? sorted[f]!) - sorted[f]!);
}

/** min/max without spreading, which overflows the stack on large arrays */
export function extent(values: Iterable<number>): [number, number] | null {
  let lo = Infinity, hi = -Infinity;
  for (const v of values) {
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  return lo <= hi ? [lo, hi] : null;
}
